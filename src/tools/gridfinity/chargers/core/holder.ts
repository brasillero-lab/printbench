import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { verifySeamPairing } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import {
  loftSections,
  roundedPrism,
  roundedRectPoints,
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
  binOuterSize,
  FOOT_HEIGHT,
  PITCH,
} from "../../core/spec"
import {
  center,
  clearanceError,
  GROOVE_DEPTH,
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

const cellOn = (grid: Grid, c: number, r: number) =>
  c >= 0 &&
  r >= 0 &&
  c < grid.columns &&
  r < grid.rows &&
  !grid.cells[r * grid.columns + c].off

/** Splits larger grids along their longer axis into balanced strips for parallel preview builds. Every strip has a cell. */
export function previewRegions(grid: Grid, workers: number): HolderRegion[] {
  const whole: HolderRegion = { c0: 0, c1: grid.columns, r0: 0, r1: grid.rows }
  const cells = grid.cells.filter((c) => !c.off).length
  if (workers < 2 || cells < STRIP_MIN_CELLS) return [whole]
  const alongRows = grid.rows >= grid.columns
  const span = alongRows ? grid.rows : grid.columns
  const count = Math.min(workers, span)
  if (count < 2) return [whole]
  const across = alongRows ? grid.columns : grid.rows
  // Outer rows/columns carry extra edge/corner cell templates, so weight them slightly heavier.
  const weights = Array.from({ length: span }, (_, i) => {
    let on = 0
    for (let j = 0; j < across; j++)
      if (alongRows ? cellOn(grid, j, i) : cellOn(grid, i, j)) on++
    return ((i === 0 || i === span - 1 ? 1.35 : 1) * on) / across
  })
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
  ).filter(({ c0, c1, r0, r1 }) => {
    for (let r = r0; r < r1; r++)
      for (let c = c0; c < c1; c++) if (cellOn(grid, c, r)) return true
    return false
  })
}

// Edge bitmask in a cell's local frame: L = -X (1), F = -Y (2), R = +X (4), B = +Y (8).
// Corner bitmask: each corner takes the bit of the edge before it, so LF (1), FR (2), RB (4), BL (8).
// A 90° CCW turn maps -X → -Y → +X → +Y → -X (left shift by 1 mod 4) in both.
const rotMask = (mask: number, q: number) => {
  let m = mask
  for (let i = 0; i < q; i++) m = ((m << 1) | (m >> 3)) & 15
  return m
}

interface CellShape {
  /** Edges on the outside of the block. */
  outer: number
  /** Inner corners: both neighbours are there and the diagonal cell is not. */
  notch: number
  /** Edges shared with a cell of the same region. */
  seam: number
}

function cellShape(grid: Grid, c: number, r: number, region: HolderRegion): CellShape {
  const on = (dc: number, dr: number) => cellOn(grid, c + dc, r + dr)
  const near = [on(-1, 0), on(0, 1), on(1, 0), on(0, -1)]
  const diagonal = [on(-1, 1), on(1, 1), on(1, -1), on(-1, -1)]
  const inside = [c > region.c0, r < region.r1 - 1, c < region.c1 - 1, r > region.r0]
  const shape: CellShape = { outer: 0, notch: 0, seam: 0 }
  for (let i = 0; i < 4; i++) {
    const bit = 1 << i
    if (!near[i]) shape.outer |= bit
    else if (inside[i]) shape.seam |= bit
    if (near[i] && near[(i + 1) % 4] && !diagonal[i]) shape.notch |= bit
  }
  return shape
}

/** The same shape turned to the orientation all its rotations share, and the quarter turns back. */
function canonicalShape(shape: CellShape): [CellShape, number] {
  const order = (s: CellShape) => (s.outer << 8) | (s.notch << 4) | s.seam
  let best = shape
  let bestQ = 0
  for (let q = 1; q < 4; q++) {
    const back = (4 - q) % 4
    const candidate = {
      outer: rotMask(shape.outer, back),
      notch: rotMask(shape.notch, back),
      seam: rotMask(shape.seam, back),
    }
    if (order(candidate) < order(best)) {
      best = candidate
      bestQ = q
    }
  }
  return [best, bestQ]
}

