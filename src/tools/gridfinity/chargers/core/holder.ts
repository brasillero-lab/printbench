import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { verifySeamPairing } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import {
  loftSections,
  type Resolution,
} from "@/shared/geometry/shapes"
import {
  footRecess,
  footSections,
  recessSpan,
  type FootStyle,
} from "../../core/bin"
import { bridgeSteps } from "../../core/bridgeSteps"
import {
  RECESS_DEPTH,
  RECESS_STEP_HEIGHT,
} from "../../core/conventions"
import { PREVIEW_RESOLUTION } from "../../core/resolution"
import {
  BIN_GAP,
  BIN_OUTER_RADIUS,
  FOOT_HEIGHT,
  PITCH,
} from "../../core/spec"
import {
  center,
  clearanceError,
  HEIGHT,
  isGrid,
  type Grid,
  type PlugType,
} from "./grid"
import { boreOutlines, opensIntoRecess, plugCutter } from "./plugs"

export interface HolderRegion {
  c0: number
  c1: number
  r0: number
  r1: number
}

/** Below this cell count one worker beats messaging and keeps single-job drag backlogs simple. */
export const STRIP_MIN_CELLS = 20

/** Splits larger grids along their longer axis into balanced strips for parallel preview builds. */
export function previewRegions(grid: Grid, workers: number): HolderRegion[] {
  const whole: HolderRegion = { c0: 0, c1: grid.columns, r0: 0, r1: grid.rows }
  const cells = grid.columns * grid.rows
  if (workers < 2 || cells < STRIP_MIN_CELLS) return [whole]
  const alongRows = grid.rows >= grid.columns
  const span = alongRows ? grid.rows : grid.columns
  const count = Math.min(workers, span)
  if (count < 2) return [whole]
  // Outer rows/columns carry extra edge/corner cell templates, so weight them slightly heavier.
  const weights = Array.from({ length: span }, (_, i) =>
    i === 0 || i === span - 1 ? 1.35 : 1
  )
  const total = weights.reduce((a, b) => a + b, 0)
  const cuts = [0]
  let acc = 0
  let k = 1
  for (let i = 0; i < span - 1 && k < count; i++) {
    acc += weights[i]
    const target = (k * total) / count
    if (acc >= target - weights[i + 1] / 2) {
      cuts.push(i + 1)
      k++
    }
  }
  cuts.push(span)
  return Array.from({ length: cuts.length - 1 }, (_, i) =>
    alongRows
      ? { c0: 0, c1: grid.columns, r0: cuts[i], r1: cuts[i + 1] }
      : { c0: cuts[i], c1: cuts[i + 1], r0: 0, r1: grid.rows }
  )
}

// Outer/seam edge bitmask in a cell's local frame: L = -X (1), F = -Y (2), R = +X (4), B = +Y (8).
// A 90° CCW turn maps -X → -Y → +X → +Y → -X (left shift by 1 mod 4).
const rotMask = (mask: number, q: number) => {
  let m = mask
  for (let i = 0; i < q; i++) m = ((m << 1) | (m >> 3)) & 15
  return m
}

function canonicalMasks(outerMask: number, seamMask: number): [number, number, number] {
  let bestO = outerMask
  let bestS = seamMask
  let bestQ = 0
  for (let q = 1; q < 4; q++) {
    const candO = rotMask(outerMask, (4 - q) % 4)
    const candS = rotMask(seamMask, (4 - q) % 4)
    if (candO < bestO || (candO === bestO && candS < bestS)) {
      bestO = candO
      bestS = candS
      bestQ = q
    }
  }
  return [bestO, bestS, bestQ]
}

interface CellMesh {
  vp: Float32Array
  stride: number
  nVerts: number
  kept: Uint32Array
  seamVerts: Uint8Array
}

/** Per-worker bounded cache of extracted canonical cell meshes (pure JS typed arrays, zero WASM objects retained). */
export interface HolderCellCache {
  scopeKey?: string
  entries: Map<string, CellMesh>
}

export const MAX_CELL_CACHE_ENTRIES = 64

export function createHolderCellCache(): HolderCellCache {
  return { entries: new Map() }
}

