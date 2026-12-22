// Every pocket is a union of convex parts (a core polygon grown by a radius), so the wall checks are analytic and the
// solids convex hulls, one template per distinct pocket.
import type { Manifold, ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import { segmentDistance } from "@/shared/geometry/planar"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { arcSteps, loftOutlines, type Resolution } from "@/shared/geometry/shapes"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_MIN_WALL, DEFAULT_POCKET_CHAMFER, DEFAULT_POCKET_CLEARANCE, DEFAULT_POCKET_FINGER_WIDTH, DEFAULT_POCKET_SPACING } from "./conventions"
import type { WallSide } from "./cutouts"
import type { Rect } from "./layout"

export type PocketShapeKind = "circle" | "rect" | "rounded" | "slot" | "polygon"
export const POCKET_SHAPES: readonly PocketShapeKind[] = ["circle", "rect", "rounded", "slot", "polygon"]

export type FingerAccess = "none" | "notch" | "scoop"
export const FINGER_ACCESSES: readonly FingerAccess[] = ["none", "notch", "scoop"]

export type FingerSide = "front" | "back" | "left" | "right"
export const FINGER_SIDES: readonly FingerSide[] = ["front", "back", "left", "right"]

export type PocketAlign = "start" | "center" | "end"
export const POCKET_ALIGNS: readonly PocketAlign[] = ["start", "center", "end"]

/** Sized by the item it holds; the pocket is that outline grown by clearance / 2 all round. */
export interface PocketShape {
  shape: PocketShapeKind
  /** X size of the item: the diameter (circle), the width across flats (polygon), the width (rect, rounded, slot). */
  width: number
  /** Y size of the item (rect, rounded, slot; a slot runs along Y and needs length ≥ width). */
  length: number
  radius: number
  /** 3–12; a flat faces +X. */
  sides: number
  depth: number
  /** Total, so clearance / 2 per side. */
  clearance: number
  /** 45° at the mouth: horizontal = vertical leg. */
  chamfer: number
  finger: FingerAccess
  fingerSide: FingerSide
  fingerWidth: number
  /** 0 = unknown; used to check the lids and stacking. */
  itemHeight: number
  /** "" = custom; editing keeps it as a reference. */
  catalogId: string
}

export interface PocketFill extends PocketShape {
  /** 0 = as many as fit. */
  countX: number
  countY: number
  /** Mouth to mouth. */
  spacing: number
  alignX: PocketAlign
  alignY: PocketAlign
  /** Degrees, counter-clockwise. */
  rotation: number
}

export interface PocketItem extends PocketShape {
  id: string
  x: number
  y: number
  rotation: number
}

export const DEFAULT_POCKET_SHAPE: PocketShape = {
  shape: "circle",
  width: 10,
  length: 20,
  radius: 1,
  sides: 6,
  depth: 5,
  clearance: DEFAULT_POCKET_CLEARANCE,
  chamfer: DEFAULT_POCKET_CHAMFER,
  finger: "none",
  fingerSide: "front",
  fingerWidth: DEFAULT_POCKET_FINGER_WIDTH,
  itemHeight: 0,
  catalogId: "",
}

export const DEFAULT_POCKET_FILL: PocketFill = {
  ...DEFAULT_POCKET_SHAPE,
  countX: 0,
  countY: 0,
  spacing: DEFAULT_POCKET_SPACING,
  alignX: "center",
  alignY: "center",
  rotation: 0,
}

export const DEFAULT_POCKET_ITEM: PocketItem = { ...DEFAULT_POCKET_SHAPE, id: "p1", x: 0, y: 0, rotation: 0 }

export const POCKET_SHAPE_KEYS = Object.keys(DEFAULT_POCKET_SHAPE) as (keyof PocketShape)[]

export function shapeOf(s: PocketShape): PocketShape {
  return Object.fromEntries(POCKET_SHAPE_KEYS.map((k) => [k, s[k]])) as unknown as PocketShape
}

export interface Part {
  core: Vec2[]
  r: number
}

const rot = ([x, y]: Vec2, c: number, s: number): Vec2 => [x * c - y * s, x * s + y * c]

export function placePart(part: Part, x: number, y: number, deg: number): Part {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { core: part.core.map((v) => { const [u, w] = rot(v, c, s); return [u + x, w + y] as Vec2 }), r: part.r }
}

const grow = (part: Part, d: number): Part => ({ core: part.core, r: part.r + d })

/** Support function: how far the part reaches along unit direction u. */
function support(part: Part, u: Vec2): number {
  return Math.max(...part.core.map((v) => v[0] * u[0] + v[1] * u[1])) + part.r
}

const SIDE_DIR: Record<FingerSide, Vec2> = { front: [0, -1], back: [0, 1], left: [-1, 0], right: [1, 0] }

/** A rounded rectangle whose radius is half its sides collapses to a point, a slot as wide as long to its centre. */
export function normalizeCore(points: readonly Vec2[]): Vec2[] {
  const distinct: Vec2[] = []
  for (const q of points) if (!distinct.some((d) => Math.hypot(d[0] - q[0], d[1] - q[1]) < 1e-9)) distinct.push(q)
  if (distinct.length <= 2) return distinct
  const hull = hull2d(distinct)
  if (hull.length >= 3) return hull
  let a = distinct[0]
  let b = distinct[1]
  for (const p of distinct) for (const q of distinct) if (Math.hypot(p[0] - q[0], p[1] - q[1]) > Math.hypot(a[0] - b[0], a[1] - b[1])) [a, b] = [p, q]
  return [a, b]
}

export function bodyPart(s: PocketShape): Part {
  const raw = rawBodyPart(s)
  return { core: normalizeCore(raw.core), r: raw.r }
}

function rawBodyPart(s: PocketShape): Part {
  const c = s.clearance / 2
  switch (s.shape) {
    case "circle":
      return { core: [[0, 0]], r: s.width / 2 + c }
    case "rect": {
      // Sharp corners: the rectangle grown by c along each axis contains the true offset.
      const hx = s.width / 2 + c
      const hy = s.length / 2 + c
      return { core: [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]], r: 0 }
    }
    case "rounded": {
      const rr = Math.max(0, Math.min(s.radius, s.width / 2, s.length / 2))
      const hx = s.width / 2 - rr
      const hy = s.length / 2 - rr
      return { core: [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]], r: rr + c }
    }
    case "slot": {
      const h = Math.max(0, (s.length - s.width) / 2)
      return { core: [[0, -h], [0, h]], r: s.width / 2 + c }
    }
    case "polygon": {
      // Inradius (width / 2) grown by c; a flat faces +X (vertices at ±π/n).
      const n = Math.round(s.sides)
      const R = (s.width / 2 + c) / Math.cos(Math.PI / n)
      return { core: Array.from({ length: n }, (_, k) => [R * Math.cos(((2 * k + 1) * Math.PI) / n), R * Math.sin(((2 * k + 1) * Math.PI) / n)] as Vec2), r: 0 }
    }
  }
}

function fingerFrame(s: PocketShape): { u: Vec2; v: Vec2; e: number } {
  const u = SIDE_DIR[s.fingerSide]
  return { u, v: [-u[1], u[0]], e: support(bodyPart(s), u) }
}

function notchPart(s: PocketShape): Part {
  const { u, e } = fingerFrame(s)
  return { core: normalizeCore([[0, 0], [u[0] * e, u[1] * e]]), r: s.fingerWidth / 2 }
}

function scoopPart(s: PocketShape): Part {
  const { u, v, e } = fingerFrame(s)
  const R = s.depth
  const w = s.fingerWidth / 2
  const at = (a: number, b: number): Vec2 => [u[0] * a + v[0] * b, u[1] * a + v[1] * b]
  return { core: [at(e - R, -w), at(e + R, -w), at(e + R, w), at(e - R, w)], r: 0 }
}

/** What the wall checks read: the mouths (body and notch grown by the chamfer) and the scoop. */
export function pocketFootprint(s: PocketShape): Part[] {
  const out = [grow(bodyPart(s), s.chamfer)]
  if (s.finger === "notch") out.push(grow(notchPart(s), s.chamfer))
  if (s.finger === "scoop") out.push(scoopPart(s))
  return out
}

