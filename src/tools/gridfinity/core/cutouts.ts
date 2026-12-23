import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import type { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import {
  DEFAULT_WALL_CUTOUT_DEPTH_FRACTION,
  DEFAULT_WALL_CUTOUT_RADIUS,
  DEFAULT_WALL_CUTOUT_WIDTH_FRACTION,
} from "./conventions"
import { BIN_OUTER_RADIUS } from "./spec"

export type WallSide = "front" | "back" | "left" | "right"

export const WALL_SIDES: readonly WallSide[] = ["front", "back", "left", "right"]

export const WALL_SIDE_LABELS: Record<WallSide, MessageKey> = {
  front: "gridfinity.options.wallSide.front",
  back: "gridfinity.options.wallSide.back",
  left: "gridfinity.options.wallSide.left",
  right: "gridfinity.options.wallSide.right",
}

export function oppositeSide(side: WallSide): WallSide {
  return side === "front" ? "back" : side === "back" ? "front" : side === "left" ? "right" : "left"
}

export interface WallCutout {
  enabled: boolean
  /** A fraction of the wall's inner length, or mm. */
  width: number
  widthUnit: "fraction" | "mm"
  /** From the body top (lip excluded): a fraction of the height above the floor (1 = to the floor), or mm. */
  depth: number
  depthUnit: "fraction" | "mm"
  /** mm */
  radius: number
  /** mm from the wall's middle: +X on front/back, +Y on left/right. */
  offset: number
}

export const DEFAULT_WALL_CUTOUT: WallCutout = {
  enabled: false,
  width: DEFAULT_WALL_CUTOUT_WIDTH_FRACTION,
  widthUnit: "fraction",
  depth: DEFAULT_WALL_CUTOUT_DEPTH_FRACTION,
  depthUnit: "fraction",
  radius: DEFAULT_WALL_CUTOUT_RADIUS,
  offset: 0,
}

export type WallCutouts = Record<WallSide, WallCutout>

export const DEFAULT_WALL_CUTOUTS: WallCutouts = {
  front: DEFAULT_WALL_CUTOUT,
  back: DEFAULT_WALL_CUTOUT,
  left: DEFAULT_WALL_CUTOUT,
  right: DEFAULT_WALL_CUTOUT,
}

export interface CutoutFrame {
  outer: number
  /** At the cavity. */
  inner: number
  /** Lip excluded. */
  bodyTop: number
  floorTop: number
  /** The lip's flat top, or the body top without a lip. */
  top: number
}

/** Millimetres; u along the wall from its middle, z up. */
export interface CutoutShape {
  centre: number
  bottomWidth: number
  zBottom: number
  topWidth: number
  radius: number
  /** Includes each side's top-fillet tangent length r · tan(angle / 2). */
  u0: number
  u1: number
}

export function cutoutShape(c: WallCutout, f: CutoutFrame, angleDeg: number): CutoutShape {
  const bottomWidth = c.widthUnit === "fraction" ? c.width * f.inner : c.width
  const depth = c.depthUnit === "fraction" ? c.depth * (f.bodyTop - f.floorTop) : c.depth
  const zBottom = f.bodyTop - depth
  const flare = angleDeg >= 90 ? 0 : (f.top - zBottom) / Math.tan((angleDeg * Math.PI) / 180)
  const topWidth = bottomWidth + 2 * flare
  const base = { centre: c.offset, bottomWidth, zBottom, topWidth, radius: c.radius }
  const half = notchGeometry(base, f.top).xct
  return { ...base, u0: c.offset - half, u1: c.offset + half }
}

/** Half-profile shared by construction and collision checks; x-values are distances d ≥ 0 from `shape.centre`. */
export interface NotchGeometry {
  bw: number
  tw: number
  zb: number
  top: number
  r: number
  /** Radians. */
  alpha: number
  vertical: boolean
  /** Radians; 0 when sharp, < alpha when shallow. */
  arcAngle: number
  /** Bottom fillet centre (`d <= xcb` is flat at `zb`). */
  xcb: number
  xbEnd: number
  xtStart: number
  /** Top fillet centre (`d >= xct` is flat at `top`). */
  xct: number
}

export function notchGeometry(shape: Pick<CutoutShape, "bottomWidth" | "topWidth" | "zBottom" | "radius">, top: number): NotchGeometry {
  const bw = shape.bottomWidth
  const tw = shape.topWidth
  const zb = shape.zBottom
  const r = Math.max(0, shape.radius)
  const h = Math.max(0, top - zb)
  const flare = Math.max(0, (tw - bw) / 2)
  const vertical = flare <= 1e-9
  const alpha = vertical ? Math.PI / 2 : Math.atan2(h, flare)
  if (r <= 1e-9 || h <= 1e-9) {
    return { bw, tw, zb, top, r: 0, alpha, vertical, arcAngle: 0, xcb: bw / 2, xbEnd: bw / 2, xtStart: tw / 2, xct: tw / 2 }
  }
  const hNeed = 2 * r * (1 - Math.cos(alpha))
  if (h >= hNeed - 1e-9) {
    const tc = r * Math.tan(alpha / 2)
    const xcb = Math.max(0, bw / 2 - tc)
    const xct = tw / 2 + tc
    const dx = r * Math.sin(alpha)
    return { bw, tw, zb, top, r, alpha, vertical, arcAngle: alpha, xcb, xbEnd: xcb + dx, xtStart: xct - dx, xct }
  }
  // Shallow notch: bottom and top fillets meet at an inflection tangent beta < alpha.
  const cosB = Math.max(-1, Math.min(1, 1 - h / (2 * r)))
  const beta = Math.acos(cosB)
  const dx = r * Math.sin(beta)
  const midX = (bw / 2 + tw / 2) / 2
  const xcb = Math.max(0, midX - dx)
  const xct = midX + dx
  return { bw, tw, zb, top, r, alpha, vertical, arcAngle: beta, xcb, xbEnd: midX, xtStart: midX, xct }
}

/** Shared with the collision checks so validation matches the built chords exactly. */
export function notchOutline(shape: CutoutShape, top: number, res: Resolution): Vec2[] {
  const g = notchGeometry(shape, top)
  const right: Vec2[] = []
  const pushRight = (x: number, z: number) => {
    const prev = right[right.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) <= 1e-9) return
    right.push([x, z])
  }
  if (g.r <= 0) {
    pushRight(g.bw / 2, g.zb)
    pushRight(g.tw / 2, top)
  } else {
    const steps = Math.max(2, Math.ceil(((g.arcAngle * 180) / Math.PI) / res.arcStepDeg))
    for (let k = 0; k <= steps; k++) {
      const th = -Math.PI / 2 + (g.arcAngle * k) / steps
      pushRight(g.xcb + g.r * Math.cos(th), g.zb + g.r + g.r * Math.sin(th))
    }
    for (let k = 0; k <= steps; k++) {
      const th = Math.PI / 2 + g.arcAngle - (g.arcAngle * k) / steps
      pushRight(g.xct + g.r * Math.cos(th), top - g.r + g.r * Math.sin(th))
    }
  }
  const pts: Vec2[] = []
  const pushPt = (u: number, z: number) => {
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(u - prev[0], z - prev[1]) <= 1e-9) return
    pts.push([u, z])
  }
  for (let i = right.length - 1; i >= 0; i--) pushPt(shape.centre - right[i][0], right[i][1])
  for (let i = 0; i < right.length; i++) pushPt(shape.centre + right[i][0], right[i][1])
  return pts
}

