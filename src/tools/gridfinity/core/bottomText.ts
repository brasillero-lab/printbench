import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import { segmentDistance } from "@/shared/geometry/planar"
import { scoped } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import { message, type Message } from "@/shared/message"
import { FONT_IDS, FONT_LABELS, capHeightUnits, getFont, type FontId } from "@/shared/text/fonts"
import {
  LINE_GAP_FRACTION,
  LINE_GAP_MAX,
  TEXT_ALIGNS,
  blockContours,
  layoutText,
  missingChars,
  type Box,
  type TextAlign,
  type TextBlock,
} from "@/shared/text/layout"
import { strokeUnits } from "@/shared/text/outline"
import { TEXT_AUTO_MAX_SIZE, TEXT_MIN_STROKE } from "./conventions"

/**
 * Engraved only: raised letters would stop the bin from sitting flat on the baseplate.
 * Mirrored so it reads right with the bin turned over.
 */

export interface BottomTextSettings {
  sizeLine: boolean
  free: string
  font: FontId
  /** mm; 0 = automatic (largest that fits, at most TEXT_AUTO_MAX_SIZE). */
  size: number
  /** mm */
  depth: number
  align: TextAlign
  /** mm from the foot centre as read (x right, y up). */
  offsetX: number
  offsetY: number
}

export interface Capsule {
  a: Vec2
  b: Vec2
  r: number
}

export interface TextFoot {
  foot: Vec2
  /** 1-based column and row of the foot. */
  col: number
  row: number
  capsules: readonly Capsule[]
}

export interface TextArea {
  feet: readonly TextFoot[]
  half: number
  radius: number
  margin: number
  room: number
  roomWall: number
  /** What the engraving must keep `roomWall` to. */
  roomKind: "footTop" | "top" | "liteFloor" | "floor"
}

export interface BottomTextPlan {
  lines: string[]
  foot: Vec2
  footLabel: Message
  font: FontId
  size: number
  auto: boolean
  maxSize: number
  block: TextBlock
  centre: Vec2
  stroke: number
  depth: number
}

/** Numeric margin so touching counts as touching; not a printing value. */
const EPS = 1e-6

export function planBox(plan: Pick<BottomTextPlan, "block" | "centre">): Box {
  const { box } = plan.block
  const [cx, cy] = plan.centre
  return { x0: cx + box.x0, y0: cy + box.y0, x1: cx + box.x1, y1: cy + box.y1 }
}

function boxInFace(b: Box, area: TextArea, [fx, fy]: Vec2): boolean {
  const h = area.half - area.margin
  const R = Math.max(0, area.radius - area.margin)
  const u = Math.max(Math.abs(b.x0 - fx), Math.abs(b.x1 - fx))
  const v = Math.max(Math.abs(b.y0 - fy), Math.abs(b.y1 - fy))
  if (!(u < h - EPS && v < h - EPS)) return false
  const du = u - (h - R)
  const dv = v - (h - R)
  return du <= 0 || dv <= 0 || Math.hypot(du, dv) < R - EPS
}

export function segmentBoxDistance(a: Vec2, b: Vec2, box: Box): number {
  const inside = (p: Vec2) => p[0] >= box.x0 && p[0] <= box.x1 && p[1] >= box.y0 && p[1] <= box.y1
  if (inside(a) || inside(b)) return 0
  const c: Vec2[] = [
    [box.x0, box.y0],
    [box.x1, box.y0],
    [box.x1, box.y1],
    [box.x0, box.y1],
  ]
  return Math.min(...c.map((p, i) => segmentDistance(a, b, p, c[(i + 1) % 4])))
}

export function boxFits(b: Box, area: TextArea, foot: TextFoot): boolean {
  if (!boxInFace(b, area, foot.foot)) return false
  return foot.capsules.every((c) => segmentBoxDistance(c.a, c.b, b) > c.r + area.margin + EPS)
}

const fmt = (v: number) => formatMm(v)

const quoted = (chars: string[]) => chars.map((c) => `“${c}”`).join(", ")