export function partsBox(parts: readonly Part[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of parts) {
    for (const [x, y] of p.core) {
      x0 = Math.min(x0, x - p.r)
      x1 = Math.max(x1, x + p.r)
      y0 = Math.min(y0, y - p.r)
      y1 = Math.max(y1, y + p.r)
    }
  }
  return { x0, y0, x1, y1 }
}

function edges(core: readonly Vec2[]): [Vec2, Vec2][] {
  if (core.length === 1) return [[core[0], core[0]]]
  if (core.length === 2) return [[core[0], core[1]]]
  return core.map((v, i) => [v, core[(i + 1) % core.length]])
}

function insideConvex(q: Vec2, poly: readonly Vec2[]): boolean {
  if (poly.length < 3) return false
  let sign = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const c = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])
    if (Math.abs(c) < 1e-12) continue
    if (sign === 0) sign = Math.sign(c)
    else if (Math.sign(c) !== sign) return false
  }
  return sign !== 0
}

export function partGap(a: Part, b: Part): number {
  let d = Infinity
  if (a.core.some((q) => insideConvex(q, b.core)) || b.core.some((q) => insideConvex(q, a.core))) d = 0
  else for (const [a0, a1] of edges(a.core)) for (const [b0, b1] of edges(b.core)) d = Math.min(d, segmentDistance(a0, a1, b0, b1))
  return Math.max(0, d - a.r - b.r)
}

function discInside([x, y]: Vec2, r: number, area: PocketArea, m: number): boolean {
  const u = Math.abs(x)
  const v = Math.abs(y)
  const t = r + m
  if (u + t > area.hx + 1e-9 || v + t > area.hy + 1e-9) return false
  if (t >= area.radius) return true
  return Math.hypot(Math.max(0, u - (area.hx - area.radius)), Math.max(0, v - (area.hy - area.radius))) <= area.radius - t + 1e-9
}

function partInside(part: Part, area: PocketArea, m: number): boolean {
  return part.core.every((q) => discInside(q, part.r, area, m))
}

/** Arcs are circumscribed so a facet never intrudes into the item's clearance; the checks grow radii by the preview's worst case. */
export function pocketSegments(res: Resolution): number {
  return 4 * Math.ceil(360 / res.arcStepDeg / 4)
}

const CHECK_FACTOR = 1 / Math.cos(Math.PI / pocketSegments(PREVIEW_RESOLUTION))

const checked = (part: Part): Part => ({ core: part.core, r: part.r * CHECK_FACTOR })

export interface PocketArea {
  hx: number
  hy: number
  radius: number
}

export interface PlacedPocket {
  shape: PocketShape
  x: number
  y: number
  rotation: number
  source: { kind: "fill"; compartmentId: string; compartment: number; index: number } | { kind: "item"; id: string; index: number }
}

/** How a placed pocket is named in a message: its key variant and the values that name it (`suffix` for a second pocket). */
function placedName(p: PlacedPocket, suffix = ""): { variant: "fill" | "item"; values: Record<string, string> } {
  return p.source.kind === "fill"
    ? { variant: "fill", values: { [`n${suffix}`]: String(p.source.index + 1), [`c${suffix}`]: String(p.source.compartment) } }
    : { variant: "item", values: { [`n${suffix}`]: String(p.source.index + 1) } }
}

function placedMessage(check: string, p: PlacedPocket, values: Record<string, string> = {}): Message {
  const name = placedName(p)
  return message(`gridfinity.rules.bin.pockets.placed.${check}.${name.variant}` as MessageKey, { ...name.values, ...values })
}

export function placedFootprint(p: PlacedPocket): Part[] {
  return pocketFootprint(p.shape).map((part) => placePart(part, p.x, p.y, p.rotation))
}

/** Null for invalid inputs (e.g. a polygon with 2³² sides), so nothing is allocated from them. */
export function drawableFootprint(p: PlacedPocket): Part[] | null {
  if (![p.x, p.y, p.rotation].every(Number.isFinite) || shapeErrors(p.shape).length) return null
  return placedFootprint(p)
}

function inArea(p: PlacedPocket, area: PocketArea, m: number): boolean {
  return placedFootprint(p).every((part) => partInside(checked(part), area, m))
}

function bodyClear(p: PlacedPocket, itemArea: PocketArea | null): boolean {
  return !itemArea || partInside(checked(placePart(bodyPart(p.shape), p.x, p.y, p.rotation)), itemArea, 0)
}

const align = (a: PocketAlign, lo: number, hi: number, span: number) => (a === "start" ? lo : a === "end" ? hi - span : (lo + hi - span) / 2)

/** Fixed counts are laid out even if they don't fit; validation then says so. */
export function fillPockets(fill: PocketFill, comp: { id: string; index: number; rect: Rect }, area: PocketArea, itemArea: PocketArea | null): PlacedPocket[] {
  return fillGrid(fill, comp, area, itemArea).placed
}

/** A guard against runaway counts (placement, checks and overlay are up to quadratic), not a geometric rule. */
export const MAX_FILL_POCKETS = 2000

/** Constant time; the automatic count may then drop corner rows. */
export function fillCapacity(fill: PocketFill, comp: { rect: Rect }, area: PocketArea, itemArea: PocketArea | null): { x: number; y: number } {
  const { capacity } = fillGrid(fill, { id: "", index: 0, rect: comp.rect }, area, itemArea, true)
  return capacity
}

function fillGrid(
  fill: PocketFill,
  comp: { id: string; index: number; rect: Rect },
  area: PocketArea,
  itemArea: PocketArea | null,
  measureOnly = false
): { placed: PlacedPocket[]; capacity: { x: number; y: number } } {
  const none = { placed: [] as PlacedPocket[], capacity: { x: 0, y: 0 } }
  // Spaced on the checked (faceting-proof) footprints, so the built polygons keep the spacing too.
  const fp = pocketFootprint(fill).map((part) => checked(placePart(part, 0, 0, fill.rotation)))
  const box = partsBox(fp)
  const body = partsBox([checked(placePart(bodyPart(fill), 0, 0, fill.rotation))])
  const bw = box.x1 - box.x0
  const bh = box.y1 - box.y0
  if (!(bw > 0 && bh > 0) || !Number.isFinite(bw + bh) || !(fill.spacing >= 0)) return none
  const m = DEFAULT_MIN_WALL
  const lo = (c0: number, h: number, bx0: number, ih: number | null, by0: number) => Math.max(c0 + m - bx0, -h + m - bx0, ih === null ? -Infinity : -ih - by0)
  const hi = (c1: number, h: number, bx1: number, ih: number | null, by1: number) => Math.min(c1 - m - bx1, h - m - bx1, ih === null ? Infinity : ih - by1)
  const rx = [lo(comp.rect.x0, area.hx, box.x0, itemArea?.hx ?? null, body.x0), hi(comp.rect.x1, area.hx, box.x1, itemArea?.hx ?? null, body.x1)]
  const ry = [lo(comp.rect.y0, area.hy, box.y0, itemArea?.hy ?? null, body.y0), hi(comp.rect.y1, area.hy, box.y1, itemArea?.hy ?? null, body.y1)]
  const px = bw + fill.spacing
  const py = bh + fill.spacing
  const fits = (r: number[], pitch: number) => (r[1] - r[0] < -1e-9 ? 0 : Math.floor((r[1] - r[0] + 1e-9) / pitch) + 1)
  const lay = (nx: number, ny: number): PlacedPocket[] => {
    const ox = align(fill.alignX, rx[0], rx[1], (nx - 1) * px)
    const oy = align(fill.alignY, ry[0], ry[1], (ny - 1) * py)
    const out: PlacedPocket[] = []
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        out.push({
          shape: shapeOf(fill),
          x: ox + i * px,
          y: oy + j * py,
          rotation: fill.rotation,
          source: { kind: "fill", compartmentId: comp.id, compartment: comp.index, index: j * nx + i },
        })
      }
    }
    return out
  }
  const capacity = { x: fits(rx, px), y: fits(ry, py) }
  if (measureOnly) return { placed: [], capacity }
  const autoX = !(fill.countX > 0)
  const autoY = !(fill.countY > 0)
  let nx = autoX ? capacity.x : Math.round(fill.countX)
  let ny = autoY ? capacity.y : Math.round(fill.countY)
  if (nx > capacity.x || ny > capacity.y || !(nx * ny <= MAX_FILL_POCKETS)) return { placed: [], capacity }
  // Automatic counts must also clear the rounded corners of the open sections.
  while ((autoX || autoY) && nx > 0 && ny > 0) {
    const placed = lay(nx, ny)
    if (placed.every((p) => inArea(p, area, m) && bodyClear(p, itemArea))) return { placed, capacity }
    if (autoX && (!autoY || nx >= ny)) nx--
    else ny--
  }
  return { placed: nx > 0 && ny > 0 ? lay(nx, ny) : [], capacity }
}

