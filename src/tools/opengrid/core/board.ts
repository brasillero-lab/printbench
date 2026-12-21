import type { Manifold, ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"

import { verifySeamPairing } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { arcSteps } from "@/shared/geometry/shapes"
import {
  BOARD_CORNER_CHAMFER,
  CORNER_CUT,
  CORNER_CUT_CHAMFER,
  FRAME_PROFILE,
  FULL_THICKNESS,
  LITE_SLOT_FROM_FRONT,
  PITCH,
  SCREW_COUNTERSINK_DEG,
  SCREW_DIAMETER,
  SCREW_HEAD_DIAMETER,
  SCREW_HEAD_INSET,
  SLOT_HEIGHT,
  SLOT_MOUTH_HALF,
  SLOT_WALL,
} from "./dimensions"
import { loft } from "./loft"
import { isCellOn, occupiedMask, regionLoops } from "./mask"
import { boardThickness, type BoardParams, type BoardVariant } from "./params"
import { OPENGRID_RESOLUTION, type Quality } from "./quality"

/** Cutters reach this far past every face they open, so no cut is coplanar with the slab. */
const OVERCUT = 1

/** Opening half-width (square) and |x| + |y| bound (corner cut) at a height of the Full profile. */
export interface OpeningSection {
  /** Board z. */
  z: number
  half: number
  diamond: number
}

function insetAt(zFull: number): number {
  const p = FRAME_PROFILE
  if (zFull <= p[0][1]) return p[0][0]
  for (let i = 1; i < p.length; i++) {
    const [x0, z0] = p[i - 1]
    const [x1, z1] = p[i]
    if (zFull <= z1) return x0 + ((x1 - x0) * (zFull - z0)) / (z1 - z0)
  }
  return p[p.length - 1][0]
}

function cornerCutAt(zFull: number): number {
  return CORNER_CUT - Math.max(0, CORNER_CUT_CHAMFER - zFull, zFull - (FULL_THICKNESS - CORNER_CUT_CHAMFER))
}

/** The variant is the top slice of the Full profile. Between consecutive sections every edge moves linearly. */
export function openingSections(variant: BoardVariant): OpeningSection[] {
  const z0 = FULL_THICKNESS - boardThickness(variant)
  const breaks = [z0, ...FRAME_PROFILE.map(([, z]) => z), CORNER_CUT_CHAMFER, FULL_THICKNESS - CORNER_CUT_CHAMFER]
    .filter((z) => z >= z0 - 1e-9 && z <= FULL_THICKNESS + 1e-9)
    .sort((a, b) => a - b)
    .filter((z, i, all) => i === 0 || z - all[i - 1] > 1e-9)
  return breaks.map((zFull) => ({
    z: zFull - z0,
    half: PITCH / 2 - insetAt(zFull),
    diamond: PITCH - Math.SQRT2 * cornerCutAt(zFull),
  }))
}

const FACE_NORMALS: readonly Vec2[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
]

/** Where consecutive faces meet, counter-clockwise from +x: four flats `half` from the axis, four corner faces |x| + |y| = `diamond`. */
export function frameRing(half: number, diamond: number, z: number): Vec3[] {
  const faces = FACE_NORMALS.map(([nx, ny]): Vec3 => [nx, ny, nx && ny ? diamond : half])
  return faces.map(([ax, ay, ad], i): Vec3 => {
    const [bx, by, bd] = faces[(i + 1) % faces.length]
    const det = ax * by - ay * bx
    return [(ad * by - ay * bd) / det, (ax * bd - ad * bx) / det, z]
  })
}

/** One cell's opening, centred on the origin: the frame faces lofted through the breakpoints, OVERCUT past both board faces. */
export function openingTemplate(wasm: ManifoldToplevel, variant: BoardVariant): Manifold {
  const sections = openingSections(variant)
  const first = sections[0]
  const last = sections[sections.length - 1]
  return loft(wasm, [
    frameRing(first.half, first.diamond, first.z - OVERCUT),
    ...sections.map((s) => frameRing(s.half, s.diamond, s.z)),
    frameRing(last.half, last.diamond, last.z + OVERCUT),
  ])
}

function ring(r: number, z: number, n: number): Vec3[] {
  return Array.from({ length: n }, (_, i): Vec3 => {
    const a = (2 * Math.PI * i) / n
    return [r * Math.cos(a), r * Math.sin(a), z]
  })
}

/** Through hole with a straight head recess under the front face, then a countersink down to the shaft. */
export function screwTemplate(wasm: ManifoldToplevel, thickness: number, segments: number): Manifold {
  const shaft = SCREW_DIAMETER / 2
  const head = SCREW_HEAD_DIAMETER / 2
  const headBottom = thickness - SCREW_HEAD_INSET
  const sinkBottom = headBottom - (head - shaft) / Math.tan((SCREW_COUNTERSINK_DEG * Math.PI) / 360)
  return loft(wasm, [ring(shaft, -OVERCUT, segments), ring(shaft, sinkBottom, segments), ring(head, headBottom, segments), ring(head, thickness + OVERCUT, segments)])
}

export function arcPoints(c: Vec2, r: number, from: Vec2, to: Vec2, segments: number): Vec2[] {
  const a0 = Math.atan2(from[1] - c[1], from[0] - c[0])
  let sweep = Math.atan2(to[1] - c[1], to[0] - c[0]) - a0
  // Every arc of the outline is shorter than a half turn.
  if (sweep > Math.PI) sweep -= 2 * Math.PI
  if (sweep < -Math.PI) sweep += 2 * Math.PI
  const steps = arcSteps((Math.abs(sweep) * 180) / Math.PI, r, { arcStepDeg: 360 / segments })
  return Array.from({ length: steps + 1 }, (_, i): Vec2 => {
    const a = a0 + (sweep * i) / steps
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]
  })
}

