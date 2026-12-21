import { ValidationError } from "@/shared/errors"
import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { IntegrityError } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { loftSections, roundedPrism, type Resolution, type Section } from "@/shared/geometry/shapes"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { applyAffine, composeAffine, translation, type Affine } from "@/shared/geometry/stl"
import { packBeds, placement } from "./assembly"
import {
  binEnvelope,
  binParamErrors,
  buildBin,
  cavityContext,
  vaseInsertCentres,
  binHoleSites,
  cutoutInset,
  enabledCutouts,
  holeCutters,
  VASE_SLIT_REACH,
  vaseBars,
  vaseLayers,
  vaseLayerEnd,
  vaseHostSkin,
  vaseStepBlocks,
  vaseStepLimit,
  openSpaceStacks,
  bodyHeight,
  lipShape,
  type VaseBar,
  vaseSlitPlan,
  binRemovable,
  thumbscrewJoint,
  thumbscrewSites,
  foot,
  plateTop,
  plateNub,
  enabledDividerCutouts,
  binBody,
  buildSlidingLid,
  openSpaceSolids,
  vaseBodyParams,
  vaseFloorTop,
  vaseSlitWidth,
  binTextCutter,
  textFoot,
  type BinParams,
} from "./bin"

type VaseLayers = ReturnType<typeof vaseLayers>
import { formatNumber } from "@/shared/format"
import { cutoutCutter, wallNotchCutter } from "./cutouts"
import { lipOuterTop } from "./lip"
import { walls } from "./layout"
import { plateSolid } from "./removable"
import { BIN_OUTER_RADIUS, FOOT_HEIGHT, PITCH, binOuterSize } from "./spec"
import { thumbscrewSolid } from "./thumbscrew"

/** A hairline slit makes each layer one outline for the spiral. */

export interface BinPart {
  key: string
  name: string
  solid: Manifold
  /** Export placement on the build plate; the preview shows the parts assembled. */
  transform?: Affine
  role?: "plate" | "screw" | "lid" | "foot"
  /** Index of an earlier part with the identical solid: export meshes it once and places each copy by its transform. */
  sameAs?: number
  vaseIds?: VaseIds
}