export function placePockets(
  fills: Readonly<Record<string, PocketFill>>,
  items: readonly PocketItem[],
  comps: readonly { id: string; rect: Rect }[],
  area: PocketArea,
  itemArea: (top: number) => PocketArea
): PlacedPocket[] {
  const out: PlacedPocket[] = []
  comps.forEach((c, i) => {
    const f = fills[c.id]
    if (!f) return
    for (const q of fillPockets(f, { id: c.id, index: i + 1, rect: c.rect }, area, f.itemHeight > 0 ? itemArea(f.itemHeight - f.depth) : null)) out.push(q)
  })
  items.forEach((it, index) => out.push({ shape: shapeOf(it), x: it.x, y: it.y, rotation: it.rotation, source: { kind: "item", id: it.id, index } }))
  return out
}

export interface PocketContext {
  surface: number
  area: PocketArea
  minBottom: number
  keepOut: { part: Part; kind: KeepOutKind; compartment?: number }[]
  /** Deepest first: a pocket over one must stop the minimum wall above its top. */
  holes: { part: Part; top: number; kind: HoleKind }[]
  lidBottom: number | null
  itemArea: (rise: number) => PocketArea
}

const fmt = (v: number) => formatMm(v)

/** Which pocket a shape message names: the one being edited, a compartment's fill, or free pocket `number` (1-based). */
export type PocketSubject = { kind: "pocket" } | { kind: "fill"; compartment: string } | { kind: "item"; number: number }
/** A cut under the floor that a pocket must stay above. */
export type HoleKind = "footHole" | "thumbscrew" | "text"
/** What a pocket must keep the minimum wall from; "tab" and "scoop" name their compartment. */
export type KeepOutKind = "divider" | "removable" | "rail" | "railFillet" | "stop" | "cornerFillet" | "tab" | "scoop"

const POCKET: PocketSubject = { kind: "pocket" }

function shapeMessage(check: string, what: PocketSubject, values: Record<string, string> = {}): Message {
  const named: Record<string, string> = what.kind === "fill" ? { compartment: what.compartment } : what.kind === "item" ? { number: String(what.number) } : {}
  return message(`gridfinity.rules.bin.pockets.shape.${check}.${what.kind}` as MessageKey, { ...named, ...values })
}

export function shapeErrors(s: PocketShape, what: PocketSubject = POCKET): Message[] {
  const nums = ["width", "length", "radius", "sides", "depth", "clearance", "chamfer", "fingerWidth", "itemHeight"] as const
  if (!nums.every((k) => Number.isFinite(s[k]))) return [shapeMessage("values", what)]
  if (!POCKET_SHAPES.includes(s.shape) || !FINGER_ACCESSES.includes(s.finger) || !FINGER_SIDES.includes(s.fingerSide)) return [shapeMessage("shape", what)]
  const e: Message[] = []
  if (!(s.width > 0)) e.push(shapeMessage("width", what))
  if ((s.shape === "rect" || s.shape === "rounded" || s.shape === "slot") && !(s.length > 0)) e.push(shapeMessage("length", what))
  if (s.shape === "slot" && s.length < s.width) e.push(shapeMessage("slot", what))
  if (s.shape === "rounded" && !(s.radius >= 0 && s.radius <= Math.min(s.width, s.length) / 2 + 1e-9)) {
    e.push(shapeMessage("corner", what, { max: fmt(Math.min(s.width, s.length) / 2) }))
  }
  if (s.shape === "polygon" && !(Number.isInteger(s.sides) && s.sides >= 3 && s.sides <= 12)) e.push(shapeMessage("polygon", what))
  if (!(s.depth > 0)) e.push(shapeMessage("depth", what))
  if (!(s.clearance >= 0)) e.push(shapeMessage("clearance", what))
  if (!(s.chamfer >= 0)) e.push(shapeMessage("chamfer", what))
  else if (!(s.chamfer < s.depth)) e.push(shapeMessage("chamferDepth", what, { chamfer: fmt(s.chamfer), depth: fmt(s.depth) }))
  if (s.finger !== "none" && !(s.fingerWidth > 0)) e.push(shapeMessage("finger", what))
  if (!(s.itemHeight >= 0)) e.push(shapeMessage("itemHeight", what))
  return e
}

export function fillErrors(f: PocketFill, what: PocketSubject = POCKET): Message[] {
  const e = shapeErrors(f, what)
  if (![f.countX, f.countY, f.spacing, f.rotation].every(Number.isFinite)) return [...e, shapeMessage("values", what)]
  if (!POCKET_ALIGNS.includes(f.alignX) || !POCKET_ALIGNS.includes(f.alignY)) e.push(shapeMessage("align", what))
  if (!(f.countX >= 0 && f.countY >= 0 && Number.isInteger(f.countX) && Number.isInteger(f.countY))) e.push(shapeMessage("counts", what))
  if (!(f.spacing >= DEFAULT_MIN_WALL - 1e-9)) e.push(shapeMessage("spacing", what, { min: fmt(DEFAULT_MIN_WALL) }))
  return e
}

const MAX_MESSAGES = 4

/** Rows from the front, left to right; `maxProbes` coarsens the raster (a repair's search, bounded for the analysis budget). */
export function firstFreeSpot(shape: PocketShape, others: readonly PlacedPocket[], ctx: PocketContext, step = 1, rotation = 0, maxProbes = Infinity): Vec2 | null {
  const span = 4 * Math.max(ctx.area.hx, 0) * Math.max(ctx.area.hy, 0)
  const s = Number.isFinite(maxProbes) ? Math.max(step, Math.sqrt(span / maxProbes)) : step
  function* raster(): Generator<Vec2> {
    for (let y = -ctx.area.hy; y <= ctx.area.hy; y += s) for (let x = -ctx.area.hx; x <= ctx.area.hx; x += s) yield [x, y]
  }
  return firstFittingSpot(shape, others, ctx, raster(), rotation)
}

export function firstFittingSpot(shape: PocketShape, others: readonly PlacedPocket[], ctx: PocketContext, candidates: Iterable<Vec2>, rotation = 0, within?: Rect): Vec2 | null {
  const m = DEFAULT_MIN_WALL
  if (ctx.surface - shape.depth < ctx.minBottom - 1e-9) return null
  const otherParts = others.map((o) => placedFootprint(o).map(checked))
  const boxes = otherParts.map(partsBox)
  const source = { kind: "item" as const, id: "", index: 0 }
  for (const [x, y] of candidates) {
    const cand: PlacedPocket = { shape, x, y, rotation, source }
    const parts = placedFootprint(cand).map(checked)
    if (!parts.every((part) => partInside(part, ctx.area, m))) continue
    const b = partsBox(parts)
    if (within && (b.x0 < within.x0 + m - 1e-9 || b.x1 > within.x1 - m + 1e-9 || b.y0 < within.y0 + m - 1e-9 || b.y1 > within.y1 - m + 1e-9)) continue
    const clash = boxes.some((o, i) => {
      if (b.x0 > o.x1 + m || o.x0 > b.x1 + m || b.y0 > o.y1 + m || o.y0 > b.y1 + m) return false
      return parts.some((pa) => otherParts[i].some((pb) => partGap(pa, pb) < m - 1e-9))
    })
    if (clash || placedErrors([cand], ctx).length) continue
    return [x, y]
  }
  return null
}