const COS = [1, 0, -1, 0] as const
const SIN = [0, 1, 0, -1] as const
const SEAM_EPS = 1e-4
/** Extends the foot 0.5 mm into the body at 45° inward so foot and body join by volume overlap, never face contact. */
const FOOT_OVERLAP = 0.5

/** One 1 × 1 foot extended 0.5 mm upward inside the body footprint so the union joins by volume overlap. */
export function holderFoot(
  wasm: ManifoldToplevel,
  res: Resolution,
  style: FootStyle = "solid"
): Manifold {
  const base = footSections(1)
  const top = base[base.length - 1]
  // Float64 loftSections matches the Float64 body prism along z = FOOT_HEIGHT with zero sub-ulp slivers.
  return scoped((s) => {
    const solid = s.own(
      loftSections(
        wasm,
        [
          ...base,
          {
            z: top.z + FOOT_OVERLAP,
            width: top.width - 2 * FOOT_OVERLAP,
            depth: top.depth - 2 * FOOT_OVERLAP,
            radius: top.radius - FOOT_OVERLAP,
          },
        ],
        res
      )
    )
    return style === "recessed"
      ? solid.subtract(s.own(footRecess(wasm, res)))
      : s.keep(solid)
  })
}

/** Cutter for one cell, turned about its centre. Bores that open into the recess get bridged steps in its ceiling. */
function cellCutters(
  wasm: ManifoldToplevel,
  grid: Grid,
  res: Resolution,
  s: Scope
): (type: PlugType, turn: number) => Manifold {
  const recessed = grid.footStyle === "recessed"
  const templates = new Map<string, Manifold>()
  const template = (key: string, build: () => Manifold) => {
    let m = templates.get(key)
    if (!m) templates.set(key, (m = s.own(build())))
    return m
  }
  const turned = (m: Manifold, turn: number) =>
    turn ? s.own(m.rotate([0, 0, 90 * turn])) : m
  return (type, turn) => {
    const plug = template(type, () =>
      plugCutter(wasm, type, grid.clearance, res, recessed)
    )
    if (!recessed || !opensIntoRecess(type)) return turned(plug, turn)
    // The square ceiling repeats every quarter turn.
    const part = turn % 1
    const stepped = template(`${type}:${part}`, () => {
      const steps = recessSteps(wasm, type, grid.clearance, part, s)
      if (!steps.length)
        throw new Error(`Sem degraus de ponte para ${type} a ${90 * part}°.`)
      // The few triangles of the steps join first: a batch with the plug costs about half as much again.
      return turned(plug, part).add(s.own(wasm.Manifold.union(steps)))
    })
    return turned(stepped, turn - part)
  }
}

function recessSteps(
  wasm: ManifoldToplevel,
  type: PlugType,
  clearance: number,
  turn: number,
  scope: Scope
) {
  const half = recessSpan({ footDivision: 1 }) / 2
  const c = Math.cos((turn * Math.PI) / 2)
  const s = Math.sin((turn * Math.PI) / 2)
  // One resolution, so preview and export take the same plan.
  const holes = boreOutlines(type, clearance, PREVIEW_RESOLUTION).map((loop) =>
    loop.map(([x, y]): Vec2 => [c * x - s * y, s * x + c * y])
  )
  return bridgeSteps(
    wasm,
    [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ],
    holes,
    RECESS_DEPTH,
    RECESS_STEP_HEIGHT,
    scope
  )
}