export function planBottomText(
  s: BottomTextSettings,
  lines: readonly string[],
  area: TextArea
): { plan: BottomTextPlan | null; errors: Message[]; notes: Message[] } {
  const none = { plan: null, errors: [] as Message[], notes: [] as Message[] }
  if (!lines.length) return none
  const errors: Message[] = []
  if (!FONT_IDS.includes(s.font)) errors.push(message("gridfinity.rules.bin.text.font"))
  if (!TEXT_ALIGNS.includes(s.align)) errors.push(message("gridfinity.rules.bin.text.align"))
  if (!(Number.isFinite(s.size) && s.size >= 0)) errors.push(message("gridfinity.rules.bin.text.size"))
  if (!(Number.isFinite(s.depth) && s.depth > 0)) errors.push(message("gridfinity.rules.bin.text.depth"))
  if (!(Number.isFinite(s.offsetX) && Number.isFinite(s.offsetY))) errors.push(message("gridfinity.rules.bin.text.offset"))
  if (errors.length) return { ...none, errors }
  const missing = missingChars(s.font, lines.join(""))
  if (missing.length) {
    return { ...none, errors: [message(missing.length > 1 ? "gridfinity.rules.bin.text.missing.many" : "gridfinity.rules.bin.text.missing.one", { font: FONT_LABELS[s.font], chars: quoted(missing) })] }
  }
  if (s.depth + area.roomWall > area.room + EPS) {
    errors.push(message(`gridfinity.rules.bin.text.room.${area.roomKind}`, { depth: fmt(s.depth), wall: fmt(area.roomWall), room: fmt(area.room) }))
    return { ...none, errors }
  }
  const auto = s.size === 0
  // The box at cap height 1 scales linearly with the size.
  const unit = layoutText(s.font, lines, 1, s.align).box
  const boxAt = (size: number): Box =>
    size <= LINE_GAP_MAX / LINE_GAP_FRACTION
      ? { x0: unit.x0 * size, y0: unit.y0 * size, x1: unit.x1 * size, y1: unit.y1 * size }
      : layoutText(s.font, lines, size, s.align).box
  // Mirrored: an offset up as read moves towards −Y.
  const centreOn = (f: TextFoot): Vec2 => [f.foot[0] + s.offsetX, f.foot[1] - s.offsetY]
  const fits = (size: number, f: TextFoot) => {
    const [cx, cy] = centreOn(f)
    const b = boxAt(size)
    return boxFits({ x0: cx + b.x0, y0: cy + b.y0, x1: cx + b.x1, y1: cy + b.y1 }, area, f)
  }
  /** The box only grows with the size, so bisect. */
  const largest = (f: TextFoot): number => {
    let lo = 0
    let hi = TEXT_AUTO_MAX_SIZE
    if (fits(hi, f)) return hi
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid, f)) lo = mid
      else hi = mid
    }
    return lo
  }
  const sizes = area.feet.map(largest)
  const pick = area.feet.findIndex((f, i) => (auto ? sizes[i] >= 1e-3 : fits(s.size, f)))
  const maxSize = Math.max(0, ...sizes)
  if (pick < 0) {
    return {
      ...none,
      errors: [
        auto || maxSize < 1e-3
          ? message("gridfinity.rules.bin.text.noFoot", { margin: fmt(area.margin) })
          : message("gridfinity.rules.bin.text.tooBig", { size: fmt(s.size), margin: fmt(area.margin), max: fmt(Math.floor(maxSize * 100) / 100) }),
      ],
    }
  }
  const chosen = area.feet[pick]
  const size = auto ? sizes[pick] : s.size
  const font = getFont(s.font)
  const stroke = (strokeUnits(s.font) * size) / capHeightUnits(font)
  const notes: Message[] = []
  if (stroke < TEXT_MIN_STROKE) notes.push(message("gridfinity.rules.bin.text.stroke", { stroke: fmt(stroke), min: fmt(TEXT_MIN_STROKE) }))
  return {
    plan: {
      lines: [...lines],
      foot: chosen.foot,
      footLabel: message("gridfinity.rules.bin.text.foot", { col: String(chosen.col), row: String(chosen.row) }),
      font: s.font,
      size,
      auto,
      maxSize: sizes[pick],
      block: layoutText(s.font, lines, size, s.align),
      centre: centreOn(chosen),
      stroke,
      depth: s.depth,
    },
    errors: [],
    notes,
  }
}

/** The caller owns it. */
export function bottomTextCutter(wasm: ManifoldToplevel, plan: BottomTextPlan, res: Resolution): Manifold {
  const [cx, cy] = plan.centre
  const contours = blockContours(plan.font, plan.block, res, ([u, v]) => [cx + u, cy - v])
  return scoped((s) => {
    const cs = s.own(new wasm.CrossSection(contours, "NonZero"))
    return s.keep(s.own(s.own(cs.extrude(plan.depth + 1)).translate([0, 0, -1])))
  })
}

/**
 * Lite floor: a pad over the text so the engraving keeps the lite floor's wall to the hollow.
 * Null when the foot bottom is already thick enough. The caller owns it.
 */
export function bottomTextPad(wasm: ManifoldToplevel, plan: BottomTextPlan, wall: number, bottom: number): Manifold | null {
  const top = plan.depth + wall
  if (top <= bottom) return null
  const b = planBox(plan)
  return scoped((s) => {
    const cube = s.own(wasm.Manifold.cube([b.x1 - b.x0 + 2 * wall, b.y1 - b.y0 + 2 * wall, top + 1]))
    return s.keep(s.own(cube.translate([b.x0 - wall, b.y0 - wall, -1])))
  })
}