/** Exactly placedErrors' keep-out test (same parts, margin and gap). */
export function pocketClash(placed: readonly PlacedPocket[]): (part: Part) => boolean {
  const m = DEFAULT_MIN_WALL
  const parts = placed.map((p) => placedFootprint(p).map(checked))
  const boxes = parts.map(partsBox)
  return (part) => {
    const b = partsBox([part])
    return parts.some(
      (ps, i) => !(boxes[i].x0 > b.x1 + m || b.x0 > boxes[i].x1 + m || boxes[i].y0 > b.y1 + m || b.y0 > boxes[i].y1 + m) && ps.some((q) => partGap(q, part) < m - 1e-9)
    )
  }
}

export interface PocketIssue {
  pocket: PlacedPocket | null
  other?: PlacedPocket
  kind: "area" | "bottom" | "cover" | "keepOut" | "itemPass" | "itemLid" | "pair" | "more"
  message: Message
  /** "bottom" and "cover": the lowest bottom allowed (z). "itemLid": the item's top and the lid's underside. */
  measured?: { key: string; value: number }[]
}

export function placedErrors(placed: readonly PlacedPocket[], ctx: PocketContext): Message[] {
  return placedIssues(placed, ctx).map((x) => x.message)
}

/** Same messages, same order as placedErrors. */
export function placedIssues(placed: readonly PlacedPocket[], ctx: PocketContext): PocketIssue[] {
  const out: PocketIssue[] = []
  const m = DEFAULT_MIN_WALL
  const parts = placed.map((p) => placedFootprint(p).map(checked))
  const boxes = parts.map(partsBox)
  placed.forEach((p, i) => {
    const bottom = ctx.surface - p.shape.depth
    if (!parts[i].every((part) => partInside(part, ctx.area, m))) out.push({ pocket: p, kind: "area", message: placedMessage("area", p, { min: fmt(m) }) })
    if (bottom < ctx.minBottom - 1e-9) {
      out.push({
        pocket: p,
        kind: "bottom",
        message: placedMessage("bottom", p, { bottom: fmt(bottom), min: fmt(ctx.minBottom), floor: fmt(ctx.minBottom + p.shape.depth) }),
        measured: [{ key: "bottom", value: ctx.minBottom }],
      })
    } else {
      // Deepest first: the first hole the pocket covers is the deepest, and clearing it clears the rest.
      for (const h of ctx.holes) {
        if (!(bottom < h.top + m - 1e-9)) break
        if (parts[i].some((part) => partGap(part, h.part) < m - 1e-9)) {
          out.push({ pocket: p, kind: "cover", message: placedMessage(`cover.${h.kind}`, p, { top: fmt(h.top), need: fmt(h.top + m) }), measured: [{ key: "bottom", value: h.top + m }] })
          break
        }
      }
    }
    for (const k of ctx.keepOut) {
      if (parts[i].some((part) => partGap(part, k.part) < m - 1e-9)) {
        out.push({ pocket: p, kind: "keepOut", message: placedMessage(`keepOut.${k.kind}`, p, { min: fmt(m), ...(k.compartment !== undefined ? { owner: String(k.compartment) } : {}) }) })
        break
      }
    }
    if (p.shape.itemHeight > p.shape.depth && !bodyClear(p, ctx.itemArea(p.shape.itemHeight - p.shape.depth))) {
      out.push({
        pocket: p,
        kind: "itemPass",
        message: placedMessage("itemPass", p, { rise: fmt(p.shape.itemHeight - p.shape.depth) }),
      })
    }
    if (ctx.lidBottom !== null && p.shape.itemHeight > 0 && bottom + p.shape.itemHeight > ctx.lidBottom + 1e-9) {
      out.push({
        pocket: p,
        kind: "itemLid",
        message: placedMessage("itemLid", p, { top: fmt(bottom + p.shape.itemHeight), lid: fmt(ctx.lidBottom) }),
        measured: [
          { key: "itemTop", value: bottom + p.shape.itemHeight },
          { key: "lid", value: ctx.lidBottom },
        ],
      })
    }
    for (let j = i + 1; j < placed.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.x0 > b.x1 + m || b.x0 > a.x1 + m || a.y0 > b.y1 + m || b.y0 > a.y1 + m) continue
      let gap = Infinity
      for (const pa of parts[i]) for (const pb of parts[j]) gap = Math.min(gap, partGap(pa, pb))
      if (gap < m - 1e-9) {
        const other = placedName(placed[j], "2")
        out.push({ pocket: p, other: placed[j], kind: "pair", message: placedMessage(`pair.${other.variant}`, p, { ...other.values, gap: fmt(gap), min: fmt(m) }) })
      }
    }
  })
  if (out.length > MAX_MESSAGES) return [...out.slice(0, MAX_MESSAGES), { pocket: null, kind: "more", message: message("gridfinity.rules.bin.pockets.more", { count: String(out.length - MAX_MESSAGES) }) }]
  return out
}

function hull2d(points: readonly Vec2[]): Vec2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (p.length < 3) return p
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: Vec2[] = []
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-12) lower.pop()
    lower.push(q)
  }
  const upper: Vec2[] = []
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-12) upper.pop()
    upper.push(q)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

export function partOutline(part: Part, extra: number, seg: number): Vec2[] {
  const r = part.r + extra
  if (r <= 1e-12) return hull2d(part.core)
  // Vertices half a step off the axes: the edges facing ±X and ±Y touch the true circle, so straight sides stay exact.
  const R = r / Math.cos(Math.PI / seg)
  const pts: Vec2[] = []
  for (const [x, y] of part.core) for (let k = 0; k < seg; k++) pts.push([x + R * Math.cos((2 * Math.PI * (k + 0.5)) / seg), y + R * Math.sin((2 * Math.PI * (k + 0.5)) / seg)])
  return hull2d(pts)
}

const at = (pts: readonly Vec2[], z: number): Vec3[] => pts.map(([x, y]) => [x, y, z])

/** Numeric overlap so the cutters merge with the open space; not a printing tolerance. */
export const POCKET_OVERLAP = 0.01

function pocketTemplate(wasm: ManifoldToplevel, sh: PocketShape, surface: number, res: Resolution, s: Scope): Manifold {
  const { Manifold } = wasm
  const seg = pocketSegments(res)
  const bottom = surface - sh.depth
  const top = surface + POCKET_OVERLAP
  const ch = sh.chamfer
  const pieces: Manifold[] = []
  const mouthed = [bodyPart(sh), ...(sh.finger === "notch" ? [notchPart(sh)] : [])]
  for (const part of mouthed) {
    const base = partOutline(part, 0, seg)
    if (ch > 0) {
      const wide = partOutline(part, ch, seg)
      pieces.push(s.own(Manifold.hull([...at(base, bottom), ...at(base, surface - ch)])))
      pieces.push(s.own(Manifold.hull([...at(base, surface - ch), ...at(wide, surface), ...at(wide, top)])))
    } else pieces.push(s.own(Manifold.hull([...at(base, bottom), ...at(base, top)])))
  }
  if (sh.finger === "scoop") {
    const { u, v, e } = fingerFrame(sh)
    const R = sh.depth
    const w = sh.fingerWidth / 2
    const n = Math.max(2, arcSteps(180, R, res))
    const pts: Vec3[] = []
    for (const b of [-w, w]) {
      for (let k = 0; k <= n; k++) {
        const a = Math.PI + (Math.PI * k) / n // the lower half: from −u through down to +u
        const along = e + R * Math.cos(a)
        pts.push([u[0] * along + v[0] * b, u[1] * along + v[1] * b, surface + R * Math.sin(a)])
      }
      for (const along of [e - R, e + R]) pts.push([u[0] * along + v[0] * b, u[1] * along + v[1] * b, top])
    }
    pieces.push(s.own(Manifold.hull(pts)))
  }
  return pieces.length > 1 ? s.own(Manifold.union(pieces)) : pieces[0]
}

const templateKey = (p: PlacedPocket) => JSON.stringify([shapeOf(p.shape), p.rotation])

export function pocketCutters(wasm: ManifoldToplevel, placed: readonly PlacedPocket[], surface: number, res: Resolution): Manifold | null {
  if (!placed.length) return null
  return scoped((s) => {
    const templates = new Map<string, Manifold>()
    const instances = placed.map((p) => {
      const key = templateKey(p)
      let t = templates.get(key)
      if (!t) {
        t = s.own(pocketTemplate(wasm, p.shape, surface, res, s).rotate([0, 0, p.rotation]))
        templates.set(key, t)
      }
      return s.own(t.translate([p.x, p.y, 0]))
    })
    return s.keep(instances.length > 1 ? s.own(wasm.Manifold.union(instances)) : instances[0])
  })
}