/** The slot wall as [half-width, depth] from the mouth to the far end; arcs keep `segments` steps per turn. */
export function slotWallSamples(segments: number): Vec2[] {
  const out: Vec2[] = [[SLOT_MOUTH_HALF, 0]]
  for (const { depth, width, centre } of SLOT_WALL) {
    const [w0, d0] = out[out.length - 1]
    if (centre) {
      const [cw, cd] = centre
      const r = Math.hypot(w0 - cw, d0 - cd)
      const a0 = Math.atan2(d0 - cd, w0 - cw)
      let sweep = Math.atan2(depth - cd, width - cw) - a0
      if (sweep > Math.PI) sweep -= 2 * Math.PI
      if (sweep < -Math.PI) sweep += 2 * Math.PI
      // Which side of its centre the wall runs on; no stretch crosses the centre's depth line.
      const side = Math.sign((w0 + width) / 2 - cw)
      const steps = arcSteps((Math.abs(sweep) * 180) / Math.PI, r, { arcStepDeg: 360 / segments })
      for (let i = 1; i < steps; i++) {
        const d = cd + r * Math.sin(a0 + (sweep * i) / steps)
        out.push([cw + side * Math.sqrt(Math.max(0, r * r - (d - cd) ** 2)), d])
      }
    }
    out.push([width, depth])
  }
  return out
}

/** z of the slot's bottom: Full centres it, Lite keeps it 1 mm under the front face. */
export function slotBottom(variant: BoardVariant): number {
  const t = boardThickness(variant)
  return variant === "full" ? (t - SLOT_HEIGHT) / 2 : t - LITE_SLOT_FROM_FRONT - SLOT_HEIGHT
}

/** One slot, mouth on y = 0, pointing to +y: the rectangle across it at each wall sample, from OVERCUT outside the edge. */
export function slotTemplate(wasm: ManifoldToplevel, variant: BoardVariant, segments: number): Manifold {
  const z0 = slotBottom(variant)
  const z1 = z0 + SLOT_HEIGHT
  const across = (w: number, d: number): Vec3[] => [
    [-w, d, z1],
    [w, d, z1],
    [w, d, z0],
    [-w, d, z0],
  ]
  return loft(wasm, [across(SLOT_MOUTH_HALF, -OVERCUT), ...slotWallSamples(segments).map(([w, d]) => across(w, d))])
}

export function screwSites(p: BoardParams): Vec2[] {
  if (p.screws === "nenhum" || p.columns < 2 || p.rows < 2) return []
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  const valid = new Set<number>()
  const key = (i: number, j: number) => j * p.columns + i
  const coords: [number, number][] = []
  for (let j = 1; j < p.rows; j++) {
    for (let i = 1; i < p.columns; i++) {
      if (
        isCellOn(mask, p.columns, p.rows, i - 1, j - 1) &&
        isCellOn(mask, p.columns, p.rows, i, j - 1) &&
        isCellOn(mask, p.columns, p.rows, i - 1, j) &&
        isCellOn(mask, p.columns, p.rows, i, j)
      ) {
        valid.add(key(i, j))
        coords.push([i, j])
      }
    }
  }
  const toWorld = ([i, j]: [number, number]): Vec2 => [(i - p.columns / 2) * PITCH, (j - p.rows / 2) * PITCH]
  if (p.screws === "todos") return coords.map(toWorld)
  return coords
    .filter(([i, j]) => (!valid.has(key(i - 1, j)) || !valid.has(key(i + 1, j))) && (!valid.has(key(i, j - 1)) || !valid.has(key(i, j + 1))))
    .map(toWorld)
}

