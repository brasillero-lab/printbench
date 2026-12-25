import type { Vec2 } from "manifold-3d"

// Uniform steps in t don't bound the turn (the tangent turns unevenly), so pieces are refined where it fails.
// A piece shorter than MIN_DT is not split again: a cusp, where the tangent flips, would never settle.

export type Ctrl = readonly Vec2[]

/** Numeric guard, not a geometric value. */
const MIN_DT = 1e-6
/** rad. */
const ANGLE_EPS = 1e-9

/** rad; 0 when either is degenerate. */
export function angleBetween(a: Vec2, b: Vec2): number {
  const la = Math.hypot(a[0], a[1])
  const lb = Math.hypot(b[0], b[1])
  if (la < 1e-12 || lb < 1e-12) return 0
  return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (la * lb))))
}

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

export function bezierAt(ctrl: Ctrl, t: number): Vec2 {
  let pts = [...ctrl]
  while (pts.length > 1) pts = pts.slice(1).map((p, i) => lerp(pts[i], p, t))
  return pts[0]
}

function splitAt(ctrl: Ctrl, t: number): [Vec2[], Vec2[]] {
  const left: Vec2[] = [ctrl[0]]
  const right: Vec2[] = [ctrl[ctrl.length - 1]]
  let pts = [...ctrl]
  while (pts.length > 1) {
    pts = pts.slice(1).map((p, i) => lerp(pts[i], p, t))
    left.push(pts[0])
    right.unshift(pts[pts.length - 1])
  }
  return [left, right]
}

export function subCurve(ctrl: Ctrl, a: number, b: number): Vec2[] {
  const [, right] = a > 0 ? splitAt(ctrl, a) : [null, [...ctrl]]
  if (b >= 1) return right
  return splitAt(right, (b - a) / (1 - a))[0]
}

function edges(ctrl: Ctrl): Vec2[] {
  const out: Vec2[] = []
  for (let i = 1; i < ctrl.length; i++) {
    const e = sub(ctrl[i], ctrl[i - 1])
    if (Math.hypot(e[0], e[1]) > 1e-12) out.push(e)
  }
  return out
}

/** rad; bounds the curve's total tangent turn. */
export function controlTurn(ctrl: Ctrl): number {
  const e = edges(ctrl)
  let a = 0
  for (let i = 1; i < e.length; i++) a += angleBetween(e[i - 1], e[i])
  return a
}

export function endTangents(ctrl: Ctrl): [Vec2, Vec2] {
  const e = edges(ctrl)
  return e.length ? [e[0], e[e.length - 1]] : [[0, 0], [0, 0]]
}

const offLine = (p: Vec2, a: Vec2, chord: Vec2): number => {
  const length = Math.hypot(chord[0], chord[1])
  return length < 1e-12 ? 0 : Math.abs(chord[0] * (p[1] - a[1]) - chord[1] * (p[0] - a[0])) / length
}

/** `step` in radians. No piece stands more than `chord` off the curve, in the curve's own units. */
export function flattenParams(ctrl: Ctrl, step: number, chord = Infinity): number[] {
  const n = Math.max(1, Math.ceil(controlTurn(ctrl) / step - 1e-9))
  // A quadratic is farthest from its chord halfway, so the limit holds. A cubic can cross it there, and with these looks
  // the limit is only close.
  const looks = ctrl.length > 3 ? [0.25, 0.5, 0.75] : [0.5]
  let ts = Array.from({ length: n + 1 }, (_, i) => i / n)
  const [t0, t1] = endTangents(ctrl)
  for (let pass = 0; pass < 64; pass++) {
    const pts = ts.map((t) => bezierAt(ctrl, t))
    const chords = pts.slice(1).map((p, i) => sub(p, pts[i]))
    const split = new Set<number>()
    for (let i = 0; i < chords.length; i++) {
      if (controlTurn(subCurve(ctrl, ts[i], ts[i + 1])) > step + ANGLE_EPS || looks.some((k) => offLine(bezierAt(ctrl, ts[i] + k * (ts[i + 1] - ts[i])), pts[i], chords[i]) > chord)) split.add(i)
      if (i + 1 < chords.length && angleBetween(chords[i], chords[i + 1]) > step + ANGLE_EPS) {
        split.add(i)
        split.add(i + 1)
      }
    }
    if (angleBetween(t0, chords[0]) > step / 2 + ANGLE_EPS) split.add(0)
    if (angleBetween(chords[chords.length - 1], t1) > step / 2 + ANGLE_EPS) split.add(chords.length - 1)
    const next: number[] = [ts[0]]
    for (let i = 0; i < chords.length; i++) {
      if (split.has(i) && ts[i + 1] - ts[i] > MIN_DT) next.push((ts[i] + ts[i + 1]) / 2)
      next.push(ts[i + 1])
    }
    if (next.length === ts.length) break
    ts = next
  }
  return ts
}

export function flattenCurve(ctrl: Ctrl, step: number, chord?: number): Vec2[] {
  return flattenParams(ctrl, step, chord)
    .slice(1)
    .map((t) => bezierAt(ctrl, t))
}
