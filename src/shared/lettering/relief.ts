import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon } from "manifold-3d"

import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"

export type Edge = { kind: "straight" } | { kind: "chamfer"; width: number } | { kind: "balloon" }

export interface ReliefQuality {
  /** Contours between the side and the crown. */
  rings: number
  /** Points per circle on inset corners. */
  segments: number
  /** mm that an inset contour may move to drop points. */
  tolerance: number
}

/** Share of the depth that a balloon may round. The rest stays a straight side. */
const BALLOON_RISE = 0.75

/** The deepest inset that leaves material, which is half the widest stroke. */
export function halfStroke(section: CrossSection): number {
  // A few hundredths of a millimetre do not change a balloon, and both resolutions get the same one.
  const outline = section.simplify(0.05)
  // Letters that vanish at one inset are out for every deeper one.
  let left = outline.decompose()
  const survives = (d: number) => {
    const kept: CrossSection[] = []
    const gone: CrossSection[] = []
    for (const piece of left) {
      const inset = piece.offset(-d, "Miter", 2)
      ;(inset.isEmpty() ? gone : kept).push(piece)
      inset.delete()
    }
    if (!kept.length) return false
    for (const piece of gone) piece.delete()
    left = kept
    return true
  }
  // Area over perimeter never exceeds the widest inset, and strokes keep the answer close to it.
  const perimeter = outline
    .toPolygons()
    .reduce((sum, loop) => sum + loop.reduce((n, [x, y], i) => n + Math.hypot(x - loop.at(i - 1)![0], y - loop.at(i - 1)![1]), 0), 0)
  let low = outline.area() / perimeter
  let high = 1.5 * low
  while (survives(high)) [low, high] = [high, 1.5 * high]
  for (let i = 0; i < 5; i++) {
    const mid = (low + high) / 2
    if (survives(mid)) low = mid
    else high = mid
  }
  for (const piece of left) piece.delete()
  outline.delete()
  return low
}

/** Half the widest stroke of the narrowest piece: an inset up to it leaves some of every letter, dot and accent. */
export function commonHalfStroke(section: CrossSection, s: Scope): number {
  return Math.min(...section.decompose().map((c) => halfStroke(s.own(c))))
}

/** Height over the bed at each inset from the outline, from the side up. */
function profile(section: CrossSection, depth: number, edge: Edge, q: ReliefQuality) {
  if (edge.kind === "chamfer") {
    // Steps of a print layer or so, or the crown of a narrowing stroke comes out in visible terraces.
    const steps = Math.min(q.rings, Math.max(2, Math.ceil(edge.width / 0.2)))
    return Array.from({ length: steps + 1 }, (_, i) => ({
      inset: (edge.width * i) / steps,
      z: depth - edge.width + (edge.width * i) / steps,
    }))
  }
  // Short of the very middle, so that the widest stroke still has a crown at the full height.
  const widest = halfStroke(section)
  const half = widest - 3 * Math.min(q.tolerance, widest / 8)
  const rise = Math.min(half, BALLOON_RISE * depth)
  return Array.from({ length: q.rings + 1 }, (_, i) => {
    const a = (Math.PI / 2) * (i / q.rings)
    return { inset: half * (1 - Math.cos(a)), z: depth - rise + rise * Math.sin(a) }
  })
}

/**
 * The outline moved in by `inset`, without the strips it leaves where a stroke is about to vanish. Dropping points can
 * move both sides of such a strip past each other, and its triangles come out flipped.
 */
function insetLoops(piece: CrossSection, inset: number, q: ReliefQuality, s: Scope): SimplePolygon[] {
  const tolerance = Math.min(q.tolerance, inset / 8)
  const core = s.own(piece.offset(-inset - 2 * tolerance, "Round", 2, q.segments))
  return s.own(s.own(core.offset(2 * tolerance, "Miter", 2)).simplify(tolerance)).toPolygons()
}

/**
 * The section standing `depth` tall from z = 0. A shaped edge follows inset contours: each band between two of
 * them is triangulated in plan and lifted to their heights, so the top is a height field over the section. Where a
 * stroke is too narrow for the next inset, the crown stays at the last height it reached. `sink` extends the solid
 * below z = 0 to overlap what it stands on.
 */
export function raise(
  wasm: ManifoldToplevel,
  section: CrossSection,
  depth: number,
  edge: Edge,
  q: ReliefQuality,
  sink = 0
): Manifold {
  return scoped((s: Scope) => {
    if (edge.kind === "straight") return s.own(section.extrude(depth + sink)).translate([0, 0, -sink])
    const levels = profile(section, depth, edge, q)
    const positions: number[] = []
    const indices: number[] = []
    const put = (loops: readonly SimplePolygon[], z: number) =>
      loops.map((loop) =>
        loop.map(([x, y]) => {
          positions.push(x, y, z)
          return positions.length / 3 - 1
        })
      )
    const fill = (loops: SimplePolygon[], ids: number[][], down = false) => {
      const flat = ids.flat()
      for (const [a, b, c] of wasm.triangulate(loops))
        indices.push(flat[a], flat[down ? c : b], flat[down ? b : c])
    }
    const reversed = <T,>(loops: T[][]) => loops.map((l) => [...l].reverse())
    // Offsets and triangulation grow faster than the outline, so each letter goes on its own.
    for (const piece of section.decompose().map((c) => s.own(c))) {
      const rings: { loops: SimplePolygon[]; z: number }[] = []
      for (const { inset, z } of levels) {
        const loops = inset ? insetLoops(piece, inset, q, s) : piece.toPolygons()
        if (!loops.length) break
        rings.push({ loops, z })
      }
      const floor = put(rings[0].loops, -sink)
      const tops = rings.map((r) => put(r.loops, r.z))
      fill(rings[0].loops, floor, true)
      floor.forEach((loop, l) =>
        loop.forEach((a, i) => {
          const b = loop[(i + 1) % loop.length]
          const c = tops[0][l][(i + 1) % loop.length]
          const d = tops[0][l][i]
          indices.push(a, b, c, a, c, d)
        })
      )
      for (let k = 0; k + 1 < rings.length; k++)
        fill([...rings[k].loops, ...reversed(rings[k + 1].loops)], [...tops[k], ...reversed(tops[k + 1])])
      fill(rings[rings.length - 1].loops, tops[tops.length - 1])
    }
    return rawManifold(
      wasm,
      { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
      "untrusted"
    )
  })
}