export function cellCentres(p: BoardParams): Vec2[] {
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  const at = (i: number, n: number) => (i + 0.5 - n / 2) * PITCH
  const out: Vec2[] = []
  for (let j = 0; j < p.rows; j++) {
    for (let i = 0; i < p.columns; i++) {
      if (isCellOn(mask, p.columns, p.rows, i, j)) out.push([at(i, p.columns), at(j, p.rows)])
    }
  }
  return out
}

/** Quarter turns about Z, counter-clockwise. */
export type QuarterTurn = 0 | 1 | 2 | 3

/** Every slot: its mouth on an exposed two-cell board edge, turned so it points inward (unturned, it points to +y). */
export function slotSites(p: BoardParams): { at: Vec2; turn: QuarterTurn }[] {
  if (!p.connectorSlots) return []
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  const on = (i: number, j: number) => isCellOn(mask, p.columns, p.rows, i, j)
  const wx = (i: number) => (i - p.columns / 2) * PITCH
  const wy = (j: number) => (j - p.rows / 2) * PITCH
  const out: { at: Vec2; turn: QuarterTurn }[] = []
  for (let j = 0; j <= p.rows; j++) {
    for (let i = 1; i < p.columns; i++) {
      const below = on(i - 1, j - 1) || on(i, j - 1)
      const above = on(i - 1, j) || on(i, j)
      if (!below && on(i - 1, j) && on(i, j)) out.push({ at: [wx(i), wy(j)], turn: 0 })
      if (!above && on(i - 1, j - 1) && on(i, j - 1)) out.push({ at: [wx(i), wy(j)], turn: 2 })
    }
  }
  for (let j = 1; j < p.rows; j++) {
    for (let i = 0; i <= p.columns; i++) {
      const left = on(i - 1, j - 1) || on(i - 1, j)
      const right = on(i, j - 1) || on(i, j)
      if (!right && on(i - 1, j - 1) && on(i - 1, j)) out.push({ at: [wx(i), wy(j)], turn: 1 })
      if (!left && on(i, j - 1) && on(i, j)) out.push({ at: [wx(i), wy(j)], turn: 3 })
    }
  }
  return out
}

export function cornerChamferSites(p: BoardParams): { at: Vec2; turn: QuarterTurn }[] {
  if (!p.cornerChamfers) return []
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  const on = (i: number, j: number) => isCellOn(mask, p.columns, p.rows, i, j)
  const out: { at: Vec2; turn: QuarterTurn }[] = []
  const corners: readonly { qx: 1 | -1; qy: 1 | -1; turn: QuarterTurn }[] = [
    { qx: 1, qy: 1, turn: 0 },
    { qx: -1, qy: 1, turn: 1 },
    { qx: -1, qy: -1, turn: 2 },
    { qx: 1, qy: -1, turn: 3 },
  ]
  for (let j = 0; j < p.rows; j++) {
    for (let i = 0; i < p.columns; i++) {
      if (!on(i, j)) continue
      for (const { qx, qy, turn } of corners) {
        if (!on(i + qx, j) && !on(i, j + qy)) {
          const vx = (i + (qx > 0 ? 1 : 0) - p.columns / 2) * PITCH
          const vy = (j + (qy > 0 ? 1 : 0) - p.rows / 2) * PITCH
          out.push({ at: [vx, vy], turn })
        }
      }
    }
  }
  return out
}

export interface Placement {
  template: number
  at: Vec2
  turn: QuarterTurn
}

/**
 * One mesh of translated (and quarter-turned, exact in Float32) copies of kernel-built templates. Embedded only
 * because every caller places copies that are pairwise disjoint; Manifold.compose costs ~4× more here once their
 * bounding boxes overlap.
 */
export function composeDisjoint(wasm: ManifoldToplevel, templates: readonly Manifold[], placements: readonly Placement[]): Manifold {
  const meshes = templates.map((t) => t.getMesh())
  let verts = 0
  let tris = 0
  for (const { template } of placements) {
    verts += meshes[template].vertProperties.length / meshes[template].numProp
    tris += meshes[template].triVerts.length
  }
  const positions = new Float32Array(3 * verts)
  const indices = new Uint32Array(tris)
  let v = 0
  let k = 0
  for (const { template, at, turn } of placements) {
    const m = meshes[template]
    const stride = m.numProp
    const n = m.vertProperties.length / stride
    const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turn]
    for (let i = 0; i < n; i++) {
      const x = m.vertProperties[stride * i]
      const y = m.vertProperties[stride * i + 1]
      positions[3 * (v + i)] = cos * x - sin * y + at[0]
      positions[3 * (v + i) + 1] = sin * x + cos * y + at[1]
      positions[3 * (v + i) + 2] = m.vertProperties[stride * i + 2]
    }
    for (let i = 0; i < m.triVerts.length; i++) indices[k + i] = m.triVerts[i] + v
    v += n
    k += m.triVerts.length
  }
  return rawManifold(wasm, { positions, indices }, "embedded")
}

