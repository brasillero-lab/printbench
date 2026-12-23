import type { CrossSection, Manifold, ManifoldToplevel, Mat4, Vec2, Vec3 } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { message } from "@/shared/message"
import { segmentDistance } from "./planar"
import type { Scope } from "./scope"

export type PatternStyle = "hex" | "square" | "slot"
export type PatternFill = "whole" | "crop"

export const PATTERN_STYLES: readonly PatternStyle[] = ["hex", "square", "slot"]
export const PATTERN_FILLS: readonly PatternFill[] = ["whole", "crop"]

export interface PatternSpec {
  style: PatternStyle
  /** Hex across flats, square side, slot width. */
  size: number
  /** Web between neighbouring holes. */
  strength: number
  /** Clearance to the outline and to every keep-out. */
  border: number
  fill: PatternFill
  /** Degrees; only on a face printed lying down. */
  rotation: number
}

export type KeepOut = { kind: "polygon"; points: readonly Vec2[] } | { kind: "capsule"; a: Vec2; b: Vec2; r: number }

export interface PatternFace {
  /** Convex and counter-clockwise, in face coordinates (u, v). */
  outline: readonly Vec2[]
  keepOut: readonly KeepOut[]
  /** Printed standing with v up: every hole is self-supporting, and the rotation and cropping are refused. */
  vertical: boolean
}

export interface PatternLayout {
  /** Counter-clockwise, pairwise disjoint (at least `strength` apart). */
  holes: Vec2[][]
  /** With "crop", the holes that keep something after the crop; otherwise every hole. */
  count: number
  /** Set with "crop": the holes are cut by the free region, then opened by `minFeature`. */
  crop: { outline: Vec2[]; keepOut: readonly KeepOut[]; border: number; minFeature: number } | null
}

type Box = { u0: number; v0: number; u1: number; v1: number }

/** Numeric slack, not a printing tolerance. */
const EPS = 1e-9

const SQRT3 = Math.sqrt(3)

const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]]
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k]
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0]
const rotate = ([x, y]: Vec2, deg: number): Vec2 => {
  const r = (deg * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  return [x * c - y * s, x * s + y * c]
}

/** Standing faces get the self-supporting variant: hex point up, square as a diamond. */
export function holeTemplate(style: Exclude<PatternStyle, "slot">, size: number, vertical: boolean): Vec2[] {
  if (style === "hex") {
    const R = size / SQRT3
    return [0, 1, 2, 3, 4, 5].map((k) => rotate([0, R], 60 * k))
  }
  if (vertical) {
    const d = size / Math.SQRT2
    return [
      [0, -d],
      [d, 0],
      [0, d],
      [-d, 0],
    ]
  }
  const h = size / 2
  return [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ]
}

/** Neighbours across a face are `size + strength` apart, so every web is exactly `strength`. */
function latticeBasis(style: Exclude<PatternStyle, "slot">, pitch: number, vertical: boolean): [Vec2, Vec2] {
  if (style === "hex") return [[pitch, 0], [pitch / 2, (pitch * SQRT3) / 2]]
  if (vertical) {
    const k = pitch / Math.SQRT2
    return [[k, k], [k, -k]]
  }
  return [[pitch, 0], [0, pitch]]
}

/** A slot standing on a face ends in a 45° point, so its ceiling needs no support. */
export function slotHole(u: number, v0: number, v1: number, width: number, vertical: boolean): Vec2[] {
  const h = width / 2
  if (!vertical) {
    return [
      [u - h, v0],
      [u + h, v0],
      [u + h, v1],
      [u - h, v1],
    ]
  }
  return [
    [u - h, v0],
    [u + h, v0],
    [u + h, v1 - h],
    [u, v1],
    [u - h, v1 - h],
  ]
}

/** Shortest slot laid out: a standing one needs its point plus as much again. */
const minSlot = (width: number, vertical: boolean) => (vertical ? width : width / 2)

/**
 * Degrees from horizontal. OrcaSlicer and Bambu Studio support only slopes below `support_threshold_angle`, default 30
 * (OrcaSlicer src/libslic3r/PrintConfig.cpp:8040–8048, main 2026-12-10; Bambu Studio master :6940–6949). A point-up
 * hexagon's ceiling sits exactly on it.
 */
export const MIN_CEILING_ANGLE = 30

/** Degrees from horizontal of the shallowest downward-facing edge ("ceiling"); 90 when there is none. */
export function ceilingAngle(poly: readonly Vec2[]): number {
  let least = 90
  for (let i = 0; i < poly.length; i++) {
    const d = sub(poly[(i + 1) % poly.length], poly[i])
    // Counter-clockwise: the outward normal (d.y, −d.x) points into the material; a ceiling's points up.
    if (!(-d[0] > EPS)) continue
    least = Math.min(least, (Math.atan2(Math.abs(d[1]), Math.abs(d[0])) * 180) / Math.PI)
  }
  return least
}

function bounds(pts: readonly Vec2[]): Box {
  let u0 = Infinity
  let v0 = Infinity
  let u1 = -Infinity
  let v1 = -Infinity
  for (const [u, v] of pts) {
    u0 = Math.min(u0, u)
    v0 = Math.min(v0, v)
    u1 = Math.max(u1, u)
    v1 = Math.max(v1, v)
  }
  return { u0, v0, u1, v1 }
}

function keepOutBounds(k: KeepOut): Box {
  if (k.kind === "polygon") return bounds(k.points)
  return { u0: Math.min(k.a[0], k.b[0]) - k.r, v0: Math.min(k.a[1], k.b[1]) - k.r, u1: Math.max(k.a[0], k.b[0]) + k.r, v1: Math.max(k.a[1], k.b[1]) + k.r }
}

function inside(poly: readonly Vec2[], p: Vec2): boolean {
  if (poly.length < 3) return false
  for (let i = 0; i < poly.length; i++) {
    if (cross(sub(poly[(i + 1) % poly.length], poly[i]), sub(p, poly[i])) < -EPS) return false
  }
  return true
}

function polySegmentDistance(poly: readonly Vec2[], a: Vec2, b: Vec2): number {
  if (inside(poly, a) || inside(poly, b)) return 0
  let d = Infinity
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segmentDistance(poly[i], poly[(i + 1) % poly.length], a, b))
  return d
}