/** Taken out of the floor fillet (the only material pockets may run under), so a pocket through it stays open. */
export function pocketColumns(wasm: ManifoldToplevel, placed: readonly PlacedPocket[], surface: number, z1: number, res: Resolution): Manifold | null {
  if (!placed.length) return null
  const seg = pocketSegments(res)
  return scoped((s) => {
    const cols = placed.flatMap((p) =>
      placedFootprint(p).map((part) => {
        const o = partOutline(part, 0, seg)
        return s.own(wasm.Manifold.hull([...at(o, surface - POCKET_OVERLAP), ...at(o, z1)]))
      })
    )
    return s.keep(s.own(wasm.Manifold.union(cols)))
  })
}

/** Arcs inscribed: the item is never larger than nominal. */
export function pocketItemSolid(wasm: ManifoldToplevel, p: PlacedPocket, surface: number, res: Resolution, extra = 0): Manifold {
  const sh = p.shape
  const body = bodyPart({ ...sh, clearance: 0 })
  const seg = pocketSegments(res)
  let outline: Vec2[]
  if (body.r > 1e-12) {
    const r = body.r + extra
    const pts: Vec2[] = []
    for (const [x, y] of body.core) for (let k = 0; k < seg; k++) pts.push([x + r * Math.cos((2 * Math.PI * k) / seg), y + r * Math.sin((2 * Math.PI * k) / seg)])
    outline = hull2d(pts)
  } else outline = extra > 0 ? growPolygon(hull2d(body.core), extra) : hull2d(body.core)
  const bottom = surface - sh.depth
  const h = sh.itemHeight > 0 ? sh.itemHeight : sh.depth
  return scoped((s) => {
    const solid = s.own(wasm.Manifold.hull([...at(outline, bottom), ...at(outline, bottom + h)]))
    const turned = s.own(solid.rotate([0, 0, p.rotation]))
    return s.keep(turned.translate([p.x, p.y, 0]))
  })
}

function growPolygon(poly: readonly Vec2[], d: number): Vec2[] {
  const n = poly.length
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const nx = (b[1] - a[1]) / len
    const ny = -(b[0] - a[0]) / len
    return { a: [a[0] + nx * d, a[1] + ny * d] as Vec2, dir: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as Vec2 }
  })
  return lines.map((l, i) => {
    const k = lines[(i + n - 1) % n]
    const den = k.dir[0] * l.dir[1] - k.dir[1] * l.dir[0]
    const t = ((l.a[0] - k.a[0]) * l.dir[1] - (l.a[1] - k.a[1]) * l.dir[0]) / den
    return [k.a[0] + k.dir[0] * t, k.a[1] + k.dir[1] * t] as Vec2
  })
}

export interface TrayCorner {
  radius: number
  segments: number
  notch?: Manifold
  vertical?: { behind: number; notch?: Manifold }
}

/** A scoop nearly on the tray's profile (trayScoopNear), built with its tray air instead of as a separate prism. */
export interface TrayScoop {
  side: WallSide
  profile: readonly Vec2[]
  wallExt: number
  ext0: number
  ext1: number
}

/** Numeric, not a printing tolerance; relative to the larger radius. */
const TRAY_SCOOP_NEAR = 0.01

/** Built apart and unioned, two such ramps leave Float32 needles and slivers, so they are built as one cavity profile. */
export function trayScoopNear(style: "rounded" | "chamfered", scoop: number, tray: number): boolean {
  const eps = TRAY_SCOOP_NEAR * Math.max(scoop, tray)
  if (Math.abs(scoop - tray) <= eps) return true
  return style === "chamfered" && Math.abs((2 * tray - scoop) / Math.SQRT2 - tray) <= eps
}

// A chamfer less than TRAY_SCOOP_MERGE short of the tray's radius takes the tray's (it moves out ≤ 7.1e-5 mm): its ends
// would otherwise lean off the chamfer's plane by less than Float32 carries, and the export folds the plane's triangles.
export function trayScoopRadius(style: "rounded" | "chamfered", scoop: number, tray: number): number {
  return style === "chamfered" && scoop < tray && tray - scoop <= TRAY_SCOOP_MERGE ? tray : scoop
}

export interface TrayCompartment {
  rect: Rect
  /** Bottom-left, bottom-right, top-right, top-left, matching the built walls. */
  corners: readonly TrayCorner[]
  scoop?: TrayScoop
}

// Numeric, not a printing tolerance (25 Float32 steps at 40 mm): closer chord heights and crossings merge, so the mesh
// never holds two cavity vertices a step apart (a needle that opens the export).
const TRAY_SCOOP_MERGE = 1e-4

// Numeric, not printing tolerances. The scoop plane cuts the air only up to where the tray stands TRAY_SCOOP_HANDOVER in
// from the walls; above it a scoop with ≥ TRAY_SCOOP_RAMP of cut stands as its own prism, so the two overlap by real
// material and cross at an angle: no face, edge or vertex of one lies on the other.
const TRAY_SCOOP_HANDOVER = 0.01
const TRAY_SCOOP_HANDOVER_MIN = 5e-4
const TRAY_SCOOP_RAMP = 1e-3
const TRAY_SCOOP_NOTCH = 5e-4
const TRAY_SCOOP_TILT = 1
const TRAY_SCOOP_FOOT = 0.01
const TRAY_SCOOP_THIN = 0.005

/** Numeric: Manifold.hull drops near-coplanar points of thinner bands, which would shrink the air. */
const TRAY_SCOOP_SPLIT = 0.02

function clipTrayRing(poly: readonly Vec3[], nx: number, ny: number, offset: number): Vec3[] {
  return poly.flatMap((b, i): Vec3[] => {
    const a = poly[(i + poly.length - 1) % poly.length]
    const da = nx * a[0] + ny * a[1] - offset
    const db = nx * b[0] + ny * b[1] - offset
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db)
      const cross: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2]]
      return db < 0 ? [cross, b] : [cross]
    }
    return db <= 0 ? [b] : []
  })
}

/** Points within TRAY_SCOOP_MERGE of the plane snap onto it (outside) or stay (inside), so no crossing is made next to either. */
function cutTrayRing(poly: readonly Vec3[], nx: number, ny: number, offset: number): Vec3[] {
  const eps = TRAY_SCOOP_MERGE
  const along = nx === 0 ? 1 : 0
  const onPlane = (p: Vec3): Vec3 => {
    const q: Vec3 = [p[0], p[1], p[2]]
    q[along] = offset * (nx + ny)
    return q
  }
  const side = poly.map((p) => nx * p[0] + ny * p[1] - offset)
  return poly.flatMap((b, i): Vec3[] => {
    const ia = (i + poly.length - 1) % poly.length
    const a = poly[ia]
    const da = side[ia]
    const db = side[i]
    const out: Vec3[] = []
    if ((da < -eps && db > eps) || (da > eps && db < -eps)) {
      const t = da / (da - db)
      out.push(onPlane([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2]]))
    }
    if (db <= 0) out.push(b)
    else if (db <= eps) out.push(onPlane(b))
    return out
  })
}

interface TraySlice {
  inset: number
  z: number
  /** The scoop's inset from its mounting face at z (0 without a scoop or above it). */
  cut: number
}

function interpolate(knots: readonly { z: number; v: number }[], z: number): number {
  if (z <= knots[0].z) return knots[0].v
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1]
    const b = knots[i]
    if (z <= b.z) return z === b.z ? b.v : a.v + ((b.v - a.v) * (z - a.z)) / (b.z - a.z)
  }
  return knots[knots.length - 1].v
}

const scoopCuts = (profile: readonly Vec2[]) => profile.map(([v, z]) => ({ z, v })).reverse()

/** Null when the scoop ends at or below the tray's top, where the air carries all of it. */
interface Handover {
  z: number
  inset: number
  cut: number
  ramp: boolean
  zero: number | null
}

