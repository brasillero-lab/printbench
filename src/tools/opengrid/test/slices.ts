import type { Manifold, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"

export interface Contour {
  pts: Vec2[]
  /** Positive for an outer contour, negative for a hole. */
  area: number
  min: Vec2
  max: Vec2
}

export function contoursAt(m: Manifold, z: number): Contour[] {
  return scoped((s) =>
    s
      .own(m.slice(z))
      .toPolygons()
      .map((pts) => {
        let a = 0
        for (let i = 0; i < pts.length; i++) {
          const [x0, y0] = pts[i]
          const [x1, y1] = pts[(i + 1) % pts.length]
          a += x0 * y1 - x1 * y0
        }
        const xs = pts.map((p) => p[0])
        const ys = pts.map((p) => p[1])
        return { pts, area: a / 2, min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] }
      })
  )
}

/** Even-odd point test over every contour of a slice. */
export function filled(contours: readonly Contour[], x: number, y: number): boolean {
  let inside = false
  for (const { pts } of contours) {
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]
      const [xj, yj] = pts[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}

export function hasVertex(contours: readonly Contour[], x: number, y: number, tol = 1e-5): boolean {
  return contours.some((c) => c.pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < tol))
}

/** Volume of a ∩ b, freeing the intersection. */
export function overlap(a: Manifold, b: Manifold): number {
  return scoped((s) => s.own(a.intersect(b)).volume())
}