/** Direct kernel fallback for a region if the seam-stitching proof ever rejects a mesh. */
function buildHolderRegionDirect(
  wasm: ManifoldToplevel,
  grid: Grid,
  res: Resolution,
  c0: number,
  c1: number,
  r0: number,
  r1: number
): Manifold {
  const { columns: cols, rows } = grid
  const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
  const rad = BIN_OUTER_RADIUS
  return scoped((s) => {
    const oneFoot = s.own(holderFoot(wasm, res, grid.footStyle))
    const x0 = (c0 - cols / 2) * PITCH + (c0 === 0 ? BIN_GAP / 2 : 0)
    const x1 = (c1 - cols / 2) * PITCH - (c1 === cols ? BIN_GAP / 2 : 0)
    const y0 = (rows / 2 - r1) * PITCH + (r1 === rows ? BIN_GAP / 2 : 0)
    const y1 = (rows / 2 - r0) * PITCH - (r0 === 0 ? BIN_GAP / 2 : 0)
    const L = c0 === 0
    const R = c1 === cols
    const F = r1 === rows
    const B = r0 === 0
    const pts: Vec2[] = []
    const corner = (cx: number, cy: number, a0: number, rounded: boolean) => {
      if (!rounded) {
        pts.push([cx, cy])
        return
      }
      for (let i = 0; i <= steps; i++) {
        const a = ((a0 + (90 * i) / steps) * Math.PI) / 180
        pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)])
      }
    }
    corner(R && F ? x1 - rad : x1, R && F ? y0 + rad : y0, -90, R && F)
    corner(R && B ? x1 - rad : x1, R && B ? y1 - rad : y1, 0, R && B)
    corner(L && B ? x0 + rad : x0, L && B ? y1 - rad : y1, 90, L && B)
    corner(L && F ? x0 + rad : x0, L && F ? y0 + rad : y0, 180, L && F)
    const cs = s.own(new wasm.CrossSection([pts]))
    const body = s.own(
      s.own(cs.extrude(HEIGHT - FOOT_HEIGHT)).translate([0, 0, FOOT_HEIGHT])
    )
    const feet: Manifold[] = []
    const cutter = cellCutters(wasm, grid, res, s)
    const cuts: Manifold[] = []
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const i = r * cols + c
        const [tx, ty] = center(grid, i)
        feet.push(s.own(oneFoot.translate([tx, ty, 0])))
        const { type, turn } = grid.cells[i]
        if (type === "none") continue
        cuts.push(s.own(cutter(type, turn).translate([tx, ty, 0])))
      }
    }
    const stock = s.own(wasm.Manifold.union([body, ...feet]))
    return cuts.length
      ? stock.subtract(s.own(wasm.Manifold.union(cuts)))
      : s.keep(stock)
  })
}