/**
 * Body outline of one cell. Outside edges sit half the bin gap inside the cell. Outer corners are round.
 * An inner corner gives up the gap's square, so its walls line up with the neighbours'.
 */
function cellOutline({ outer, notch }: CellShape, res: Resolution): Vec2[] {
  const half = PITCH / 2
  const gap = BIN_GAP / 2
  const rad = BIN_OUTER_RADIUS
  const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
  const has = (mask: number, i: number) => !!(mask & (1 << (i % 4)))
  const x0 = -half + (has(outer, 0) ? gap : 0)
  const y0 = -half + (has(outer, 1) ? gap : 0)
  const x1 = half - (has(outer, 2) ? gap : 0)
  const y1 = half - (has(outer, 3) ? gap : 0)
  // Counter-clockwise from LF. The signs point out of the cell.
  const corners: [number, number, number, number][] = [
    [x0, y0, -1, -1],
    [x1, y0, 1, -1],
    [x1, y1, 1, 1],
    [x0, y1, -1, 1],
  ]
  return corners.flatMap(([x, y, sx, sy], i): Vec2[] => {
    if (has(outer, i) && has(outer, i + 1))
      return Array.from({ length: steps + 1 }, (_, k): Vec2 => {
        const a = ((180 + 90 * i + (90 * k) / steps) * Math.PI) / 180
        return [
          x - sx * rad + rad * Math.cos(a),
          y - sy * rad + rad * Math.sin(a),
        ]
      })
    if (!has(notch, i)) return [[x, y]]
    const alongX: Vec2 = [x - sx * gap, y]
    const alongY: Vec2 = [x, y - sy * gap]
    const inner: Vec2 = [x - sx * gap, y - sy * gap]
    return sx === sy ? [alongY, inner, alongX] : [alongX, inner, alongY]
  })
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

/** Top of one cell as a separate bin, sunk into the body so they join by volume overlap. */
const groovedTop = (wasm: ManifoldToplevel, res: Resolution) =>
  roundedPrism(
    wasm,
    binOuterSize(1),
    binOuterSize(1),
    BIN_OUTER_RADIUS,
    HEIGHT - GROOVE_DEPTH - 0.5,
    HEIGHT,
    res
  )

const bodyTop = (grid: Grid) => HEIGHT - (grid.grooves ? GROOVE_DEPTH : 0)

/** Direct kernel fallback for a region if the seam-stitching proof ever rejects a mesh. */
export function buildHolderRegionDirect(
  wasm: ManifoldToplevel,
  grid: Grid,
  res: Resolution,
  { c0, c1, r0, r1 }: HolderRegion
): Manifold {
  const { columns: cols } = grid
  return scoped((s) => {
    const oneFoot = s.own(holderFoot(wasm, res, grid.footStyle))
    const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ]
    // One bin outline per cell, bridged across every shared edge and every corner with four cells.
    const size = binOuterSize(1)
    const half = PITCH / 2
    const outline = roundedRectPoints(size, size, BIN_OUTER_RADIUS, res)
    const pieces: Vec2[][] = []
    grid.cells.forEach((cell, i) => {
      if (cell.off) return
      const c = i % cols
      const r = Math.floor(i / cols)
      const [x, y] = center(grid, i)
      pieces.push(outline.map(([px, py]) => [x + px, y + py]))
      const right = cellOn(grid, c + 1, r)
      const front = cellOn(grid, c, r + 1)
      if (right) pieces.push(box(x, y - size / 2, x + PITCH, y + size / 2))
      if (front) pieces.push(box(x - size / 2, y - PITCH, x + size / 2, y))
      if (right && front && cellOn(grid, c + 1, r + 1))
        pieces.push(box(x, y - PITCH, x + PITCH, y))
    })
    const whole = s.own(
      wasm.CrossSection.union(
        pieces.map((points) => s.own(new wasm.CrossSection([points])))
      )
    )
    const [left, back] = center(grid, r0 * cols + c0)
    const strip = s.own(
      new wasm.CrossSection([
        box(
          left - half,
          back + half - (r1 - r0) * PITCH,
          left - half + (c1 - c0) * PITCH,
          back + half
        ),
      ])
    )
    const cs = s.own(whole.intersect(strip))
    const body = s.own(
      s.own(cs.extrude(bodyTop(grid) - FOOT_HEIGHT)).translate([
        0,
        0,
        FOOT_HEIGHT,
      ])
    )
    const top = grid.grooves ? s.own(groovedTop(wasm, res)) : null
    const feet: Manifold[] = []
    const cutter = cellCutters(wasm, grid, res, s)
    const cuts: Manifold[] = []
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const i = r * cols + c
        const { type, turn, off } = grid.cells[i]
        if (off) continue
        const [tx, ty] = center(grid, i)
        feet.push(s.own(oneFoot.translate([tx, ty, 0])))
        if (top) feet.push(s.own(top.translate([tx, ty, 0])))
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
  if (grid.cells.every((c) => c.off))
    throw new Error("Ligue pelo menos uma célula.")
  const { columns: cols, rows } = grid
  const area = region ?? { c0: 0, c1: cols, r0: 0, r1: rows }
  const { c0, c1, r0, r1 } = area

  const scopeKey = `${grid.grooves}|${grid.footStyle}|${grid.clearance}|${res.arcStepDeg}|${res.minSegment ?? 0}`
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
    let oneTop: Manifold | null = null
    const getTop = () => (oneTop ??= s.own(groovedTop(wasm, res)))
    const half = PITCH / 2

    const stockCache = new Map<string, Manifold>()
    const getStock = (shape: CellShape) => {
      const key = `${shape.outer}:${shape.notch}`
      let st = stockCache.get(key)
      if (st) return st
      const cs = s.own(new wasm.CrossSection([cellOutline(shape, res)]))
      const prism = s.own(
        s.own(cs.extrude(bodyTop(grid) - FOOT_HEIGHT)).translate([
          0,
          0,
          FOOT_HEIGHT,
        ])
      )
      st = s.own(prism.add(getFoot()))
      if (grid.grooves) st = s.own(st.add(getTop()))
      stockCache.set(key, st)
      return st
    }

    const cutter = cellCutters(wasm, grid, res, s)

    // Single-cell grids need no seam stitching.
    if (c1 - c0 === 1 && r1 - r0 === 1) {
      const i = r0 * cols + c0
      const { type, turn } = grid.cells[i]
      const st = getStock(cellShape(grid, c0, r0, area))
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
    const getSolidMesh = (shape: CellShape, type: Grid["cells"][number]["type"], localTurn: number) => {
      const key = `${shape.outer}:${shape.notch}:${type}:${localTurn}`
      let mesh = solidCache.get(key)
      if (mesh) return mesh
      const st = getStock(shape)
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
        const { type, turn, off } = grid.cells[i]
        if (off) continue
        const own = cellShape(grid, c, r, area)
        // An inner cell fits any turn, so its plug picks the one that shares most templates.
        const [shape, q] =
          !own.outer && !own.notch && own.seam === 15
            ? [own, type === "none" ? 0 : Math.floor(turn)]
            : canonicalShape(own)
        const localTurn = type === "none" ? 0 : (turn - q + 4) % 4
        const key = `${shape.outer}:${shape.notch}:${shape.seam}:${type}:${localTurn}`
        let entry = cache?.entries.get(key) ?? localCache.get(key)
        if (!entry) {
          const mesh = getSolidMesh(shape, type, localTurn)
          const stride = mesh.numProp
          const vp = new Float32Array(mesh.vertProperties)
          const tv = mesh.triVerts
          const nVerts = vp.length / stride
          const hasL = !!(shape.seam & 1)
          const hasF = !!(shape.seam & 2)
          const hasR = !!(shape.seam & 4)
          const hasB = !!(shape.seam & 8)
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
  return stitched ?? buildHolderRegionDirect(wasm, grid, res, area)
}

export function buildHolder(
  wasm: ManifoldToplevel,
  grid: Grid,
  res: Resolution,
  cache?: HolderCellCache
): Manifold {
  return buildHolderRegion(wasm, grid, res, undefined, cache)
}
