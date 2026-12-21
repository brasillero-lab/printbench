import type { Vec2 } from "manifold-3d"

export function segmentDistance(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): number {
  const d1: Vec2 = [a1[0] - a0[0], a1[1] - a0[1]]
  const d2: Vec2 = [b1[0] - b0[0], b1[1] - b0[1]]
  const r: Vec2 = [a0[0] - b0[0], a0[1] - b0[1]]
  const a = d1[0] * d1[0] + d1[1] * d1[1]
  const e = d2[0] * d2[0] + d2[1] * d2[1]
  const f = d2[0] * r[0] + d2[1] * r[1]
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  let s = 0
  let t = 0
  if (a < 1e-18 && e < 1e-18) return Math.hypot(r[0], r[1])
  if (a < 1e-18) t = clamp(f / e)
  else {
    const c = d1[0] * r[0] + d1[1] * r[1]
    if (e < 1e-18) s = clamp(-c / a)
    else {
      const b = d1[0] * d2[0] + d1[1] * d2[1]
      const denom = a * e - b * b
      s = denom > 1e-18 ? clamp((b * f - c * e) / denom) : 0
      t = (b * s + f) / e
      if (t < 0) {
        t = 0
        s = clamp(-c / a)
      } else if (t > 1) {
        t = 1
        s = clamp((b - c) / a)
      }
    }
  }
  return Math.hypot(a0[0] + d1[0] * s - (b0[0] + d2[0] * t), a0[1] + d1[1] * s - (b0[1] + d2[1] * t))
}