function polyDistance(p: readonly Vec2[], q: readonly Vec2[]): number {
  if (p.some((v) => inside(q, v)) || q.some((v) => inside(p, v))) return 0
  let d = Infinity
  for (let i = 0; i < q.length; i++) d = Math.min(d, polySegmentDistance(p, q[i], q[(i + 1) % q.length]))
  return d
}

export function keepOutDistance(poly: readonly Vec2[], k: KeepOut): number {
  if (k.kind === "polygon") return polyDistance(poly, k.points)
  return Math.max(0, polySegmentDistance(poly, k.a, k.b) - k.r)
}

function insideBy(outline: readonly Vec2[], poly: readonly Vec2[], border: number): boolean {
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]
    const e = sub(outline[(i + 1) % outline.length], a)
    const len = Math.hypot(e[0], e[1])
    if (len < EPS) continue
    for (const p of poly) if (cross(e, sub(p, a)) / len < border - EPS) return false
  }
  return true
}

export function insetConvex(outline: readonly Vec2[], d: number): Vec2[] {
  const lines: { p: Vec2; e: Vec2 }[] = []
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]
    const e = sub(outline[(i + 1) % outline.length], a)
    const len = Math.hypot(e[0], e[1])
    if (len < EPS) continue
    lines.push({ p: add(a, scale([-e[1] / len, e[0] / len], d)), e })
  }
  // Half-plane clipping keeps edges that vanish out of the result.
  const b = bounds(outline)
  const big = 4 * (b.u1 - b.u0 + b.v1 - b.v0 + 1)
  let poly: Vec2[] = [
    [b.u0 - big, b.v0 - big],
    [b.u1 + big, b.v0 - big],
    [b.u1 + big, b.v1 + big],
    [b.u0 - big, b.v1 + big],
  ]
  for (const { p, e } of lines) {
    const next: Vec2[] = []
    for (let i = 0; i < poly.length; i++) {
      const s = poly[i]
      const t = poly[(i + 1) % poly.length]
      const ds = cross(e, sub(s, p))
      const dt = cross(e, sub(t, p))
      if (ds >= 0) next.push(s)
      if ((ds >= 0) !== (dt >= 0)) next.push(add(s, scale(sub(t, s), ds / (ds - dt))))
    }
    poly = next
    if (poly.length < 3) return []
  }
  return poly
}