export function vaseInsertFeet(p: BinParams): [number, number][] {
  return vaseInsertCentres(p)
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6

export function vaseSlitCutter(wasm: ManifoldToplevel, p: BinParams): Manifold {
  const plan = vaseSlitPlan(p)
  if (plan.u === null || plan.problem) throw new ValidationError(["Modo vaso: sem lugar para a fenda."])
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const floor = vaseFloorTop(p)
  const h = binEnvelope(p).z + 1 - floor
  const s = vaseSlitWidth(p)
  const along = plan.side === "front" || plan.side === "back"
  const r = VASE_SLIT_REACH
  const n = plan.reach
  const u = plan.u
  const box = wasm.Manifold.cube(along ? [s, r + n, h] : [r + n, s, h])
  const at: [number, number, number] =
    plan.side === "front"
      ? [u - s / 2, -D / 2 - r, floor]
      : plan.side === "back"
        ? [u - s / 2, D / 2 - n, floor]
        : plan.side === "left"
          ? [-W / 2 - r, u - s / 2, floor]
          : [W / 2 - n, u - s / 2, floor]
  const placed = box.translate(at)
  box.delete()
  return placed
}

/**
 * The air at one end of a bar, per layer held at the other end: u along the wall, v in layers above the floor
 * (z = floor + v·h), so layer heights stay exact through the 2D kernel.
 */
export function vaseGapRects(bar: Pick<VaseBar, "limits">, layers: VaseLayers, end: "from" | "to", u0: number, u1: number): [number, number][][] {
  const out: [number, number][][] = []
  for (let k = 0; k < layers.count; k++) {
    if (vaseLayerEnd(bar, layers, k) === end) continue
    // The first and last run past the floor and the top: a face on the floor's plane left needles in Float32.
    const lo = k === 0 ? -1 : k
    const hi = k === layers.count - 1 ? layers.count + 1 : k + 1
    out.push([
      [u0, lo],
      [u1, lo],
      [u1, hi],
      [u0, hi],
    ])
  }
  return out
}

/** mm, numeric. */
const GAP_OVERSHOOT = 0.01

/** mm, numeric. */
const STEP_SIMPLIFY = 1e-6

/** The air blocks are disjoint, so their union is a cheap compose and the bars cost one boolean. */
export function vaseDividerBars(wasm: ManifoldToplevel, p: BinParams, res: Resolution, trim?: Manifold): Manifold | null {
  const ctx = cavityContext(p)
  const ws = walls(p.layout, ctx)
  if (!ws.length) return null
  const { CrossSection, Manifold } = wasm
  const plans = vaseBars(p)
  if (plans.some((b) => !(b.free > 0) || !b.bonded)) throw new ValidationError(["Modo vaso: divisória sem trecho útil."])
  const layers = vaseLayers(p)
  if (vaseStepBlocks(p) > vaseStepLimit(p)) throw new ValidationError(["Modo vaso: divisórias demais para a altura de camada."])
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const d = ctx.thickness
  const t = vaseBodyParams(p).wallThickness
  const z0 = (FOOT_HEIGHT + layers.floor) / 2
  const skin = vaseHostSkin(p)
  return scoped((sc) => {
    // (u, v, w) → (w, u, v) for a wall at x = pos, (u, −w, v) for one at y = pos; v in layers above the floor.
    const blocks = (bar: VaseBar, end: "from" | "to", u0: number, u1: number): Manifold | null => {
      const w = bar.wall
      const rects = vaseGapRects(bar, layers, end, u0, u1)
      if (!rects.length) return null
      const side = sc.own(new CrossSection(rects, "Positive"))
      // Wider than the bar: faces coplanar with its sides left slivers, or bar pieces, behind.
      const slab = sc.own(sc.own(side.extrude(d + 2 * GAP_OVERSHOOT)).translate([0, 0, -GAP_OVERSHOOT]))
      const turned = sc.own(slab.rotate(w.axis === "x" ? [90, 0, 90] : [90, 0, 0]))
      const scaled = sc.own(turned.scale([1, 1, layers.h]))
      return sc.own(scaled.translate(w.axis === "x" ? [w.pos - d / 2, 0, layers.floor] : [0, w.pos + d / 2, layers.floor]))
    }
    const full = plans.map(({ wall: w, held }) => {
      const [start, end] = [held.from[0], held.to[1]]
      const size: [number, number, number] = w.axis === "x" ? [d, end - start, layers.top - z0] : [end - start, d, layers.top - z0]
      const corner: [number, number, number] = w.axis === "x" ? [w.pos - d / 2, start, z0] : [start, w.pos - d / 2, z0]
      return sc.own(sc.own(Manifold.cube(size)).translate(corner))
    })
    // At a host bar the air starts vaseHostSkin off the host's face: air touching that face left Float32
    // self-intersections, and air exactly as wide as the bar left pieces of it behind.
    const gaps: Manifold[] = []
    for (const bar of plans) {
      const w = bar.wall
      const [c0, c1] = w.axis === "x" ? [ctx.rect.y0, ctx.rect.y1] : [ctx.rect.x0, ctx.rect.x1]
      const atFrom = blocks(bar, "from", Math.abs(w.from - c0) < 1e-6 ? bar.held.from[0] - 1 : w.from + skin, bar.held.to[0])
      const atTo = blocks(bar, "to", bar.held.from[1], Math.abs(w.to - c1) < 1e-6 ? bar.held.to[1] + 1 : w.to - skin)
      for (const gap of [atFrom, atTo]) if (gap) gaps.push(gap)
    }
    const footprint = sc.own(roundedPrism(wasm, W - t, D - t, Math.max(0, BIN_OUTER_RADIUS - t / 2), z0 - 1, layers.top + 1, res))
    let bars = sc.own(sc.own(Manifold.union(full)).intersect(footprint))
    if (trim) bars = sc.own(bars.subtract(trim))
    if (gaps.length) bars = sc.own(bars.subtract(sc.own(Manifold.union(gaps))))
    return sc.keep(bars.asOriginal())
  })
}

/** mm, numeric: the kept zone's face stands this far outside the outer face where nothing is pinched. */
const PINCH_CLEAR = 0.05

/**
 * The outer body's kept zone, within the wall thickness of the open space (growing its rounded-rectangle sections
 * by t is exact). Lip notches are left out: their pockets lie inside the whole-bin pocket.
 */
export function vasePinchZone(wasm: ManifoldToplevel, p: BinParams, res: Resolution): Manifold | null {
  const lip = lipShape(p)
  if (!p.vasePinch || !lip) return null
  const q = { ...vaseBodyParams(p), lipNotches: false }
  const t = q.wallThickness
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  // The kept zone, as its inset from the outer face per height: > 0 is pinched.
  const profiles = openSpaceStacks(q, res).map((st) => st.map((s) => ({ z: s.z, g: (W - s.width) / 2 - t })))
  if (!profiles.some((pr) => pr.some((pt) => pt.g > PINCHED))) return null
  // Above the start of a rounded top the outer face curves in: the kept face leaves at 45° below it, so it never
  // meets the curve near tangent.
  const H = bodyHeight(p)
  const zVertical = H + Math.max(...lipOuterTop(lip, res).filter((pt) => pt.d <= 1e-9).map((pt) => pt.z))
  const capped = profiles.map((pr) => capProfile(pr, (z) => zVertical - PINCH_CLEAR - z))
  const top = binEnvelope(p).z
  // The corners stay PINCH_CLEAR tighter than the parallel offset: a concentric arc would cross the outer corner
  // exactly at its vertices, and the Float32 mesh kept those as doubled edges.
  const section = (z: number, g: number): Section => ({ z, width: W - 2 * g, depth: D - 2 * g, radius: Math.max(0, BIN_OUTER_RADIUS - g - PINCH_CLEAR) })
  const { Manifold } = wasm
  return scoped((sc) => {
    const zones = capped.map((pr) => {
      const sections = straight(keptZone(pr)).map((pt) => section(pt.z, pt.g))
      const first = sections[0]
      const last = sections[sections.length - 1]
      return sc.own(loftSections(wasm, [{ ...first, z: FOOT_HEIGHT - 2 }, ...sections, { ...last, z: top + 2 }], res))
    })
    return sc.keep(zones.length > 1 ? sc.own(Manifold.union(zones)) : zones[0])
  })
}

/** mm, numeric. */
const PINCHED = 1e-9

interface InsetPt {
  z: number
  g: number
}

/** The pointwise minimum of a piecewise-linear profile and a line, with the crossings inserted. */
function capProfile(pr: readonly InsetPt[], cap: (z: number) => number): InsetPt[] {
  const out: InsetPt[] = []
  for (let i = 0; i < pr.length; i++) {
    const a = pr[i]
    out.push({ z: a.z, g: Math.min(a.g, cap(a.z)) })
    const b = pr[i + 1]
    if (!b || !(b.z > a.z)) continue
    const da = a.g - cap(a.z)
    const db = b.g - cap(b.z)
    if (da * db < 0) {
      const z = a.z + (da / (da - db)) * (b.z - a.z)
      out.push({ z, g: cap(z) })
    }
  }
  return out
}

/** Drops points on a straight run (a capped stretch passes stack heights): each would be one more hull piece. */
function straight(pr: readonly InsetPt[]): InsetPt[] {
  const out: InsetPt[] = []
  for (const pt of pr) {
    const [a, b] = [out[out.length - 2], out[out.length - 1]]
    if (a && b && Math.abs((b.g - a.g) * (pt.z - a.z) - (pt.g - a.g) * (b.z - a.z)) < 1e-9 * Math.max(1, pt.z - a.z)) out.pop()
    out.push(pt)
  }
  return out
}

/**
 * Where the inner face is exactly t in, the kept face stands PINCH_CLEAR outside the outer face; next to a pinched
 * point it follows the pinched segment, so the two faces cross exactly where the inner face crosses inset t.
 */
function keptZone(pr: readonly InsetPt[]): InsetPt[] {
  const pinched = (pt: InsetPt | undefined) => !!pt && pt.g > PINCHED
  const out: InsetPt[] = []
  for (let i = 0; i < pr.length; i++) {
    const pt = pr[i]
    const prev = pinched(pr[i - 1]) ? pr[i - 1] : undefined
    const next = pinched(pr[i + 1]) ? pr[i + 1] : undefined
    const from = next && !prev ? next : prev && !next ? prev : undefined
    if (pinched(pt) || pt.g < -PINCH_CLEAR || (prev && next)) out.push(pt)
    else if (!from) out.push({ z: pt.z, g: -PINCH_CLEAR })
    else {
      const z = from.z + ((-PINCH_CLEAR - from.g) / (pt.g - from.g)) * (pt.z - from.z)
      const bound = from === next ? out[out.length - 1]?.z : pr[i + 1]?.z
      const fits = bound === undefined || (from === next ? z > bound : z < bound)
      out.push(fits ? { z, g: -PINCH_CLEAR } : pt)
    }
  }
  return out
}

export function vaseNotchCutter(wasm: ManifoldToplevel, p: BinParams, res: Resolution): Manifold | null {
  const q = vaseBodyParams(p)
  const notch = enabledCutouts(q)[0]
  if (!notch) return null
  const size = { x: binOuterSize(p.cellsX), y: binOuterSize(p.cellsY) }
  return scoped((sc) => sc.keep(cutoutCutter(wasm, notch.shape, notch.side, size, cutoutInset(q), binEnvelope(p).z, res, sc)))
}

/**
 * (outer ∩ pinch zone) − ((open ∪ slit ∪ notch) − bars): unioning the bars onto the finished shell joined a bar cap to
 * the coplanar rim and left a Float32 self-overlap in the export mesh.
 */
function buildVaseBody(wasm: ManifoldToplevel, p: BinParams, res: Resolution): { solid: Manifold; ids: VaseIds } {
  const { Manifold } = wasm
  return scoped((sc) => {
    let outer = sc.own(binBody(wasm, p, res))
    // On the outer body, not into the cutter: the pinch never meets the open space, whose rounded-top Float32
    // rings left zero-width slivers on the inner face when the two were joined. Bars past it lie outside anyway.
    const zone = vasePinchZone(wasm, p, res)
    if (zone) outer = sc.own(outer.intersect(sc.own(zone)))
    outer = sc.own(outer.asOriginal())
    const open = openSpaceSolids(wasm, vaseBodyParams(p), res).map((m) => sc.own(m))
    open.push(sc.own(vaseSlitCutter(wasm, p)))
    let cut = sc.own(Manifold.union(open))
    const notch = vaseNotchCutter(wasm, p, res)
    if (notch) cut = sc.own(cut.add(sc.own(notch)))
    const bars = vaseDividerBars(wasm, p, res, notch ?? undefined)
    if (bars) cut = sc.own(cut.subtract(sc.own(bars)))
    let solid = sc.own(outer.subtract(cut))
    // The layer steps leave fans of collinear triangles where a bar meets another; in Float32 they turn into
    // needles, which send the export down its slow certified path.
    if (bars) solid = sc.own(solid.simplify(STEP_SIMPLIFY))
    return { solid: sc.keep(solid), ids: { shell: outer.originalID(), ...(bars ? { bars: bars.originalID() } : {}) } }
  })
}

/** Distinct vertex heights exactly as the kernel holds them (doubles), sorted. */
export function vertexHeights(m: Manifold): number[] {
  const zs = new Set<number>()
  const copy = m.warpBatch((v, n) => {
    for (let i = 0; i < n; i++) zs.add(v[3 * i + 2])
  })
  copy.delete()
  return [...zs].sort((a, b) => a - b)
}

interface Plane {
  lo: number
  hi: number
  levels: number[]
}

function sectionPlanes(p: BinParams, levels: readonly number[]): Plane[] {
  const floor = vaseFloorTop(p)
  const planes: Plane[] = [{ lo: floor, hi: floor, levels: [floor] }]
  for (const z of [...levels].sort((a, b) => a - b)) {
    const last = planes[planes.length - 1]
    if (z < last.lo) continue
    if (z - last.lo <= COPLANAR && Math.fround(z) === Math.fround(last.lo)) {
      last.hi = Math.max(last.hi, z)
      last.levels.push(z)
    } else planes.push({ lo: z, hi: z, levels: [z] })
  }
  return planes
}

const between = (planes: readonly Plane[], i: number) => (planes[i].hi + planes[i + 1].lo) / 2

/**
 * Between two consecutive vertex heights the section's topology is constant, so the midpoint of each interval
 * certifies the whole interval, however thin.
 */
export function vaseSectionHeights(p: BinParams, levels: readonly number[]): number[] {
  const planes = sectionPlanes(p, levels)
  return planes.slice(0, -1).map((_, i) => between(planes, i))
}

/** originalIDs of a vase body's parts: the outer shell (outer body less the pinch) and the divider bars. */
export interface VaseIds {
  shell: number
  bars?: number
}

/**
 * Only heights that can change the section's topology: not those only shell triangles touch (the shell slices to
 * one rounded rectangle). With alternating bars each run between other events repeats every two layers, so it is
 * checked at its first three and last two intervals.
 */
export function vaseContourHeights(body: Manifold, p: BinParams, ids?: VaseIds): number[] {
  const levels = vertexHeights(body)
  if (!ids) return vaseSectionHeights(p, levels)
  const { event, bar } = classifyHeights(body, ids)
  const layers = vaseLayers(p)
  const onGrid = (pl: Plane) => {
    const k = Math.round((pl.lo - layers.floor) / layers.h)
    return ids.bars !== undefined && k >= 1 && k < layers.count && Math.abs(pl.lo - (layers.floor + k * layers.h)) <= COPLANAR && Math.abs(pl.lo - layers.top) > COPLANAR
  }
  const kind = (pl: Plane): "event" | "step" | "none" => {
    const zs = pl.levels.map((z) => Math.fround(z))
    if (zs.some((z) => event.has(z))) return "event"
    if (zs.some((z) => bar.has(z))) return onGrid(pl) ? "step" : "event"
    return "none"
  }
  const planes = sectionPlanes(p, levels).filter((pl, i) => i === 0 || kind(pl) !== "none")
  const out: number[] = []
  let run: number[] = []
  const flush = () => {
    const m = run.length - 1
    for (const j of new Set([0, 1, 2, m - 1, m])) if (j >= 0 && j <= m) out.push(run[j])
    run = []
  }
  for (let i = 0; i + 1 < planes.length; i++) {
    if (i > 0 && kind(planes[i]) !== "step") flush()
    run.push(between(planes, i))
  }
  flush()
  return out.sort((a, b) => a - b)
}

/** Float32 heights of the vertices any bar triangle touches, and of the others that more than shell triangles touch. */
function classifyHeights(body: Manifold, ids: VaseIds): { event: Set<number>; bar: Set<number> } {
  const mesh = body.getMesh()
  const n = mesh.vertProperties.length / mesh.numProp
  // Bit 1: a bar triangle, 2: a shell triangle, 4: any other.
  const touched = new Uint8Array(n)
  for (let r = 0; r < mesh.runOriginalID.length; r++) {
    const id = mesh.runOriginalID[r]
    const bit = id === ids.bars ? 1 : id === ids.shell ? 2 : 4
    for (let j = mesh.runIndex[r]; j < mesh.runIndex[r + 1]; j++) touched[mesh.triVerts[j]] |= bit
  }
  const event = new Set<number>()
  const bar = new Set<number>()
  for (let v = 0; v < n; v++) {
    const z = mesh.vertProperties[v * mesh.numProp + 2]
    if (touched[v] & 1) bar.add(z)
    else if (touched[v] & 4) event.add(z)
  }
  return { event, bar }
}

/**
 * mm. The kernel leaves one face height as several doubles a few ulps apart; slicing between them gives a
 * spurious second contour. Measured from the cluster's lowest level, never chained.
 */
const COPLANAR = 1e-6

/** mm². A real second contour has at least a wall thickness times a length of area. */
const CONTOUR_MIN_AREA = 1e-6

function polygonArea(pl: readonly (readonly number[])[]): number {
  let a = 0
  for (let i = 0; i < pl.length; i++) {
    const [x0, y0] = pl[i]
    const [x1, y1] = pl[(i + 1) % pl.length]
    a += x0 * y1 - x1 * y0
  }
  return a / 2
}

/** A sheet's thickness, 2·area / perimeter. */
function polygonThickness(pl: readonly (readonly number[])[]): number {
  let perimeter = 0
  for (let i = 0; i < pl.length; i++) {
    const [x0, y0] = pl[i]
    const [x1, y1] = pl[(i + 1) % pl.length]
    perimeter += Math.hypot(x1 - x0, y1 - y0)
  }
  return perimeter > 0 ? (2 * Math.abs(polygonArea(pl))) / perimeter : 0
}

export function checkVaseContour(body: Manifold, p: BinParams, ids?: VaseIds): void {
  // One Float32 step at the part's half extent: a thinner contour can't survive in the exported mesh. Real openings
  // are at least 32 of them (vaseMinOpening).
  const half = Math.max(binOuterSize(p.cellsX), binOuterSize(p.cellsY), 1) / 2
  const step = 2 ** (Math.floor(Math.log2(half)) - 23)
  for (const z of vaseContourHeights(body, p, ids)) {
    const cs = body.slice(z)
    let n: number
    try {
      n = cs.isEmpty() ? 0 : cs.numContour()
      // A face a few ulps off horizontal survives height clustering and slices to a zero-area extra contour; a
      // Float32 ring a few ulps off the doubles beside it slices to one thinner than the mesh can hold.
      if (n > 1) n = cs.toPolygons().filter((pl) => Math.abs(polygonArea(pl)) > CONTOUR_MIN_AREA && polygonThickness(pl) > step).length
    } finally {
      cs.delete()
    }
    if (n !== 1) {
      const at = formatNumber(z - FOOT_HEIGHT, 3)
      throw new IntegrityError(
        "bin.vase.contour",
        n === 0
          ? `a seção do corpo a ${at} mm do fundo ficou vazia; o modo vaso precisa de um contorno por camada`
          : `a seção do corpo a ${at} mm do fundo tem ${n} contornos; o modo vaso precisa de um só por camada (a fenda não atravessa a parede)`,
        `z=${+z.toFixed(4)}`
      )
    }
  }
}

function buildInsert(wasm: ManifoldToplevel, p: BinParams, res: Resolution, template: Manifold, [x, y]: [number, number]): Manifold {
  return scoped((s) => {
    const one = s.own(template.translate([x, y, 0]))
    const half = PITCH / (p.footDivision ?? 1) / 2
    const mine = binHoleSites(p).filter((site) => Math.abs(site.x - x) < half && Math.abs(site.y - y) < half)
    const holes = holeCutters(wasm, p, res, mine)
    const at = textFoot(p)
    const text = at && near(at[0], x) && near(at[1], y) ? binTextCutter(wasm, p, res) : null
    const cutters = [...(holes ? [s.own(holes)] : []), ...(text ? [s.own(text)] : [])]
    if (!cutters.length) return s.keep(one)
    return s.keep(s.own(one.subtract(cutters.length > 1 ? s.own(wasm.Manifold.union(cutters)) : cutters[0])))
  })
}

export function buildBinParts(wasm: ManifoldToplevel, p: BinParams, res: Resolution): BinPart[] {
  if (!p.vaseMode) return regularParts(wasm, p, res)
  const errors = binParamErrors(p)
  if (errors.length) throw new ValidationError(errors)
  const feet = vaseInsertFeet(p)
  const parts: BinPart[] = []
  const template = foot(wasm, res, p.footDivision ?? 1)
  try {
    const body = buildVaseBody(wasm, p, res)
    parts.push({ key: "body", name: "corpo (modo vaso)", solid: body.solid, transform: translation([0, 0, -FOOT_HEIGHT]), vaseIds: body.ids })
    feet.forEach((at, i) => parts.push({ key: `foot:${i + 1}`, name: `pé ${i + 1}`, solid: buildInsert(wasm, p, res, template, at), role: "foot" }))
  } catch (e) {
    // The caller owns the parts only on success.
    for (const part of parts) part.solid.delete()
    throw e
  } finally {
    template.delete()
  }
  packExtras(parts)
  return parts
}

function screwParts(wasm: ManifoldToplevel, p: BinParams, res: Resolution, sites: [number, number][], first: number): BinPart[] {
  const joint = thumbscrewJoint(p)
  const zSeat = joint.seat
  const plain = res.arcStepDeg >= PREVIEW_RESOLUTION.arcStepDeg
  const shape = { length: p.thumbscrewLength, headDiameter: p.thumbscrewHeadDiameter, headHeight: p.thumbscrewHeadHeight, slotWidth: p.thumbscrewSlotWidth }
  // The head bears on the pocket roof, whatever its height.
  const zHead = -zSeat + joint.pocketDepth - shape.headHeight
  const template = thumbscrewSolid(wasm, shape, zHead, res, plain)
  try {
    const D = binOuterSize(p.cellsY)
    const step = shape.headDiameter + PLATE_GAP / 2
    return sites.map((site, i) => {
      const [x, y] = plain ? site : sites[0]
      const target: [number, number] = [-binOuterSize(p.cellsX) / 2 + shape.headDiameter / 2 + i * step, -D / 2 - PLATE_GAP - shape.headDiameter / 2]
      return {
        key: `screw:${i + 1}`,
        name: `thumbscrew ${i + 1}`,
        solid: template.translate([x, y, 0]),
        role: "screw" as const,
        transform: translation([target[0] - x, target[1] - y, -zHead]),
        ...(!plain && i > 0 ? { sameAs: first } : {}),
      }
    })
  } finally {
    template.delete()
  }
}

function slidingLidPart(wasm: ManifoldToplevel, p: BinParams, res: Resolution): BinPart {
  return scoped((s) => {
    const closed = s.own(buildSlidingLid(wasm, p, res)!)
    const solid = s.own(closed.translate([0, -(binOuterSize(p.cellsY) + PLATE_GAP), 0]))
    const flat = layFlat(solid.boundingBox() as { min: [number, number, number]; max: [number, number, number] }, [0, 0], { axis: 2, sign: 1 })
    return { key: "lid", name: "tampa deslizante", solid: s.keep(solid), role: "lid" as const, transform: flat.transform }
  })
}

function packExtras(parts: BinPart[]): void {
  if (parts.length < 2) return
  const boxOf = (part: BinPart) => {
    const b = part.solid.boundingBox()
    const t = part.transform ?? IDENTITY
    const corners: [number, number, number][] = []
    for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) corners.push(applyAffine(t, [x, y, z]))
    return {
      min: [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]))),
      max: [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i]))),
    }
  }
  const main = boxOf(parts[0])
  const boxes = parts.slice(1).map(boxOf)
  const sizes = boxes.map((b) => ({ w: b.max[0] - b.min[0], d: b.max[1] - b.min[1] }))
  const width = Math.max(main.max[0] - main.min[0], ...sizes.map((z) => Math.min(z.w, z.d)))
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].w * sizes[b].d - sizes[a].w * sizes[a].d)
  const packed = packBeds(
    order.map((i) => sizes[i]),
    width,
    Infinity,
    PLATE_GAP
  )
  const depthOf = (k: number) => (packed[k].rotated ? sizes[order[k]].w : sizes[order[k]].d)
  const total = Math.max(...packed.map((pk, k) => pk.y + depthOf(k)))
  const y0 = main.min[1] - PLATE_GAP - total
  packed.forEach((pk, k) => {
    const i = order[k]
    const part = parts[i + 1]
    const place = placement(boxes[i], main.min[0] + pk.x, y0 + pk.y, pk.rotated)
    part.transform = composeAffine(part.transform ?? IDENTITY, place)
  })
}

