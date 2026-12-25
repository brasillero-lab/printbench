import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon, Vec2 } from "manifold-3d"

import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { acrossBand, distanceTo, splitEdges } from "./band"

export type Edge = { kind: "straight" } | { kind: "chamfer"; width: number } | { kind: "balloon" }

export interface ReliefQuality {
  /** Contours between the side and the crown of a balloon, more on wide strokes. */
  rings: number
  /** Points per circle on inset corners. */
  segments: number
  /** mm that an inset contour may move to drop points. */
  tolerance: number
}

/** Share of the depth that a balloon may round. The rest stays a straight side. */
const BALLOON_RISE = 0.75

/** Each pass at least halves the edges that are still off. The cap only guards against a corner that never settles. */
const PASSES = 8

/** The deepest inset that leaves material, which is half the widest stroke. */
export function halfStroke(section: CrossSection): number {
  return scoped((s) => {
    // A few hundredths of a millimetre do not change a balloon, and both resolutions get the same one.
    const pieces = s.own(section.simplify(0.05)).decompose().map((c) => s.own(c))
    // Area over perimeter never exceeds the widest inset, and strokes keep the answer close to it.
    const starts = pieces.map((piece) => {
      const perimeter = piece
        .toPolygons()
        .reduce((sum, loop) => sum + loop.reduce((n, [x, y], i) => n + Math.hypot(x - loop.at(i - 1)![0], y - loop.at(i - 1)![1]), 0), 0)
      return { piece, low: piece.area() / perimeter }
    })
    let best = 0
    for (const start of starts.sort((a, b) => b.low - a.low)) {
      const survives = (d: number) => {
        const inset = start.piece.offset(-d, "Miter", 2)
        const left = !inset.isEmpty()
        inset.delete()
        return left
      }
      // Most letters are ruled out by one look at the widest so far.
      if (best && !survives(1.01 * best)) continue
      let low = Math.max(start.low, best)
      let high = 1.5 * low
      while (survives(high)) [low, high] = [high, 1.5 * high]
      for (let i = 0; i < 5; i++) {
        const mid = (low + high) / 2
        if (survives(mid)) low = mid
        else high = mid
      }
      best = low
    }
    return best
  })
}

/** Half the widest stroke of the narrowest piece: an inset up to it leaves some of every letter, dot and accent. */
export function commonHalfStroke(section: CrossSection, s: Scope): number {
  return Math.min(...section.decompose().map((c) => halfStroke(s.own(c))))
}