export function clipConvex(poly: readonly Vec2[], clip: readonly Vec2[]): Vec2[] {
  let out: Vec2[] = poly.map((p) => [p[0], p[1]])
  for (let i = 0; i < clip.length && out.length; i++) {
    const p = clip[i]
    const e = sub(clip[(i + 1) % clip.length], p)
    const next: Vec2[] = []
    for (let j = 0; j < out.length; j++) {
      const s = out[j]
      const t = out[(j + 1) % out.length]
      const ds = cross(e, sub(s, p))
      const dt = cross(e, sub(t, p))
      if (ds >= 0) next.push(s)
      if ((ds >= 0) !== (dt >= 0)) next.push(add(s, scale(sub(t, s), ds / (ds - dt))))
    }
    out = next
  }
  return out.length >= 3 ? out : []
}

/** Keep-outs with their bounds, so a hole far from one skips the exact distance. */
type Blocks = { k: KeepOut; b: Box }[]

const blocksOf = (face: PatternFace): Blocks => face.keepOut.map((k) => ({ k, b: keepOutBounds(k) }))

function clearOf(blocks: Blocks, poly: readonly Vec2[], border: number): boolean {
  const hb = bounds(poly)
  for (const { k, b } of blocks) {
    if (hb.u1 + border <= b.u0 || b.u1 + border <= hb.u0 || hb.v1 + border <= b.v0 || b.v1 + border <= hb.v0) continue
    if (keepOutDistance(poly, k) < border - EPS) return false
  }
  return true
}

function clear(face: PatternFace, blocks: Blocks, poly: readonly Vec2[], border: number): boolean {
  return insideBy(face.outline, poly, border) && clearOf(blocks, poly, border)
}

function centreFree(blocks: Blocks, inset: readonly Vec2[], c: Vec2, border: number): boolean {
  return !!inset.length && inside(inset, c) && clearOf(blocks, [c], border)
}

/** Whether a cropped hole keeps any of itself: part of it in the inset outline, not all inside one keep-out's grown box. */
function reaches(blocks: Blocks, inset: readonly Vec2[], hole: readonly Vec2[], border: number): boolean {
  const kept = clipConvex(hole, inset)
  if (!kept.length) return false
  return !blocks.some(({ b }) => kept.every(([u, v]) => u >= b.u0 - border && u <= b.u1 + border && v >= b.v0 - border && v <= b.v1 + border))
}

function latticeHoles(spec: PatternSpec, face: PatternFace, inset: readonly Vec2[]): { holes: Vec2[][]; count: number } {
  const style = spec.style as Exclude<PatternStyle, "slot">
  const template = holeTemplate(style, spec.size, face.vertical)
  const [a1, a2] = latticeBasis(style, spec.size + spec.strength, face.vertical)
  const reach = Math.max(...template.map(([u, v]) => Math.hypot(u, v)))
  const area = inset.length ? inset : face.outline
  const b = bounds(area)
  const centre: Vec2 = [(b.u0 + b.u1) / 2, (b.v0 + b.v1) / 2]
  const det = cross(a1, a2)
  const corners: Vec2[] = [
    [b.u0 - reach, b.v0 - reach],
    [b.u1 + reach, b.v0 - reach],
    [b.u1 + reach, b.v1 + reach],
    [b.u0 - reach, b.v1 + reach],
  ]
  const blocks = blocksOf(face)
  // Cropped: the phase with most free centres, but the count shown is of the holes that keep something, and with no
  // free centre at all the centred phase still cuts.
  let best: { holes: Vec2[][]; count: number; score: number } | null = null
  for (const phase of [[0, 0], scale(a1, 0.5), scale(a2, 0.5), scale(add(a1, a2), 0.5)] as Vec2[]) {
    const origin = add(centre, phase)
    const ij = corners.map((c) => {
      const r = sub(c, origin)
      return [cross(r, a2) / det, cross(a1, r) / det]
    })
    const i0 = Math.floor(Math.min(...ij.map((x) => x[0])))
    const i1 = Math.ceil(Math.max(...ij.map((x) => x[0])))
    const j0 = Math.floor(Math.min(...ij.map((x) => x[1])))
    const j1 = Math.ceil(Math.max(...ij.map((x) => x[1])))
    const holes: Vec2[][] = []
    let count = 0
    let score = 0
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = add(origin, add(scale(a1, i), scale(a2, j)))
        if (c[0] < b.u0 - reach || c[0] > b.u1 + reach || c[1] < b.v0 - reach || c[1] > b.v1 + reach) continue
        const hole = template.map((p) => add(p, c))
        if (spec.fill === "whole") {
          if (!clear(face, blocks, hole, spec.border)) continue
          holes.push(hole)
          count++
          score++
        } else {
          if (!inset.length || !reaches(blocks, inset, hole, spec.border)) continue
          holes.push(hole)
          count++
          if (centreFree(blocks, inset, c, spec.border)) score++
        }
      }
    }
    if (!best || score > best.score) best = { holes, count, score }
  }
  return { holes: best!.holes, count: best!.count }
}