const IDENTITY: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

const PLATE_GAP = 10

function layFlat(
  box: { min: [number, number, number]; max: [number, number, number] },
  at: [number, number],
  up?: { axis: number; sign: 1 | -1 }
): { transform: Affine; depth: number } {
  const ext = [0, 1, 2].map((i) => box.max[i] - box.min[i])
  // With `up`, that axis goes to z' even when it is not the smallest (a plate's T rails: the plain face goes down).
  const order = up
    ? [...[0, 1, 2].filter((i) => i !== up.axis).sort((i, j) => ext[j] - ext[i]), up.axis]
    : [0, 1, 2].sort((i, j) => ext[j] - ext[i])
  const m = Array(9).fill(0) as number[]
  order.forEach((src, dst) => (m[src * 3 + dst] = 1))
  if (up) m[up.axis * 3 + 2] = up.sign
  // A permutation's determinant is its parity; flip y' to keep a proper rotation.
  const det =
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
  if (det < 0) m[order[1] * 3 + 1] = -1
  const rot = [...m, 0, 0, 0] as Affine
  const corners: [number, number, number][] = []
  for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) corners.push(applyAffine(rot, [x, y, z]))
  const min = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i])))
  return { transform: [...m, at[0] - min[0], at[1] - min[1], -min[2]] as Affine, depth: ext[order[1]] }
}