/** The insets that shape the edge, and the height over the bed at any inset. */
function profile(section: CrossSection, depth: number, edge: Edge, q: ReliefQuality): { insets: number[]; height: (inset: number) => number } {
  // A straight slope needs few contours. The one in between helps where a stroke ends before the full width.
  if (edge.kind === "chamfer") return { insets: [0, edge.width / 2, edge.width], height: (inset) => depth - edge.width + Math.min(edge.width, inset) }
  // Short of the very middle, so that the widest stroke still has a crown at the full height.
  const widest = halfStroke(section)
  const half = widest - 3 * Math.min(q.tolerance, widest / 8)
  const rise = Math.min(half, BALLOON_RISE * depth)
  // A quarter circle in n straight steps is off by 0.31 r / n². Wide strokes get more steps.
  const rings = Math.max(q.rings, Math.ceil(Math.sqrt((0.31 * half) / (4 * q.tolerance))))
  return {
    insets: Array.from({ length: rings + 1 }, (_, i) => half * (1 - Math.cos((Math.PI / 2) * (i / rings)))),
    height: (inset) => depth - rise + rise * Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, inset / half)) ** 2)),
  }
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
 * stroke is too narrow for the next inset, a crest along its middle takes the height of its own half width. `sink`
 * extends the solid below z = 0 to overlap what it stands on.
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
    const { insets, height } = profile(section, depth, edge, q)
    /** mm. A surface closer than this to its true height gets no more points. */
    const slack = 2 * q.tolerance
    const positions: number[] = []
    const indices: number[] = []
    const point = ([x, y]: Vec2, z: number) => {
      positions.push(x, y, z)
      return positions.length / 3 - 1
    }
    const put = (loops: readonly SimplePolygon[], z: number) => loops.map((loop) => loop.map((p) => point(p, z)))
    const reversed = <T,>(loops: T[][]) => loops.map((l) => [...l].reverse())
    // Offsets and triangulation grow faster than the outline, so each letter goes on its own.
    for (const piece of section.decompose().map((c) => s.own(c))) {
      const rings: { loops: SimplePolygon[]; inset: number }[] = []
      for (const inset of insets) {
        const loops = inset ? insetLoops(piece, inset, q, s) : piece.toPolygons()
        if (!loops.length) break
        rings.push({ loops, inset })
      }
      const [{ loops: outline }] = rings
      const floor = put(outline, -sink)
      const flat = floor.flat()
      for (const [a, b, c] of wasm.triangulate(outline)) indices.push(flat[a], flat[c], flat[b])
      const tops = rings.map((r) => put(r.loops, height(r.inset)))
      floor.forEach((loop, l) =>
        loop.forEach((a, i) => {
          const b = loop[(i + 1) % loop.length]
          const c = tops[0][l][(i + 1) % loop.length]
          const d = tops[0][l][i]
          indices.push(a, b, c, a, c, d)
        })
      )
      rings.forEach(({ loops, inset }, k) => {
        const next = rings[k + 1]
        const band = next ? [...loops, ...reversed(next.loops)] : loops
        const ids = (next ? [...tops[k], ...reversed(tops[k + 1])] : tops[k]).flat()
        const points = band.flat()
        const base = height(inset)
        const triangles = wasm.triangulate(band)
        const emit = (done: readonly (readonly number[])[]) => {
          for (const face of done) indices.push(ids[face[0]], ids[face[1]], ids[face[2]])
        }
        // A crown at the full height is flat.
        if (!next && depth - base < slack) return emit(triangles)
        const outer = loops.flat().length
        /** How far inside the outline each point is. */
        const depths = points.map((_, i) => (i < outer ? inset : next.inset))
        const heights = depths.map(height)
        let measure: ReturnType<typeof distanceTo> | undefined
        const away = (p: Vec2, limit: number) => (measure ??= distanceTo(loops))(p, limit)
        const span = (a: number, b: number) => {
          const dx = points[a][0] - points[b][0]
          const dy = points[a][1] - points[b][1]
          return Math.sqrt(dx * dx + dy * dy)
        }
        /** mm: an edge that runs along the stroke instead of straight across the band. */
        const long = Math.max(4 * ((next?.inset ?? 0) - inset), insets[insets.length - 1] / 2)
        const add = (p: Vec2, at: number) => {
          points.push(p)
          depths.push(at)
          heights.push(height(at))
          ids.push(point(p, height(at)))
          return points.length - 1
        }
        const checked = new Set<number>()
        const key = (a: number, b: number) => Math.min(a, b) * 2 ** 24 + Math.max(a, b)
        const may = (a: number, b: number) => {
          if (Math.max(a, b) < first) {
            // Straight across, the band is as fine as the rings.
            if (a < outer !== b < outer ? span(a, b) <= long : height(Math.min(depths[a], depths[b]) + span(a, b) / 2) - Math.min(heights[a], heights[b]) < slack) return false
          }
          return !checked.has(key(a, b))
        }
        /** The worst of a few places along an edge, if it is off. */
        const crest = (a: number, b: number) => {
          checked.add(key(a, b))
          const length = span(a, b)
          const acrossRings = a < first && b < first && a < outer !== b < outer
          let worst = slack
          let found: [Vec2, number] | undefined
          for (const t of length > long ? [0.5, 0.25, 0.75] : [0.5]) {
            const p: Vec2 = [points[a][0] + t * (points[b][0] - points[a][0]), points[a][1] + t * (points[b][1] - points[a][1])]
            const at = inset + away(p, Math.min(depths[a] - inset + t * length, depths[b] - inset + (1 - t) * length))
            // Between two contours, the straight edge under the arc is not an error.
            const flat = acrossRings ? height(depths[a] + t * (depths[b] - depths[a])) : heights[a] + t * (heights[b] - heights[a])
            const off = Math.abs(height(at) - flat)
            if (off > worst) [worst, found] = [off, [p, at]]
          }
          return found && add(...found)
        }
        const first = points.length
        let faces = acrossBand(points, triangles)
        for (let pass = 0; pass < PASSES; pass++) {
          const count = points.length
          let cut = splitEdges(faces, may, crest, count)
          // The sides of a long face can be right and its middle wrong.
          cut = cut.flatMap((face) => {
            const [a, b, c] = face
            if (Math.max(a, b, c) >= count || Math.max(span(a, b), span(b, c), span(c, a)) <= long) return [face]
            const p: Vec2 = [(points[a][0] + points[b][0] + points[c][0]) / 3, (points[a][1] + points[b][1] + points[c][1]) / 3]
            const at = inset + away(p, Infinity)
            const flat = height((depths[a] + depths[b] + depths[c]) / 3)
            if (Math.abs(height(at) - flat) < 2 * slack) return [face]
            const m = add(p, at)
            return [[a, b, m], [b, c, m], [c, a, m]]
          })
          if (points.length === count) break
          // Only the faces around the new points can need more.
          const open = (face: readonly number[]) => face.some((v) => v >= count)
          emit(cut.filter((face) => !open(face)))
          faces = acrossBand(points, cut.filter(open))
        }
        emit(faces)
      })
    }
    return rawManifold(
      wasm,
      { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
      "untrusted"
    )
  })
}