function chamferTemplate(wasm: ManifoldToplevel, thickness: number): Manifold {
  const c = BOARD_CORNER_CHAMFER
  const o = OVERCUT
  return scoped((s) => {
    const tri = s.own(
      wasm.CrossSection.ofPolygons([
        [
          [0, -c],
          [o, o],
          [-c, 0],
        ],
      ])
    )
    return s.own(tri.extrude(thickness + 2 * o)).translate([0, 0, -o])
  })
}

export interface CutterParts {
  /** Owned by the scope passed in. */
  templates: Manifold[]
  placements: Placement[]
}

export function cutterParts(
  wasm: ManifoldToplevel,
  p: BoardParams,
  quality: Quality,
  s: Scope,
  chamferOverride?: readonly { at: Vec2; turn: QuarterTurn }[]
): CutterParts {
  const t = boardThickness(p.variant)
  const segments = OPENGRID_RESOLUTION[quality].circleSegments
  const templates: Manifold[] = [s.own(openingTemplate(wasm, p.variant))]
  const placements: Placement[] = cellCentres(p).map((at) => ({ template: 0, at, turn: 0 }))
  const screws = screwSites(p)
  if (screws.length) {
    const template = templates.push(s.own(screwTemplate(wasm, t, segments))) - 1
    for (const at of screws) placements.push({ template, at, turn: 0 })
  }
  const slots = slotSites(p)
  if (slots.length) {
    const template = templates.push(s.own(slotTemplate(wasm, p.variant, segments))) - 1
    for (const { at, turn } of slots) placements.push({ template, at, turn })
  }
  const chamfers = chamferOverride ?? cornerChamferSites(p)
  if (chamfers.length) {
    const template = templates.push(s.own(chamferTemplate(wasm, t))) - 1
    for (const { at, turn } of chamfers) placements.push({ template, at, turn })
  }
  return { templates, placements }
}

/** Every cutter copy is disjoint from the others at these dimensions (board.test.ts proves it), so one mesh holds them all. */
export function boardCutter(wasm: ManifoldToplevel, p: BoardParams, quality: Quality): Manifold {
  return scoped((s) => {
    const { templates, placements } = cutterParts(wasm, p, quality, s)
    return composeDisjoint(wasm, templates, placements)
  })
}

/** A rectangle of the board between grid lines, mm. */
export interface Region {
  x0: number
  x1: number
  y0: number
  y1: number
}

export function wholeBoard(p: BoardParams): Region {
  const w = (p.columns * PITCH) / 2
  const h = (p.rows * PITCH) / 2
  return { x0: -w, x1: w, y0: -h, y1: h }
}

/** `count` strips across the longer side, cut at grid lines, as even as whole cells allow. */
export function boardStrips(p: BoardParams, count: number): Region[] {
  const whole = wholeBoard(p)
  const alongX = p.columns > p.rows
  const cells = alongX ? p.columns : p.rows
  const n = Math.max(1, Math.min(count, cells))
  return Array.from({ length: n }, (_, k) => {
    const lo = (Math.round((k * cells) / n) - cells / 2) * PITCH
    const hi = (Math.round(((k + 1) * cells) / n) - cells / 2) * PITCH
    return alongX ? { ...whole, x0: lo, x1: hi } : { ...whole, y0: lo, y1: hi }
  })
}

/** Below this many cells one job beats the messaging (Node: Full 4 × 4 is 21 ms whole; 6 × 6 drops from 42 to 20 ms in 4 strips). */
export const STRIP_MIN_CELLS = 25

/** Below this many active cells in a region, direct subtraction matches or beats canonical 1 × 1 cell stitching. */
export const STITCH_MIN_CELLS = 18

const HALF = PITCH / 2
const SEAM_EPS = 1e-4
/** Quantization bucket for seam hashing; every welded pair is verified against exact Float32 distance ≤ SEAM_WELD_EPS. */
const SEAM_QUANT = 1000
const SEAM_WELD_EPS = 1e-4

