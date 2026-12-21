import type { Vec2 } from "manifold-3d"

import { arcSteps, type Resolution } from "@/shared/geometry/shapes"

/** Rounds the corners of a closed polygon; `radii[i]` applies at vertex i (0 keeps it sharp). Convex and concave alike. */
export function roundCorners(points: readonly Vec2[], radii: readonly number[], res: Resolution): Vec2[] {
  const n = points.length
  const out: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const p = points[i]
    const r = radii[i] ?? 0
    if (!(r > 0)) {
      out.push(p)
      continue
    }
    const a = points[(i + n - 1) % n]
    const b = points[(i + 1) % n]
    const la = Math.hypot(a[0] - p[0], a[1] - p[1])
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1])
    const u: Vec2 = [(a[0] - p[0]) / la, (a[1] - p[1]) / la]
    const v: Vec2 = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb]
    const half = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2
    const t = r / Math.tan(half)
    if (t > la || t > lb) throw new Error("roundCorners: o raio não cabe nas arestas.")
    const bis: Vec2 = [u[0] + v[0], u[1] + v[1]]
    const lbis = Math.hypot(bis[0], bis[1])
    const d = r / Math.sin(half)
    const c: Vec2 = [p[0] + (bis[0] / lbis) * d, p[1] + (bis[1] / lbis) * d]
    const a1 = Math.atan2(p[1] + u[1] * t - c[1], p[0] + u[0] * t - c[0])
    const a2 = Math.atan2(p[1] + v[1] * t - c[1], p[0] + v[0] * t - c[0])
    let sweep = a2 - a1
    while (sweep > Math.PI) sweep -= 2 * Math.PI
    while (sweep <= -Math.PI) sweep += 2 * Math.PI
    const steps = arcSteps((Math.abs(sweep) * 180) / Math.PI, r, res)
    for (let k = 0; k <= steps; k++) {
      const ang = a1 + (sweep * k) / steps
      out.push([c[0] + r * Math.cos(ang), c[1] + r * Math.sin(ang)])
    }
  }
  return out
}