function handover(tray: readonly { inset: number; z: number }[], profile: readonly Vec2[], top: number, held: boolean): Handover | null {
  const cuts = scoopCuts(profile)
  const atTop = interpolate(cuts, top)
  if (!(atTop > 0)) return null
  const want = Math.min(TRAY_SCOOP_HANDOVER, Math.max(TRAY_SCOOP_HANDOVER_MIN, atTop / 2))
  let z = tray[0].z
  let inset = tray[0].inset
  for (let i = 1; i < tray.length && tray[i].z <= top; i++) {
    const a = tray[i - 1]
    const b = tray[i]
    if (b.inset > want) continue
    z = a.inset <= want ? a.z : a.z + ((b.z - a.z) * (a.inset - want)) / (a.inset - b.inset)
    inset = a.inset <= want ? a.inset : want
    break
  }
  const near = tray.find((s) => Math.abs(s.z - z) <= TRAY_SCOOP_MERGE)
  if (near) ({ z, inset } = near)
  const cut = interpolate(cuts, z)
  const ramp = atTop >= TRAY_SCOOP_RAMP
  return { z, inset, cut, ramp, zero: ramp && !held ? tiltZero(cuts, z, cut) : null }
}

function tiltZero(cuts: readonly { z: number; v: number }[], z0: number, v0: number): number {
  const f = (z: number, v: number) => v - TRAY_SCOOP_TILT * (z - z0)
  let a = { z: z0, f: v0 }
  for (const k of cuts) {
    if (k.z <= z0) continue
    const b = { z: k.z, f: f(k.z, k.v) }
    if (b.f <= 0) return a.z + ((b.z - a.z) * a.f) / (a.f - b.f)
    a = b
  }
  return a.z + a.f / TRAY_SCOOP_TILT
}

function scoopFrame(side: WallSide, w: number, d: number): { nx: number; ny: number; half: number; along: number } {
  if (side === "front") return { nx: 0, ny: -1, half: d / 2, along: w / 2 }
  if (side === "back") return { nx: 0, ny: 1, half: d / 2, along: w / 2 }
  if (side === "left") return { nx: -1, ny: 0, half: w / 2, along: d / 2 }
  return { nx: 1, ny: 0, half: w / 2, along: d / 2 }
}

const cutEnd = (h: Handover | null, top: number) => (!h ? top : !h.ramp ? h.z : (h.zero ?? top))

/** Above the hand-over the cut tilts toward the wall (TRAY_SCOOP_TILT per mm), so the air stays inside the prism and meets its face at an angle. */
function trayCut(cuts: readonly { z: number; v: number }[], h: Handover | null, top: number, z: number): number {
  if (!h || z < h.z) return interpolate(cuts, z)
  if (z === h.z) return h.cut
  if (!h.ramp) return 0
  if (h.zero === null) {
    const at = Math.min(z, top)
    return Math.max(0, interpolate(cuts, at) - TRAY_SCOOP_TILT * (at - h.z))
  }
  if (z >= h.zero) return 0
  return Math.max(0, interpolate(cuts, z) - TRAY_SCOOP_TILT * (z - h.z))
}

/** Closer rings make a band of two nearly equal rings, whose hull drops points: merged into the neighbour. */
const apart = (a: TraySlice, b: TraySlice) => {
  const dz = Math.abs(a.z - b.z)
  return dz > TRAY_SCOOP_MERGE && (dz > TRAY_SCOOP_THIN || Math.abs(a.inset - b.inset) > TRAY_SCOOP_THIN || Math.abs(a.cut - b.cut) > TRAY_SCOOP_THIN)
}

function scoopSlices(tray: readonly { inset: number; z: number }[], profile: readonly Vec2[], top: number, h: Handover | null): TraySlice[] {
  const insets = tray.map(({ inset, z }) => ({ z, v: inset }))
  const cuts = scoopCuts(profile)
  const end = cutEnd(h, top)
  const cutAt = (z: number) => trayCut(cuts, h, top, z)
  const slice = (z: number): TraySlice => ({ inset: interpolate(insets, z), z, cut: cutAt(z) })
  const trays: TraySlice[] = tray.map(({ inset, z }) => ({ inset, z, cut: cutAt(z) }))
  if (h && trays.every((s) => s.z !== h.z)) trays.push({ inset: h.inset, z: h.z, cut: h.cut })
  const zero = h?.ramp ? h.zero : null
  if (zero !== null && trays.every((s) => Math.abs(s.z - zero) > TRAY_SCOOP_MERGE)) trays.push({ inset: interpolate(insets, zero), z: zero, cut: 0 })
  const chords = profile.flatMap(([, z]) => {
    if (!(z > tray[0].z && z < end)) return []
    const c = slice(z)
    return trays.every((s) => apart(s, c)) ? [c] : []
  })
  const all = [...trays, ...chords].sort((a, b) => a.z - b.z)
  const crossings: TraySlice[] = []
  for (let i = 1; i < all.length && all[i].z <= end; i++) {
    const a = all[i - 1]
    const b = all[i]
    const fa = a.cut - a.inset
    const fb = b.cut - b.inset
    if (!((fa < 0 && fb > 0) || (fa > 0 && fb < 0))) continue
    const c = slice(a.z + ((b.z - a.z) * fa) / (fa - fb))
    if (apart(a, c) && apart(c, b)) crossings.push(c)
  }
  // A chord where the scoop doesn't stand further in than the tray cuts nothing: dropped, so it makes no thin uncut band.
  const inward = chords.filter(({ inset, cut }) => cut > inset)
  return [...trays, ...inward, ...crossings].sort((a, b) => a.z - b.z)
}

/** Includes a sample where the inset reaches each corner's radius: the offset's corner turns into a miter there. */
function traySamples(corners: readonly TrayCorner[], floor: number, r: number, res: Resolution, airTop: number): { inset: number; z: number }[] {
  const n = arcSteps(90, r, res)
  const samples = Array.from({ length: n }, (_, i) => {
    const phi = (Math.PI / 2) * (i / n)
    return { inset: r * (1 - Math.sin(phi)), z: floor + r * (1 - Math.cos(phi)) }
  })
  const top = floor + r
  samples.push({ inset: 0, z: top }, { inset: 0, z: airTop })
  for (const { radius } of corners) {
    if (radius <= 0 || radius >= r) continue
    const z = top - Math.sqrt(radius * (2 * r - radius))
    // Skip transitions that would make a band thinner than the kernel can resolve.
    if (samples.every((s) => Math.abs(s.z - z) > 1e-6)) samples.push({ inset: radius, z })
  }
  return samples.sort((a, b) => a.z - b.z)
}