/** The v-range where the whole strip [u0, u1] is inside the convex polygon. */
function stripRange(poly: readonly Vec2[], u0: number, u1: number): [number, number] | null {
  let lo = -Infinity
  let hi = Infinity
  for (const u of [u0, u1]) {
    let a = Infinity
    let z = -Infinity
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]
      const q = poly[(i + 1) % poly.length]
      if ((p[0] - u) * (q[0] - u) > 0) continue
      if (Math.abs(q[0] - p[0]) < EPS) {
        a = Math.min(a, p[1], q[1])
        z = Math.max(z, p[1], q[1])
        continue
      }
      const v = p[1] + ((q[1] - p[1]) * (u - p[0])) / (q[0] - p[0])
      a = Math.min(a, v)
      z = Math.max(z, v)
    }
    if (!(z >= a)) return null
    lo = Math.max(lo, a)
    hi = Math.min(hi, z)
  }
  return hi > lo ? [lo, hi] : null
}

function slotHoles(spec: PatternSpec, face: PatternFace, inset: readonly Vec2[]): { holes: Vec2[][]; count: number } {
  if (!inset.length) return { holes: [], count: 0 }
  const w = spec.size
  const pitch = w + spec.strength
  const b = bounds(inset)
  const centre = (b.u0 + b.u1) / 2
  const blocks = face.keepOut.map((k) => {
    const kb = keepOutBounds(k)
    return { u0: kb.u0 - spec.border, u1: kb.u1 + spec.border, v0: kb.v0 - spec.border, v1: kb.v1 + spec.border }
  })
  let best: { holes: Vec2[][]; count: number } = { holes: [], count: 0 }
  for (const phase of [0, pitch / 2]) {
    const holes: Vec2[][] = []
    const n = Math.ceil((b.u1 - b.u0) / pitch) + 1
    for (let i = -n; i <= n; i++) {
      const u = centre + phase + i * pitch
      const range = spec.fill === "crop" ? stripRange(inset, u, u) : stripRange(inset, u - w / 2, u + w / 2)
      if (!range) continue
      let free: [number, number][] = [range]
      if (spec.fill === "whole") {
        for (const k of blocks) {
          if (!(k.u0 < u + w / 2 - EPS && k.u1 > u - w / 2 + EPS)) continue
          free = free.flatMap(([v0, v1]): [number, number][] => {
            if (k.v1 <= v0 || k.v0 >= v1) return [[v0, v1]]
            return [...(k.v0 > v0 ? [[v0, k.v0] as [number, number]] : []), ...(k.v1 < v1 ? [[k.v1, v1] as [number, number]] : [])]
          })
        }
      }
      for (const [v0, v1] of free) if (v1 - v0 >= minSlot(w, face.vertical) - EPS) holes.push(slotHole(u, v0, v1, w, face.vertical))
    }
    if (holes.length > best.count) best = { holes, count: holes.length }
  }
  return best
}