const fmt = (v: number) => formatMm(v)

/** What a notch cuts: an outer wall, or a divider at `axis` = `pos` (both shown as given, e.g. "X", "12,5 mm"). */
export type NotchSubject = { kind: "wall"; side: WallSide } | { kind: "divider"; axis: string; pos: string }

function notchMessage(check: string, subject: NotchSubject, values: Record<string, string> = {}): Message {
  if (subject.kind === "wall") return message(`gridfinity.rules.bin.cutout.${check === "corners" ? check : `${check}.wall`}` as MessageKey, { ...values, side: subject.side })
  return message(`gridfinity.rules.bin.cutout.${check}.divider` as MessageKey, { ...values, axis: subject.axis, pos: subject.pos })
}

/** `plateStrip`: plate above the bin floor (a removable plate's notch), for the message. */
export function notchErrors(subject: NotchSubject, c: WallCutout, f: CutoutFrame, angleDeg: number, plateStrip?: number): Message[] {
  const finite = [c.width, c.depth, c.radius, c.offset].every(Number.isFinite)
  if (!finite || !["fraction", "mm"].includes(c.widthUnit) || !["fraction", "mm"].includes(c.depthUnit)) return [notchMessage("values", subject)]
  const errors: Message[] = []
  if (!(c.width > 0) || (c.widthUnit === "fraction" && c.width > 1)) errors.push(notchMessage("width", subject))
  if (!(c.depth > 0) || (c.depthUnit === "fraction" && c.depth > 1)) errors.push(notchMessage("depth", subject))
  if (!(c.radius >= 0)) errors.push(notchMessage("radius", subject))
  if (errors.length) return errors
  const s = cutoutShape(c, f, angleDeg)
  if (s.zBottom < f.floorTop - 1e-9) {
    errors.push(
      plateStrip !== undefined
        ? notchMessage("plateStrip", subject, { bottom: fmt(s.zBottom), strip: fmt(plateStrip), floor: fmt(f.floorTop) })
        : notchMessage("floor", subject, { bottom: fmt(s.zBottom), floor: fmt(f.floorTop) })
    )
  }
  if (s.bottomWidth < 2 * s.radius - 1e-9) {
    errors.push(notchMessage("bottomWidth", subject, { width: fmt(s.bottomWidth), twice: fmt(2 * s.radius) }))
  }
  return errors
}