const CORNER_SPEC = [
  { dx: 1, dy: 1, lx: HALF, ly: HALF, ccwTurn: 2 as QuarterTurn, cwTurn: 1 as QuarterTurn, chTurn: 0 as QuarterTurn },
  { dx: 0, dy: 1, lx: -HALF, ly: HALF, ccwTurn: 3 as QuarterTurn, cwTurn: 2 as QuarterTurn, chTurn: 1 as QuarterTurn },
  { dx: 0, dy: 0, lx: -HALF, ly: -HALF, ccwTurn: 0 as QuarterTurn, cwTurn: 3 as QuarterTurn, chTurn: 2 as QuarterTurn },
  { dx: 1, dy: 0, lx: HALF, ly: -HALF, ccwTurn: 1 as QuarterTurn, cwTurn: 0 as QuarterTurn, chTurn: 3 as QuarterTurn },
] as const

const QUARTER_ROT: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]

// Maps world side bits (+X=1, -X=2, +Y=4, -Y=8) back to template local side bits before CCW rotation by `turn`.
const WORLD_TO_LOCAL_BIT: readonly (readonly [number, number, number, number])[] = [
  [1, 2, 4, 8],
  [8, 4, 1, 2],
  [2, 1, 8, 4],
  [4, 8, 2, 1],
]

interface CellTemplateMesh {
  vx: Float32Array
  vy: Float32Array
  vz: Float32Array
  onBoundary: Uint8Array
  triVerts: Uint32Array
  triSide: Uint8Array
  nVerts: number
  nTris: number
}

function regionCellRange(p: BoardParams, r: Region): [number, number, number, number] {
  const c0 = Math.max(0, Math.round(r.x0 / PITCH + p.columns / 2))
  const c1 = Math.min(p.columns, Math.round(r.x1 / PITCH + p.columns / 2))
  const r0 = Math.max(0, Math.round(r.y0 / PITCH + p.rows / 2))
  const r1 = Math.min(p.rows, Math.round(r.y1 / PITCH + p.rows / 2))
  return [c0, c1, r0, r1]
}

function regionHasActiveCell(p: BoardParams, mask: readonly boolean[], r: Region): boolean {
  const [c0, c1, r0, r1] = regionCellRange(p, r)
  for (let j = r0; j < r1; j++) for (let i = c0; i < c1; i++) if (isCellOn(mask, p.columns, p.rows, i, j)) return true
  return false
}

/** The preview's independent jobs: the whole board when small, else one non-empty strip per worker. */
export function previewRegions(p: BoardParams, workers: number): Region[] {
  const regions = p.columns * p.rows < STRIP_MIN_CELLS ? [wholeBoard(p)] : boardStrips(p, workers)
  if (!p.offCells?.length) return regions
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  const active = regions.filter((r) => regionHasActiveCell(p, mask, r))
  return active.length ? active : [wholeBoard(p)]
}

function touches(box: { min: Vec3; max: Vec3 }, { at, turn }: Placement, r: Region): boolean {
  const [cos, sin] = QUARTER_ROT[turn]
  const xs: number[] = []
  const ys: number[] = []
  for (const x of [box.min[0], box.max[0]]) {
    for (const y of [box.min[1], box.max[1]]) {
      xs.push(cos * x - sin * y + at[0])
      ys.push(sin * x + cos * y + at[1])
    }
  }
  return Math.max(...xs) > r.x0 && Math.min(...xs) < r.x1 && Math.max(...ys) > r.y0 && Math.min(...ys) < r.y1
}

/** Direct slab-minus-cutter construction; used for small regions, pinched preview masks and equivalence tests. */
export function buildRegionDirect(
  wasm: ManifoldToplevel,
  p: BoardParams,
  region: Region,
  quality: Quality,
  chamferOverride?: readonly { at: Vec2; turn: QuarterTurn }[]
): Manifold {
  const { Manifold } = wasm
  const t = boardThickness(p.variant)
  return scoped((s) => {
    const { templates, placements } = cutterParts(wasm, p, quality, s, chamferOverride)
    const boxes = templates.map((m) => m.boundingBox())
    const near = placements.filter((pl) => touches(boxes[pl.template], pl, region))
    let placed: Manifold
    if (p.offCells?.length) {
      const mask = occupiedMask(p.columns, p.rows, p.offCells)
      const [c0, c1, r0, r1] = regionCellRange(p, region)
      const loops = regionLoops(mask, p.columns, p.rows, c0, c1, r0, r1)
      if (!loops.length) return Manifold.compose([])
      const section = s.own(wasm.CrossSection.ofPolygons(loops))
      placed = s.own(section.extrude(t))
    } else {
      const slab = s.own(Manifold.cube([region.x1 - region.x0, region.y1 - region.y0, t], true))
      placed = s.own(slab.translate([(region.x0 + region.x1) / 2, (region.y0 + region.y1) / 2, t / 2]))
    }
    const cutter = s.own(composeDisjoint(wasm, templates, near))
    return placed.subtract(cutter)
  })
}