/** Of the lattice's four phases about the face's centre, the one with most holes; on a tie, a hole at the centre. */
export function patternLayout(spec: PatternSpec, face: PatternFace, minFeature: number): PatternLayout {
  if (face.vertical && spec.fill === "crop") throw new MessageError(message("shared.pattern.cropOnWall"))
  const turn = face.vertical ? 0 : spec.rotation
  const local: PatternFace = turn
    ? {
        outline: face.outline.map((p) => rotate(p, -turn)),
        keepOut: face.keepOut.map((k): KeepOut => (k.kind === "polygon" ? { kind: "polygon", points: k.points.map((p) => rotate(p, -turn)) } : { ...k, a: rotate(k.a, -turn), b: rotate(k.b, -turn) })),
        vertical: false,
      }
    : face
  const inset = insetConvex(local.outline, spec.border)
  const laid = spec.style === "slot" ? slotHoles(spec, local, inset) : latticeHoles(spec, local, inset)
  const holes = turn ? laid.holes.map((h) => h.map((p) => rotate(p, turn))) : laid.holes
  return {
    holes,
    count: laid.count,
    crop: spec.fill === "crop" ? { outline: [...face.outline], keepOut: face.keepOut, border: spec.border, minFeature } : null,
  }
}

function capsulePoints(k: Extract<KeepOut, { kind: "capsule" }>, grow: number, segments: number): Vec2[] {
  // Circumscribed, so the polygon contains the true capsule grown by `grow`.
  const r = (k.r + grow) / Math.cos(Math.PI / segments)
  const pts: Vec2[] = []
  for (let i = 0; i < segments; i++) {
    const a = (2 * Math.PI * i) / segments
    pts.push(add(k.a, [r * Math.cos(a), r * Math.sin(a)]), add(k.b, [r * Math.cos(a), r * Math.sin(a)]))
  }
  return pts
}

/**
 * Faces in one frame (disjoint, as the feet of a floor): their holes are disjoint, so one fill pass is their union
 * without a boolean.
 */
export function patternSection(wasm: ManifoldToplevel, layouts: readonly PatternLayout[], s: Scope): CrossSection {
  const { CrossSection } = wasm
  const whole = layouts.filter((l) => !l.crop).flatMap((l) => l.holes)
  const parts: CrossSection[] = []
  if (whole.length) parts.push(s.own(new CrossSection(whole, "Positive")))
  // Each face is cut by its own free region: a neighbour's region would let a hole grow into it.
  const grown = new Map<KeepOut, CrossSection>()
  for (const l of layouts) {
    const c = l.crop
    if (!c || !l.holes.length) continue
    const holes = s.own(new CrossSection(l.holes, "Positive"))
    const area = s.own(s.own(new CrossSection([c.outline], "Positive")).offset(-c.border, "Miter", 2))
    const blocks = c.keepOut.map((k) => {
      let g = grown.get(k)
      if (!g) {
        // Miter and square joins contain the rounded offset, so the clearance holds.
        g =
          k.kind === "polygon"
            ? s.own(s.own(new CrossSection([[...k.points]], "Positive")).offset(c.border, "Miter", 2))
            : s.own(CrossSection.hull([[capsulePoints(k, c.border, 32)]]))
        grown.set(k, g)
      }
      return g
    })
    const free = blocks.length ? s.own(area.subtract(s.own(CrossSection.union(blocks)))) : area
    const cut = s.own(holes.intersect(free))
    const m = c.minFeature / 2
    parts.push(s.own(s.own(cut.offset(-m, "Miter", 2)).offset(m, "Miter", 2)))
  }
  if (!parts.length) return s.own(CrossSection.square([0, 0]))
  return parts.length > 1 ? s.own(CrossSection.compose(parts)) : parts[0]
}

/** Face coordinates (u, v) map to `origin + u·u + v·v`; the prism spans n ∈ [n0, n1] along u × v. */
export interface FaceFrame {
  origin: Vec3
  u: Vec3
  v: Vec3
  n0: number
  n1: number
}

export function faceNormal(f: Pick<FaceFrame, "u" | "v">): Vec3 {
  const [a, b] = [f.u, f.v]
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

export function patternPrism(section: CrossSection, frame: FaceFrame, s: Scope): Manifold | null {
  if (section.isEmpty()) return null
  const n = faceNormal(frame)
  const slab = s.own(s.own(section.extrude(frame.n1 - frame.n0)).translate([0, 0, frame.n0]))
  const o = frame.origin
  const m: Mat4 = [frame.u[0], frame.u[1], frame.u[2], 0, frame.v[0], frame.v[1], frame.v[2], 0, n[0], n[1], n[2], 0, o[0], o[1], o[2], 1]
  return s.own(slab.transform(m))
}