export function cutoutErrors(side: WallSide, c: WallCutout, f: CutoutFrame, angleDeg: number): Message[] {
  const subject: NotchSubject = { kind: "wall", side }
  const errors = notchErrors(subject, c, f, angleDeg)
  if (errors.length) return errors
  const s = cutoutShape(c, f, angleDeg)
  // Both ends stay: the opening (with its rounding) stays on the straight part of the wall.
  const straight = f.outer / 2 - BIN_OUTER_RADIUS
  if (!(s.u0 > -straight && s.u1 < straight)) {
    errors.push(notchMessage("corners", subject, { top: fmt(s.topWidth), straight: fmt(2 * straight) }))
  }
  return errors
}

function notchProfile(wasm: ManifoldToplevel, shape: CutoutShape, top: number, res: Resolution, s: Scope): CrossSection {
  const { CrossSection } = wasm
  const g = notchGeometry(shape, top)
  const outline = notchOutline(shape, top, res)
  const stripTop = top + Math.max(4 * g.r, 1)
  const stripW = Math.max(g.tw, g.xct * 2) + 2 * g.r + 1
  const pts: Vec2[] = [[shape.centre - stripW, top]]
  const pushPt = (u: number, z: number) => {
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(u - prev[0], z - prev[1]) <= 1e-9) return
    pts.push([u, z])
  }
  for (const [u, z] of outline) pushPt(u, z)
  pushPt(shape.centre + stripW, top)
  pushPt(shape.centre + stripW, stripTop)
  pushPt(shape.centre - stripW, stripTop)
  return s.own(new CrossSection([pts]))
}

/** Subtract from that wall alone: the strip above the top would cut anything else on the wall's line. */
export function wallNotchCutter(
  wasm: ManifoldToplevel,
  shape: CutoutShape,
  wall: { axis: "x" | "y"; pos: number; mid: number },
  thickness: number,
  top: number,
  res: Resolution,
  s: Scope
): Manifold {
  const t = thickness + 2
  const slab = s.own(s.own(notchProfile(wasm, shape, top, res, s).extrude(t)).rotate([90, 0, 0])) // (u, −a, z)
  if (wall.axis === "y") return s.own(slab.translate([wall.mid, wall.pos + t / 2, 0])) // u → x, across → y
  const turned = s.own(slab.rotate([0, 0, 90])) // (a, u, z)
  return s.own(turned.translate([wall.pos - t / 2, wall.mid, 0]))
}

export function cutoutCutter(
  wasm: ManifoldToplevel,
  shape: CutoutShape,
  side: WallSide,
  size: { x: number; y: number },
  inset: number,
  top: number,
  res: Resolution,
  s: Scope
): Manifold {
  // Front wall: u → x, z → z, through the wall along −y.
  const along = notchProfile(wasm, shape, top, res, s)
  const depth = inset + 1
  const slab = s.own(s.own(along.extrude(depth)).rotate([90, 0, 0])) // y ∈ [−depth, 0]
  const half = side === "front" || side === "back" ? size.y / 2 : size.x / 2
  const front = s.own(slab.translate([0, -half + inset, 0]))
  // Front u = +x; back and left flip u, so mirror first.
  if (side === "front") return front
  const flipped = side === "back" || side === "left" ? s.own(front.mirror([1, 0, 0])) : front
  const angle = side === "back" ? 180 : side === "right" ? 90 : -90
  return s.own(flipped.rotate([0, 0, angle]))
}
