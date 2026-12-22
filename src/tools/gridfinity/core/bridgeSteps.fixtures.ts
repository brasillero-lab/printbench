import type { Manifold, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"

type Loops = readonly Vec2[][]

/** Even-odd test against the few edges that cross the point's 0.5 mm row. */
function rows(loops: Loops) {
  const byRow = new Map<number, [Vec2, Vec2][]>()
  for (const loop of loops) {
    loop.forEach((p, i) => {
      const q = loop[(i + 1) % loop.length]
      for (let r = Math.floor(2 * Math.min(p[1], q[1])); r <= Math.floor(2 * Math.max(p[1], q[1])); r++) {
        const row = byRow.get(r)
        if (row) row.push([p, q])
        else byRow.set(r, [[p, q]])
      }
    })
  }
  return (x: number, y: number) => {
    let odd = false
    for (const [p, q] of byRow.get(Math.floor(2 * y)) ?? []) {
      if (p[1] > y !== q[1] > y && x < p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1])) odd = !odd
    }
    return odd
  }
}

/**
 * Samples the slices above a ceiling at `z` within ±9.7 mm. For each layer it takes the printing direction with the
 * fewest lines ending in the air, and counts the layers with bridges over 3 mm. A round hole's corners may overhang by up to 1.4 mm once its bridges are done.
 */
export function unsupported(m: Manifold, z: number, h: number, phase = h / 2) {
  const slice = (at: number) => rows(scoped((s) => s.own(m.slice(at)).toPolygons()))
  const loose: string[] = []
  let longest = 0
  let layers = 0
  for (let k = 0; k < 6; k++) {
    const below = slice(z + phase + (k - 1) * h)
    const here = slice(z + phase + k * h)
    let best: { ends: number; span: number; count: number } | null = null
    for (const angle of [0, 45, 90, 135]) {
      const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)]
      // A printed line's centre keeps at least 0.1 mm from the strip's side.
      const laid = (u: number, v: number) => {
        const [x, y] = [c * u - s * v, s * u + c * v]
        return here(x, y) && !below(x, y)
      }
      const now = { ends: 0, span: 0, count: 0 }
      for (let v = -13.63; v < 13.7; v += 0.31) {
        let start: number | null = null
        let carried = true
        for (let u = -14; u <= 14; u += 0.1) {
          const [x, y] = [c * u - s * v, s * u + c * v]
          const outside = Math.max(Math.abs(x), Math.abs(y)) > 9.7
          const material = outside || here(x, y)
          const held = outside || below(x, y)
          if (material && !held) {
            if (start === null) start = u
            continue
          }
          if (start !== null) {
            const span = u - start
            // An end is loose where the line stops at an opening instead of on held material.
            if (span > 1.4 && !(carried && material) && [-0.1, 0.1].every((d) => laid(u - 0.1, v + d) && laid(start! + 0.1, v + d))) now.ends++
            if (span > 3) now.count++
            now.span = Math.max(now.span, span)
            start = null
          }
          carried = material && held
        }
      }
      if (!best || now.ends < best.ends || (now.ends === best.ends && now.span < best.span)) best = now
    }
    if (best!.count) layers = k + 1
    if (best!.ends) loose.push(`layer ${k + 1}: ${best!.ends}`)
    longest = Math.max(longest, best!.span)
  }
  return { loose, longest, layers }
}