// One solid per compartment, so the floor's top ring never meets a wall or junction built by another construction. Each
// band is an intersection of half-spaces, which its hull equals only when no ring vertex crosses the scoop plane inside
// it: those heights are samples too.
function trayAir(
  wasm: ManifoldToplevel,
  w: number,
  d: number,
  corners: readonly TrayCorner[],
  samples: readonly { inset: number; z: number }[],
  floor: number,
  r: number,
  scoop: TrayScoop | undefined,
  h: Handover | null,
  hullUnclipped = false,
  releaseScoop = false
): Manifold {
  const directions = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  const width = (inset: number) => w - 2 * inset
  const depth = (inset: number) => d - 2 * inset
  const profiles = corners.map(({ radius, segments }, i) => {
    const [sx, sy] = directions[i]
    const start = (Math.PI / 2) * (i + 2)
    return { radius, segments, sx, sy, start, cx: sx * (w / 2 - radius), cy: sy * (d / 2 - radius) }
  })
  /** With `full`, a collapsed corner keeps one vertex per arc point, so rings pair up. */
  const ring = ({ inset, z }: { inset: number; z: number }, full = false): Vec3[] => profiles.flatMap(({ radius, segments, sx, sy, start, cx, cy }) => {
    const c = radius - inset
    if (c <= 0) {
      const corner: Vec3 = [sx * width(inset) / 2, sy * depth(inset) / 2, z]
      return full ? Array.from({ length: segments + 1 }, () => corner) : [corner]
    }
    return Array.from({ length: segments + 1 }, (_, j): Vec3 => {
      const a = start + (Math.PI / 2) * j / segments
      return [cx + c * Math.cos(a), cy + c * Math.sin(a), z]
    })
  })
  const top = floor + r

  // An inset can bring an opposite wall past a large corner's tangent point in a narrow compartment: clip those rings.
  const fits = ({ inset }: { inset: number }) => {
    const c = corners.map(({ radius }) => Math.max(0, radius - inset))
    return c[0] + c[1] <= width(inset) && c[2] + c[3] <= width(inset) &&
      c[1] + c[2] <= depth(inset) && c[3] + c[0] <= depth(inset)
  }
  // The sampled expansion is concave in height, so a single hull keeps every band of this convex air.
  if (hullUnclipped && !scoop && samples.every(fits)) {
    return wasm.Manifold.hull(samples.flatMap((sample) => ring(sample)))
  }
  const rect = ({ inset, z }: TraySlice): Vec3[] =>
    directions.map(([sx, sy]) => [sx * width(inset) / 2, sy * depth(inset) / 2, z])
  const trayRing = (slice: TraySlice, full = false) => {
    if (fits(slice)) return ring(slice, full)
    let points = rect(slice)
    for (const { radius, segments, start, cx, cy } of profiles) {
      if (radius <= slice.inset) continue
      const step = (Math.PI / 2) / segments
      const chord = Math.cos(step / 2)
      for (let j = 0; j < segments; j++) {
        const a = start + (j + 0.5) * step
        const nx = Math.cos(a)
        const ny = Math.sin(a)
        points = clipTrayRing(points, nx, ny, nx * cx + ny * cy + (radius - slice.inset) * chord)
      }
    }
    return points
  }

  let slices: TraySlice[] = samples.map((s) => ({ ...s, cut: 0 }))
  const frame = scoop && scoopFrame(scoop.side, w, d)
  if (scoop && frame) {
    const { nx, ny, half } = frame
    const end = cutEnd(h, top)
    const base = scoopSlices(samples, scoop.profile, top, h)
    // Split bands where a ring vertex crosses the scoop plane: both move linearly in z within a band.
    const split: TraySlice[] = []
    for (let i = 1; i < base.length && base[i].z <= end; i++) {
      const a = base[i - 1]
      const b = base[i]
      if (!(Math.max(a.cut - a.inset, b.cut - b.inset) > TRAY_SCOOP_MERGE)) continue
      const pa = trayRing(a, true)
      const pb = trayRing(b, true)
      if (pa.length !== pb.length) continue
      const heights: number[] = []
      pa.forEach((p, k) => {
        const sa = nx * p[0] + ny * p[1] - (half - a.cut)
        const sb = nx * pb[k][0] + ny * pb[k][1] - (half - b.cut)
        if (!((sa < 0 && sb > 0) || (sa > 0 && sb < 0))) return
        const z = a.z + ((b.z - a.z) * sa) / (sa - sb)
        const far = z - a.z > TRAY_SCOOP_SPLIT && b.z - z > TRAY_SCOOP_SPLIT && heights.every((y) => Math.abs(y - z) > TRAY_SCOOP_SPLIT)
        if (far) heights.push(z)
      })
      for (const z of heights) {
        const t = (z - a.z) / (b.z - a.z)
        split.push({ inset: a.inset + (b.inset - a.inset) * t, z, cut: a.cut + (b.cut - a.cut) * t })
      }
    }
    if (releaseScoop && h?.ramp && h.zero === null) {
      const cuts = scoopCuts(scoop.profile)
      const zero = tiltZero(cuts, h.z, h.cut)
      const free = { ...h, zero }
      const airTop = samples[samples.length - 1].z
      for (const slice of base) {
        if (slice.z > top) slice.cut = trayCut(cuts, free, top, slice.z)
      }
      if (zero > top && zero < airTop) split.push({ inset: 0, z: zero, cut: 0 })
    }
    slices = [...base, ...split].sort((a, b) => a.z - b.z)
  }
  const clippedRing = (slice: TraySlice) => {
    const points = trayRing(slice)
    if (!frame || !(slice.cut > slice.inset)) return points
    return cutTrayRing(points, frame.nx, frame.ny, frame.half - slice.cut)
  }
  const outlines = slices.map((slice) => clippedRing(slice))
  const first = outlines.findIndex((points) => points.length > 0)
  if (first > 0) {
    // Find where air first appears rather than starting at the next sample.
    const lower = slices[first - 1]
    const upper = slices[first]
    let lo = 0
    let hi = 1
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2
      const section = clippedRing({
        inset: lower.inset + (upper.inset - lower.inset) * mid,
        z: lower.z + (upper.z - lower.z) * mid,
        cut: lower.cut + (upper.cut - lower.cut) * mid,
      })
      if (section.length) {
        hi = mid
        outlines[first - 1] = section
      } else lo = mid
    }
    return loftOutlines(wasm, outlines.slice(outlines[first - 1].length ? first - 1 : first))
  }
  return loftOutlines(wasm, outlines)
}

// The prism's face stands inside the tray's material below the hand-over, and the air's tilted cut inside the prism
// above it: no face of one rests on the other. Without a prism a grazing band would leave crossings within a Float32
// step of the wall, so a lamella (≤ TRAY_SCOOP_HANDOVER_MIN thick) holds that seam inside it instead.
function scoopRamp(wasm: ManifoldToplevel, w: number, d: number, scoop: TrayScoop, h: Handover | null, z0: number, overlap: number, top: number): Manifold | null {
  if (!h) return null
  const v0 = h.cut - Math.min(TRAY_SCOOP_NOTCH, h.cut / 4)
  let chords: Vec2[]
  if (h.ramp) {
    const cuts = scoopCuts(scoop.profile)
    let start = h.z
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]
      const b = cuts[i]
      if (b.z <= h.z || b.v > v0) continue
      const from = Math.max(a.z, h.z)
      const va = interpolate(cuts, from)
      start = va <= v0 ? from : from + ((b.z - from) * (va - v0)) / (va - b.v)
      break
    }
    chords = [[v0, z0], [v0, start], ...cuts.filter(({ z }) => z > start + TRAY_SCOOP_MERGE).map(({ v, z }): Vec2 => [v, z])]
  } else {
    if (!(h.cut < top - h.z)) return null
    const v = Math.min(v0, TRAY_SCOOP_HANDOVER_MIN)
    chords = [[v, z0], [v, top + TRAY_SCOOP_HANDOVER]]
  }
  const { nx, ny, half, along } = scoopFrame(scoop.side, w, d)
  const sign = nx + ny
  // Short of a divider's centre plane, where the neighbour's box ends.
  const outer = (half + Math.min(scoop.wallExt, overlap / 2)) * sign
  const ends = [-(along + scoop.ext0), along + scoop.ext1]
  const rings = chords.map(([v, z]): Vec3[] => {
    const inner = (half - v) * sign
    const quad: Vec2[] = [[ends[0], outer], [ends[1], outer], [ends[1], inner], [ends[0], inner]]
    return quad.map(([u, c]): Vec3 => (nx === 0 ? [u, c, z] : [c, u, z]))
  })
  return loftOutlines(wasm, rings)
}

/** Only where the ends reach past the tray's box (over a lowered or removable side divider). */
function scoopEnds(wasm: ManifoldToplevel, w: number, d: number, scoop: TrayScoop, zTop: number, z0: number, overlap: number): Manifold | null {
  const { Manifold } = wasm
  const { nx, ny, half, along } = scoopFrame(scoop.side, w, d)
  const sign = nx + ny
  const outer = (half + Math.min(scoop.wallExt, overlap / 2)) * sign
  const cuts = scoopCuts(scoop.profile)
  const top = Math.min(zTop, cuts[cuts.length - 1].z)
  // The first chord runs on below the floor to TRAY_SCOOP_FOOT, so no edge lies on the floor's plane (where the floor and
  // a plate slot's keep-out end).
  const [first, second] = cuts
  const foot = Math.min(TRAY_SCOOP_FOOT, (first.z - z0) / 2)
  const below = first.v + ((first.v - second.v) * foot) / (second.z - first.z)
  const chords: Vec2[] = [
    [below, z0],
    [below, first.z - foot],
    ...cuts.slice(1).filter(({ z }) => z < top - TRAY_SCOOP_MERGE).map(({ v, z }): Vec2 => [v, z]),
    [interpolate(cuts, top), top],
  ]
  const spans = [
    [-(along + scoop.ext0), -(along + overlap / 2)],
    [along + overlap / 2, along + scoop.ext1],
  ].filter(([u0, u1]) => u1 - u0 > TRAY_SCOOP_MERGE)
  if (!spans.length) return null
  return scoped((s) => {
    const pieces = spans.map(([u0, u1]) =>
      s.own(
        loftOutlines(
          wasm,
          chords.map(([v, z]): Vec3[] => {
            const inner = (half - v) * sign
            const quad: Vec2[] = [[u0, outer], [u1, outer], [u1, inner], [u0, inner]]
            return quad.map(([u, c]): Vec3 => (nx === 0 ? [u, c, z] : [c, u, z]))
          })
        )
      )
    )
    return s.keep(pieces.length === 1 ? pieces[0] : s.own(Manifold.union(pieces)))
  })
}