function hasRegionPinch(mask: readonly boolean[], cols: number, rows: number, c0: number, c1: number, r0: number, r1: number): boolean {
  const on = (i: number, j: number) => isCellOn(mask, cols, rows, i, j)
  for (let j = Math.max(1, r0); j < Math.min(rows, r1); j++) {
    for (let i = Math.max(1, c0); i < Math.min(cols, c1); i++) {
      const bl = on(i - 1, j - 1)
      const br = on(i, j - 1)
      const tl = on(i - 1, j)
      const tr = on(i, j)
      if ((bl && tr && !br && !tl) || (br && tl && !bl && !tr)) return true
    }
  }
  return false
}

/**
 * Stitches canonical 1 × 1 cell meshes across internal seams: every seam feature (screws at 4-multiple segments,
 * symmetric edge slots, plain walls) meets the grid plane identically on both sides, so dropping internal seam faces
 * and welding only seam vertices closes the board with a handful of single-cell booleans.
 */
function buildRegionStitched(
  wasm: ManifoldToplevel,
  p: BoardParams,
  region: Region,
  quality: Quality,
  chamferOverride?: readonly { at: Vec2; turn: QuarterTurn }[]
): Manifold | null {
  const [c0, c1, r0, r1] = regionCellRange(p, region)
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  const on = (i: number, j: number) => isCellOn(mask, p.columns, p.rows, i, j)
  if (p.offCells?.length && hasRegionPinch(mask, p.columns, p.rows, c0, c1, r0, r1)) return null

  const t = boardThickness(p.variant)
  const segments = OPENGRID_RESOLUTION[quality].circleSegments
  const w1 = p.columns + 1
  const vKey = (gx: number, gy: number) => gy * w1 + gx
  const vCount = w1 * (p.rows + 1)

  const screwSet = new Uint8Array(vCount)
  for (const [wx, wy] of screwSites(p)) {
    screwSet[vKey(Math.round(wx / PITCH + p.columns / 2), Math.round(wy / PITCH + p.rows / 2))] = 1
  }
  const slotMask = new Uint8Array(vCount)
  for (const { at, turn } of slotSites(p)) {
    slotMask[vKey(Math.round(at[0] / PITCH + p.columns / 2), Math.round(at[1] / PITCH + p.rows / 2))] |= 1 << turn
  }
  const chamferMask = new Uint8Array(vCount)
  for (const { at, turn } of chamferOverride ?? cornerChamferSites(p)) {
    chamferMask[vKey(Math.round(at[0] / PITCH + p.columns / 2), Math.round(at[1] / PITCH + p.rows / 2))] |= 1 << turn
  }

  // Returns 0..4 (none, screw, chamfer, ccwSlot, cwSlot) or -1 if two features ever coincide at one corner.
  const cornerCode = (i: number, j: number, c: number): number => {
    const sp = CORNER_SPEC[c]
    const k = vKey(i + sp.dx, j + sp.dy)
    let code = 0
    if (screwSet[k]) code = 1
    if (chamferMask[k] & (1 << sp.chTurn)) {
      if (code) return -1
      code = 2
    }
    const sm = slotMask[k]
    if (sm & (1 << sp.ccwTurn)) {
      if (code) return -1
      code = 3
    }
    if (sm & (1 << sp.cwTurn)) {
      if (code) return -1
      code = 4
    }
    return code
  }

  interface PlacedCell {
    cx: number
    cy: number
    key: number
    turn: QuarterTurn
    dropE: boolean
    dropW: boolean
    dropN: boolean
    dropS: boolean
  }
  const cells: PlacedCell[] = []
  const canonicalSpecs = new Map<number, readonly [number, number, number, number]>()

  for (let j = r0; j < r1; j++) {
    for (let i = c0; i < c1; i++) {
      if (!on(i, j)) continue
      const r0c = cornerCode(i, j, 0)
      const r1c = cornerCode(i, j, 1)
      const r2c = cornerCode(i, j, 2)
      const r3c = cornerCode(i, j, 3)
      if (r0c < 0 || r1c < 0 || r2c < 0 || r3c < 0) return null
      const raw: readonly [number, number, number, number] = [r0c, r1c, r2c, r3c]
      let bestKey = 9999
      let bestTurn: QuarterTurn = 0
      for (let turn = 0 as QuarterTurn; turn < 4; turn = (turn + 1) as QuarterTurn) {
        const k = raw[turn] * 125 + raw[(1 + turn) % 4] * 25 + raw[(2 + turn) % 4] * 5 + raw[(3 + turn) % 4]
        if (k < bestKey) {
          bestKey = k
          bestTurn = turn
        }
      }
      if (!canonicalSpecs.has(bestKey)) {
        canonicalSpecs.set(bestKey, [raw[bestTurn], raw[(1 + bestTurn) % 4], raw[(2 + bestTurn) % 4], raw[(3 + bestTurn) % 4]])
      }
      cells.push({
        cx: (i + 0.5 - p.columns / 2) * PITCH,
        cy: (j + 0.5 - p.rows / 2) * PITCH,
        key: bestKey,
        turn: bestTurn,
        dropE: i + 1 < c1 && on(i + 1, j),
        dropW: i - 1 >= c0 && on(i - 1, j),
        dropN: j + 1 < r1 && on(i, j + 1),
        dropS: j - 1 >= r0 && on(i, j - 1),
      })
    }
  }

  if (cells.length < STITCH_MIN_CELLS || cells.length < canonicalSpecs.size * 3) return null

  const templateMeshes = new Map<number, CellTemplateMesh>()
  let boxesValid = true
  scoped((s) => {
    const opening = s.own(openingTemplate(wasm, p.variant))
    let screw: Manifold | null = null
    let slot: Manifold | null = null
    let chamfer: Manifold | null = null
    const slab = s.own(s.own(wasm.Manifold.cube([PITCH, PITCH, t], true)).translate([0, 0, t / 2]))

    for (const [key, tup] of canonicalSpecs) {
      const templates: Manifold[] = [opening]
      const placements: Placement[] = [{ template: 0, at: [0, 0], turn: 0 }]
      let screwIdx = -1
      let slotIdx = -1
      let chamferIdx = -1
      for (let c = 0; c < 4; c++) {
        const code = tup[c]
        if (code === 0) continue
        const sp = CORNER_SPEC[c]
        if (code === 1) {
          if (screwIdx < 0) {
            if (!screw) screw = s.own(screwTemplate(wasm, t, segments))
            screwIdx = templates.push(screw) - 1
          }
          placements.push({ template: screwIdx, at: [sp.lx, sp.ly], turn: 0 })
        } else if (code === 2) {
          if (chamferIdx < 0) {
            if (!chamfer) chamfer = s.own(chamferTemplate(wasm, t))
            chamferIdx = templates.push(chamfer) - 1
          }
          placements.push({ template: chamferIdx, at: [sp.lx, sp.ly], turn: sp.chTurn })
        } else {
          if (slotIdx < 0) {
            if (!slot) slot = s.own(slotTemplate(wasm, p.variant, segments))
            slotIdx = templates.push(slot) - 1
          }
          placements.push({ template: slotIdx, at: [sp.lx, sp.ly], turn: code === 3 ? sp.ccwTurn : sp.cwTurn })
        }
      }
      const cutter = s.own(composeDisjoint(wasm, templates, placements))
      const cellSolid = s.own(slab.subtract(cutter))
      const mesh = cellSolid.getMesh()
      const stride = mesh.numProp
      const nVerts = mesh.vertProperties.length / stride
      const vx = new Float32Array(nVerts)
      const vy = new Float32Array(nVerts)
      const vz = new Float32Array(nVerts)
      const onBoundary = new Uint8Array(nVerts)
      for (let v = 0; v < nVerts; v++) {
        const x = mesh.vertProperties[stride * v]
        const y = mesh.vertProperties[stride * v + 1]
        const z = mesh.vertProperties[stride * v + 2]
        // Prove every cell stays inside its own disjoint grid box.
        if (Math.abs(x) > HALF + SEAM_EPS || Math.abs(y) > HALF + SEAM_EPS) {
          boxesValid = false
          return
        }
        vx[v] = x
        vy[v] = y
        vz[v] = z
        let b = 0
        if (Math.abs(x - HALF) < SEAM_EPS) b |= 1
        if (Math.abs(x + HALF) < SEAM_EPS) b |= 2
        if (Math.abs(y - HALF) < SEAM_EPS) b |= 4
        if (Math.abs(y + HALF) < SEAM_EPS) b |= 8
        onBoundary[v] = b
      }
      const triVerts = new Uint32Array(mesh.triVerts)
      const nTris = triVerts.length / 3
      const triSide = new Uint8Array(nTris)
      for (let k = 0; k < nTris; k++) {
        triSide[k] = onBoundary[triVerts[3 * k]] & onBoundary[triVerts[3 * k + 1]] & onBoundary[triVerts[3 * k + 2]]
      }
      templateMeshes.set(key, { vx, vy, vz, onBoundary, triVerts, triSide, nVerts, nTris })
    }
  })
  if (!boxesValid) return null

  let maxVerts = 0
  let maxTris = 0
  let maxSeam = 0
  for (const c of cells) {
    const tm = templateMeshes.get(c.key)!
    maxVerts += tm.nVerts
    maxTris += tm.nTris
    maxSeam += tm.nVerts
  }
  const positions = new Float32Array(maxVerts * 3)
  const indices = new Uint32Array(maxTris * 3)
  const isSeamVert = new Uint8Array(maxVerts)
  let cap = 1024
  while (cap < maxSeam * 2) cap <<= 1
  const maskCap = cap - 1
  const htVal = new Int32Array(cap).fill(-1)
  const htX = new Int32Array(cap)
  const htY = new Int32Array(cap)
  const htZ = new Int32Array(cap)

  let outVerts = 0
  let outIdx = 0
  let vMap = new Int32Array(4096)

  for (const c of cells) {
    const tm = templateMeshes.get(c.key)!
    const [cos, sin] = QUARTER_ROT[c.turn]
    const mapBits = WORLD_TO_LOCAL_BIT[c.turn]
    let localDrop = 0
    if (c.dropE) localDrop |= mapBits[0]
    if (c.dropW) localDrop |= mapBits[1]
    if (c.dropN) localDrop |= mapBits[2]
    if (c.dropS) localDrop |= mapBits[3]

    const { vx, vy, vz, onBoundary, triVerts, triSide, nVerts, nTris } = tm
    if (nVerts > vMap.length) vMap = new Int32Array(nVerts)
    vMap.fill(-1, 0, nVerts)

    for (let k = 0; k < nTris; k++) {
      if (triSide[k] & localDrop) continue
      for (let e = 0; e < 3; e++) {
        const v = triVerts[3 * k + e]
        let idx = vMap[v]
        if (idx < 0) {
          const x = Math.fround(cos * vx[v] - sin * vy[v] + c.cx) || 0
          const y = Math.fround(sin * vx[v] + cos * vy[v] + c.cy) || 0
          const z = Math.fround(vz[v]) || 0
          if (onBoundary[v] & localDrop) {
            const qx = Math.round(x * SEAM_QUANT)
            const qy = Math.round(y * SEAM_QUANT)
            const qz = Math.round(z * SEAM_QUANT)
            let h = (Math.imul(qx, 0x9e3779b1) ^ Math.imul(qy, 0x85ebca77) ^ Math.imul(qz, 0xc2b2ae3d)) & maskCap
            for (;;) {
              const cur = htVal[h]
              if (cur < 0) {
                idx = outVerts++
                positions[3 * idx] = x
                positions[3 * idx + 1] = y
                positions[3 * idx + 2] = z
                isSeamVert[idx] = 1
                htX[h] = qx
                htY[h] = qy
                htZ[h] = qz
                htVal[h] = idx
                break
              }
              if (htX[h] === qx && htY[h] === qy && htZ[h] === qz) {
                // Verify actual Float32 coincidence (within 3 ULPs at max board span), not just bucket equality.
                if (
                  Math.abs(positions[3 * cur] - x) > SEAM_WELD_EPS ||
                  Math.abs(positions[3 * cur + 1] - y) > SEAM_WELD_EPS ||
                  Math.abs(positions[3 * cur + 2] - z) > SEAM_WELD_EPS
                ) {
                  return null
                }
                idx = cur
                break
              }
              h = (h + 1) & maskCap
            }
          } else {
            idx = outVerts++
            positions[3 * idx] = x
            positions[3 * idx + 1] = y
            positions[3 * idx + 2] = z
          }
          vMap[v] = idx
        }
        indices[outIdx++] = idx
      }
    }
  }

  const finalIndices = indices.subarray(0, outIdx)
  if (!verifySeamPairing(finalIndices, isSeamVert)) return null

  return rawManifold(
    wasm,
    { positions: positions.subarray(0, outVerts * 3), indices: finalIndices },
    "embedded",
    false
  )
}

/** The board inside `region`: its slab minus the cutter copies that reach into it, so a hole on a seam is cut on both sides. */
export function buildRegion(
  wasm: ManifoldToplevel,
  p: BoardParams,
  region: Region,
  quality: Quality,
  chamferOverride?: readonly { at: Vec2; turn: QuarterTurn }[]
): Manifold {
  const [c0, c1, r0, r1] = regionCellRange(p, region)
  if ((c1 - c0) * (r1 - r0) >= STITCH_MIN_CELLS) {
    const stitched = buildRegionStitched(wasm, p, region, quality, chamferOverride)
    if (stitched) return stitched
  }
  return buildRegionDirect(wasm, p, region, quality, chamferOverride)
}

/** Centred in XY, wall side on z = 0, front face up. */
export function buildBoard(
  wasm: ManifoldToplevel,
  p: BoardParams,
  quality: Quality,
  chamferOverride?: readonly { at: Vec2; turn: QuarterTurn }[]
): Manifold {
  return buildRegion(wasm, p, wholeBoard(p), quality, chamferOverride)
}