function regularParts(wasm: ManifoldToplevel, p: BinParams, res: Resolution): BinPart[] {
  const body = buildBin(wasm, p, res)
  const plan = binRemovable(p)
  const screws = thumbscrewSites(p)
  if (!plan.plates.length && !screws.length && !p.slidingLid) return [{ key: "body", name: "", solid: body }]
  const parts: BinPart[] = [{ key: "body", name: "", solid: body }]
  try {
    if (p.slidingLid) parts.push(slidingLidPart(wasm, p, res))
    if (screws.length) parts.push(...screwParts(wasm, p, res, screws, parts.length))
    const z0 = p.floorTop
    const z1 = plateTop(p)
    const W = binOuterSize(p.cellsX)
    const D = binOuterSize(p.cellsY)
    const nub = plateNub(p, res)
    const notches = enabledDividerCutouts(p)
    let y = -D / 2
    for (const plate of plan.plates) {
      const solid = scoped((s) =>
        s.keep(
          plateSolid(
            wasm,
            plate,
            {
              d: p.dividerThickness,
              z0,
              z1,
              widthClearance: p.plateWidthClearance,
              lengthClearance: p.plateLengthClearance,
              railDepth: p.railDepth,
              nub: nub ?? undefined,
              teeChannels: plan.channels.filter((ch) => ch.owner === plate.index),
              teeFillets: plan.fillets.filter((f) => f.owner === plate.index),
              resolution: res,
              cutters: notches
                .filter((n) => n.plate?.index === plate.index)
                .map((n) => wallNotchCutter(wasm, n.shape, { axis: plate.axis, pos: plate.pos, mid: (n.wall.from + n.wall.to) / 2 }, p.dividerThickness, n.top, res, s)),
            },
            s
          )
        )
      )
      const up = plate.railSide ? { axis: plate.axis === "x" ? 0 : 1, sign: plate.railSide } : undefined
      const flat = layFlat(solid.boundingBox() as { min: [number, number, number]; max: [number, number, number] }, [W / 2 + PLATE_GAP, y], up)
      parts.push({ key: `plate:${plate.index}`, name: `divisória ${plate.index}`, solid, role: "plate", transform: flat.transform })
      y += flat.depth + PLATE_GAP
    }
  } catch (e) {
    for (const part of parts) part.solid.delete()
    throw e
  }
  packExtras(parts)
  return parts
}