/** One air solid per compartment; one template per compartment size, corner profile and scoop. The caller owns both. */
export function trayCavity(
  wasm: ManifoldToplevel,
  compartments: readonly TrayCompartment[],
  floor: number,
  r: number,
  airTop: number,
  z0: number,
  overlap: number,
  res: Resolution
): { air: Manifold; ramps: Manifold | null } | null {
  if (!(r > 0) || !compartments.length) return null
  const { Manifold } = wasm
  return scoped((s) => {
    const templates = new Map<string, { air: Manifold; ramp: Manifold | null; h: Handover | null; samples: { inset: number; z: number }[] }>()
    const ramps: Manifold[] = []
    const airs = compartments.flatMap(({ rect, corners, scoop }) => {
      const w = rect.x1 - rect.x0
      const d = rect.y1 - rect.y0
      const shape = `${w}x${d}:${corners.map(({ radius, segments }) => `${radius}/${segments}`).join(",")}`
      const key = scoop ? `${shape}:${scoop.side}:${scoop.wallExt}/${scoop.ext0}/${scoop.ext1}:${scoop.profile.flat().join(",")}` : shape
      let t = templates.get(key)
      if (!t) {
        const samples = traySamples(corners, floor, r, res, airTop)
        const h = scoop ? handover(samples, scoop.profile, floor + r, false) : null
        const air = s.own(trayAir(wasm, w, d, corners, samples, floor, r, scoop, h))
        // Owned as soon as built: a throw while building the next releases it.
        const owned = (m: Manifold | null) => (m ? s.own(m) : null)
        const prism = scoop ? owned(scoopRamp(wasm, w, d, scoop, h, z0, overlap, floor + r)) : null
        const ends = scoop ? owned(scoopEnds(wasm, w, d, scoop, h ? h.z : Infinity, z0, overlap)) : null
        const parts = [prism, ends].filter((m): m is Manifold => !!m)
        const ramp = parts.length > 1 ? s.own(Manifold.union(parts)) : (parts[0] ?? null)
        t = { air, ramp, h, samples }
        templates.set(key, t)
      }
      const centre: Vec3 = [(rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, 0]
      if (t.ramp) ramps.push(s.own(t.ramp.translate(centre)))
      const out = [s.own(t.air.translate(centre))]
      const notches = new Set(corners.flatMap(({ notch }) => (notch ? [notch] : [])))
      for (const notch of notches) {
        // Nothing of the rounded junction stands above the notch's bottom.
        const sharp = corners.map((c) => (c.notch === notch ? { radius: 0, segments: 0 } : c))
        const air = s.own(trayAir(wasm, w, d, sharp, t.samples, floor, r, scoop, t.h))
        out.push(s.own(s.own(air.translate(centre)).intersect(notch)))
      }
      return out
    })
    const air = airs.length > 1 ? s.own(Manifold.union(airs)) : airs[0]
    const ramp = ramps.length > 1 ? s.own(Manifold.union(ramps)) : ramps[0]
    return { air: s.keep(air), ramps: ramp ? s.keep(ramp) : null }
  })
}

/** For bins with removable plates (cavityPieces). One template per compartment size, corner profile and scoop; the caller owns both. */
export function floorFillets(
  wasm: ManifoldToplevel,
  compartments: readonly TrayCompartment[],
  floor: number,
  r: number,
  z0: number,
  overlap: number,
  res: Resolution,
  verticalTop = floor + r
): { fillets: Manifold; ramps: Manifold | null } | null {
  if (!(r > 0) || !compartments.length) return null
  const { Manifold } = wasm
  const top = floor + r
  return scoped((s) => {
    const templates = new Map<string, { stock: Manifold; air: Manifold | null; ramp: Manifold | null; h: Handover | null }>()
    const ramps: Manifold[] = []
    const pieces = compartments.map(({ rect, corners, scoop }) => {
      const extend = verticalTop > top && corners.some(({ vertical }) => vertical)
      const airTop = (extend ? verticalTop : top) + 1
      const w = rect.x1 - rect.x0
      const d = rect.y1 - rect.y0
      const shape = `${w}x${d}:${extend}:${corners.map(({ radius, segments }) => `${radius}/${segments}`).join(",")}`
      const key = scoop ? `${shape}:${scoop.side}:${scoop.wallExt}/${scoop.ext0}/${scoop.ext1}:${scoop.profile.flat().join(",")}` : shape
      let t = templates.get(key)
      if (!t) {
        const box = s.own(s.own(Manifold.cube([w + 2 * overlap, d + 2 * overlap, top - z0], true)).translate([0, 0, (z0 + top) / 2]))
        const samples = traySamples(corners, floor, r, res, airTop)
        const h = scoop ? handover(samples, scoop.profile, top, true) : null
        const air = s.own(trayAir(wasm, w, d, corners, samples, floor, r, scoop, h, true, extend))
        // Owned as soon as built: a throw while building the next releases it.
        const owned = (m: Manifold | null) => (m ? s.own(m) : null)
        const prism = scoop ? owned(scoopRamp(wasm, w, d, scoop, h, z0, overlap, floor + r)) : null
        const ends = scoop ? owned(scoopEnds(wasm, w, d, scoop, h ? h.z : Infinity, z0, overlap)) : null
        const parts = [prism, ends].filter((m): m is Manifold => !!m)
        const ramp = parts.length > 1 ? s.own(Manifold.union(parts)) : (parts[0] ?? null)
        t = { stock: extend ? box : s.own(box.subtract(air)), air: extend ? air : null, ramp, h }
        templates.set(key, t)
      }
      const centre: Vec3 = [(rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, 0]
      if (t.ramp) ramps.push(s.own(t.ramp.translate(centre)))
      const h = t.h
      let piece = s.own(t.stock.translate(centre))
      if (t.air) {
        const directions = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
        const extensions = corners.flatMap(({ radius, vertical }, i) => {
          if (!vertical) return []
          const [sx, sy] = directions[i]
          const span = radius + vertical.behind
          const x = sx > 0 ? rect.x0 - vertical.behind : rect.x1 - radius
          const y = sy > 0 ? rect.y0 - vertical.behind : rect.y1 - radius
          const box = s.own(s.own(Manifold.cube([span, span, verticalTop - z0])).translate([x, y, z0]))
          return [vertical.notch ? s.own(box.subtract(vertical.notch)) : box]
        })
        const stock = s.own(Manifold.union([piece, ...extensions]))
        piece = s.own(stock.subtract(s.own(t.air.translate(centre))))
      }
      const notches = new Set(corners.flatMap(({ notch }) => (notch ? [notch] : [])))
      for (const notch of notches) {
        const sharp = corners.map((c) => (c.notch === notch ? { radius: 0, segments: 0 } : c))
        const air = s.own(trayAir(wasm, w, d, sharp, traySamples(sharp, floor, r, res, airTop), floor, r, scoop, h, true, extend))
        const placed = s.own(air.translate(centre))
        piece = s.own(piece.subtract(s.own(placed.intersect(notch))))
      }
      return piece
    })
    const fillets = pieces.length > 1 ? s.own(Manifold.union(pieces)) : pieces[0]
    const ramp = ramps.length > 1 ? s.own(Manifold.union(ramps)) : ramps[0]
    return { fillets: s.keep(fillets), ramps: ramp ? s.keep(ramp) : null }
  })
}