export function buildHolderRegion(
  wasm: ManifoldToplevel,
  grid: Grid,
  res: Resolution,
  region?: HolderRegion,
  cache?: HolderCellCache
): Manifold {
  if (!isGrid(grid))
    throw new Error("Confira o tamanho da grade e o encaixe de cada célula.")
  const error = clearanceError(grid)
  if (error) throw new Error(error)
  const { columns: cols, rows } = grid
  const c0 = region?.c0 ?? 0
  const c1 = region?.c1 ?? cols
  const r0 = region?.r0 ?? 0
  const r1 = region?.r1 ?? rows

  const scopeKey = `${grid.footStyle}|${grid.clearance}|${res.arcStepDeg}|${res.minSegment ?? 0}`
  if (cache && cache.scopeKey !== scopeKey) {
    cache.entries.clear()
    cache.scopeKey = scopeKey
  }

  const stitched = scoped((s): Manifold | null => {
    let oneFoot: Manifold | null = null
    const getFoot = () => {
      if (!oneFoot) oneFoot = s.own(holderFoot(wasm, res, grid.footStyle))
      return oneFoot
    }
    const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
    const rad = BIN_OUTER_RADIUS
    const half = PITCH / 2

    const stockCache = new Map<number, Manifold>()
    const getStock = (outerMask: number) => {
      let st = stockCache.get(outerMask)
      if (st) return st
      const L = !!(outerMask & 1)
      const F = !!(outerMask & 2)
      const R = !!(outerMask & 4)
      const B = !!(outerMask & 8)
      const x0 = -half + (L ? BIN_GAP / 2 : 0)
      const x1 = half - (R ? BIN_GAP / 2 : 0)
      const y0 = -half + (F ? BIN_GAP / 2 : 0)
      const y1 = half - (B ? BIN_GAP / 2 : 0)
      const pts: Vec2[] = []
      const corner = (cx: number, cy: number, a0: number, rounded: boolean) => {
        if (!rounded) {
          pts.push([cx, cy])
          return
        }
        for (let i = 0; i <= steps; i++) {
          const a = ((a0 + (90 * i) / steps) * Math.PI) / 180
          pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)])
        }
      }
      corner(R && F ? x1 - rad : x1, R && F ? y0 + rad : y0, -90, R && F)
      corner(R && B ? x1 - rad : x1, R && B ? y1 - rad : y1, 0, R && B)
      corner(L && B ? x0 + rad : x0, L && B ? y1 - rad : y1, 90, L && B)
      corner(L && F ? x0 + rad : x0, L && F ? y0 + rad : y0, 180, L && F)
      const cs = s.own(new wasm.CrossSection([pts]))
      const prism = s.own(
        s.own(cs.extrude(HEIGHT - FOOT_HEIGHT)).translate([0, 0, FOOT_HEIGHT])
      )
      st = s.own(prism.add(getFoot()))
      stockCache.set(outerMask, st)
      return st
    }

    const cutter = cellCutters(wasm, grid, res, s)

    // Single-cell grids need no seam stitching.
    if (c1 - c0 === 1 && r1 - r0 === 1) {
      const i = r0 * cols + c0
      const { type, turn } = grid.cells[i]
      const outerMask =
        (c0 === 0 ? 1 : 0) |
        (r0 === rows - 1 ? 2 : 0) |
        (c0 === cols - 1 ? 4 : 0) |
        (r0 === 0 ? 8 : 0)
      const st = getStock(outerMask)
      const cut =
        type === "none"
          ? st
          : s.own(st.subtract(cutter(type, turn)))
      const at = center(grid, i)
      return at[0] === 0 && at[1] === 0
        ? s.keep(cut)
        : cut.translate([at[0], at[1], 0])
    }

    const solidCache = new Map<string, ReturnType<Manifold["getMesh"]>>()
    const getSolidMesh = (outerMask: number, type: Grid["cells"][number]["type"], localTurn: number) => {
      const key = `${outerMask}:${type}:${localTurn}`
      let mesh = solidCache.get(key)
      if (mesh) return mesh
      const st = getStock(outerMask)
      let solid = st
      if (type !== "none") {
        solid = s.own(st.subtract(cutter(type, localTurn)))
      }
      mesh = solid.getMesh()
      solidCache.set(key, mesh)
      return mesh
    }

    const localCache = new Map<string, CellMesh>()
    const placements: { entry: CellMesh; at: [number, number]; q: number }[] = []

    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const i = r * cols + c
        const { type, turn } = grid.cells[i]
        const outerMask =
          (c === 0 ? 1 : 0) |
          (r === rows - 1 ? 2 : 0) |
          (c === cols - 1 ? 4 : 0) |
          (r === 0 ? 8 : 0)
        const seamMask =
          (c > c0 ? 1 : 0) |
          (r < r1 - 1 ? 2 : 0) |
          (c < c1 - 1 ? 4 : 0) |
          (r > r0 ? 8 : 0)
        let cOuter: number
        let cSeam: number
        let q: number
        if (outerMask === 0 && seamMask === 15) {
          cOuter = 0
          cSeam = 15
          q = type === "none" ? 0 : Math.floor(turn)
        } else {
          ;[cOuter, cSeam, q] = canonicalMasks(outerMask, seamMask)
        }
        const localTurn = type === "none" ? 0 : (turn - q + 4) % 4
        const key = `${cOuter}:${cSeam}:${type}:${localTurn}`
        let entry = cache?.entries.get(key) ?? localCache.get(key)
        if (!entry) {
          const mesh = getSolidMesh(cOuter, type, localTurn)
          const stride = mesh.numProp
          const vp = new Float32Array(mesh.vertProperties)
          const tv = mesh.triVerts
          const nVerts = vp.length / stride
          const hasL = !!(cSeam & 1)
          const hasF = !!(cSeam & 2)
          const hasR = !!(cSeam & 4)
          const hasB = !!(cSeam & 8)
          const seamVerts = new Uint8Array(nVerts)
          for (let v = 0; v < nVerts; v++) {
            const x = vp[stride * v]
            const y = vp[stride * v + 1]
            // Prove every cell mesh stays inside its own disjoint grid cell box.
            if (Math.abs(x) > half + SEAM_EPS || Math.abs(y) > half + SEAM_EPS) {
              return null
            }
            if (
              (hasL && Math.abs(x + half) < SEAM_EPS) ||
              (hasR && Math.abs(x - half) < SEAM_EPS) ||
              (hasB && Math.abs(y - half) < SEAM_EPS) ||
              (hasF && Math.abs(y + half) < SEAM_EPS)
            ) {
              seamVerts[v] = 1
            }
          }
          // Every internal seam is an untouched rectangle (feet and plugs stay ≥ 0.25 mm clear).
          const kept: number[] = []
          for (let t = 0; t < tv.length; t += 3) {
            const a = tv[t]
            const b = tv[t + 1]
            const d = tv[t + 2]
            if (seamVerts[a] && seamVerts[b] && seamVerts[d]) {
              const ax = vp[stride * a]
              const ay = vp[stride * a + 1]
              const bx = vp[stride * b]
              const by = vp[stride * b + 1]
              const dx = vp[stride * d]
              const dy = vp[stride * d + 1]
              if (
                (hasL && Math.abs(ax + half) < SEAM_EPS && Math.abs(bx + half) < SEAM_EPS && Math.abs(dx + half) < SEAM_EPS) ||
                (hasR && Math.abs(ax - half) < SEAM_EPS && Math.abs(bx - half) < SEAM_EPS && Math.abs(dx - half) < SEAM_EPS) ||
                (hasB && Math.abs(ay - half) < SEAM_EPS && Math.abs(by - half) < SEAM_EPS && Math.abs(dy - half) < SEAM_EPS) ||
                (hasF && Math.abs(ay + half) < SEAM_EPS && Math.abs(by + half) < SEAM_EPS && Math.abs(dy + half) < SEAM_EPS)
              ) {
                continue
              }
            }
            kept.push(a, b, d)
          }
          entry = { vp, stride, nVerts, kept: new Uint32Array(kept), seamVerts }
          localCache.set(key, entry)
          if (cache) {
            if (cache.entries.size >= MAX_CELL_CACHE_ENTRIES) {
              const oldest = cache.entries.keys().next().value
              if (oldest !== undefined) cache.entries.delete(oldest)
            }
            cache.entries.set(key, entry)
          }
        }
        placements.push({ entry, at: center(grid, i), q })
      }
    }

    // Only seam vertices can coincide across cells; interior vertices stay unique without hashing.
    let maxVerts = 0
    let totalIdx = 0
    for (const { entry } of placements) {
      maxVerts += entry.nVerts
      totalIdx += entry.kept.length
    }
    const posBuf = new Float32Array(3 * maxVerts)
    const indices = new Uint32Array(totalIdx)
    const isSeamVert = new Uint8Array(maxVerts)
    const seamMap = new Map<string, number>()
    let outVerts = 0
    let iOff = 0

    for (const { entry, at, q } of placements) {
      const { vp, stride, nVerts, kept, seamVerts } = entry
      const cos = COS[q]
      const sin = SIN[q]
      const tx = at[0]
      const ty = at[1]
      const remap = new Uint32Array(nVerts)
      for (let v = 0; v < nVerts; v++) {
        const x = vp[stride * v]
        const y = vp[stride * v + 1]
        const z = vp[stride * v + 2]
        const wx = Math.fround(cos * x - sin * y + tx) || 0
        const wy = Math.fround(sin * x + cos * y + ty) || 0
        const wz = Math.fround(z) || 0
        if (seamVerts[v]) {
          const skey = `${wx},${wy},${wz}`
          const hit = seamMap.get(skey)
          if (hit !== undefined) {
            remap[v] = hit
            continue
          }
          const id = outVerts++
          seamMap.set(skey, id)
          isSeamVert[id] = 1
          posBuf[3 * id] = wx
          posBuf[3 * id + 1] = wy
          posBuf[3 * id + 2] = wz
          remap[v] = id
        } else {
          const id = outVerts++
          posBuf[3 * id] = wx
          posBuf[3 * id + 1] = wy
          posBuf[3 * id + 2] = wz
          remap[v] = id
        }
      }
      for (let k = 0; k < kept.length; k++) indices[iOff + k] = remap[kept[k]]
      iOff += kept.length
    }

    if (!verifySeamPairing(indices, isSeamVert)) return null
    const positions = posBuf.subarray(0, 3 * outVerts)
    return rawManifold(wasm, { positions, indices }, "embedded", false)
  })
  return stitched ?? buildHolderRegionDirect(wasm, grid, res, c0, c1, r0, r1)
}

export function buildHolder(
  wasm: ManifoldToplevel,
  grid: Grid,
  res: Resolution,
  cache?: HolderCellCache
): Manifold {
  return buildHolderRegion(wasm, grid, res, undefined, cache)
}
