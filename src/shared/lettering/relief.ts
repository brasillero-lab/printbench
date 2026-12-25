import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon, Vec2 } from "manifold-3d"

import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { acrossBand, distanceTo, splitEdges } from "./band"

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

/** mm. A crest closer than this to its true height gets no more points. */
const CREST = 0.02
/** Each pass halves the distance between the points of a crest. */
const PASSES = 4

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
  if (edge.kind === "chamfer") {
    // Steps of a print layer or so, or the crown of a narrowing stroke comes out in visible terraces.
    const steps = Math.min(q.rings, Math.max(2, Math.ceil(edge.width / 0.2)))
    return {
      insets: Array.from({ length: steps + 1 }, (_, i) => (edge.width * i) / steps),
      height: (inset) => depth - edge.width + Math.min(edge.width, inset),
    }
  }
  // Short of the very middle, so that the widest stroke still has a crown at the full height.
  const widest = halfStroke(section)
  const half = widest - 3 * Math.min(q.tolerance, widest / 8)
  const rise = Math.min(half, BALLOON_RISE * depth)
  return {
    insets: Array.from({ length: q.rings + 1 }, (_, i) => half * (1 - Math.cos((Math.PI / 2) * (i / q.rings)))),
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
        const outer = loops.flat().length
        /** How far inside the outline each point is. */
        const depths = points.map((_, i) => (i < outer ? inset : next.inset))
        const heights = depths.map(height)
        const away = distanceTo(loops)
        /** mm: half an edge, and how far its middle can be from the contour. */
        const half = (a: number, b: number) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]) / 2
        const reach = (a: number, b: number) => Math.min(depths[a], depths[b]) - inset + half(a, b)
        /** The first point of the last pass, if any. Edges between older points were measured before. */
        let fresh: number | undefined
        /** mm: half of an edge that runs along the stroke instead of straight across the band. */
        const long = Math.max(2 * ((next?.inset ?? 0) - inset), insets[insets.length - 1] / 4)
        const may = (a: number, b: number) => {
          if (fresh !== undefined) return Math.max(a, b) >= fresh
          // Straight across, the band is as fine as the rings.
          if (a < outer !== b < outer) return half(a, b) > long
          return height(inset + reach(a, b)) - Math.min(heights[a], heights[b]) >= CREST
        }
        const crest = (a: number, b: number) => {
          const flat = (heights[a] + heights[b]) / 2
          const middle: Vec2 = [(points[a][0] + points[b][0]) / 2, (points[a][1] + points[b][1]) / 2]
          const at = inset + away(middle, reach(a, b))
          const z = height(at)
          // Halfway across a band, the arc stands up to a fifth of the band's height off the straight edge.
          if (Math.abs(z - flat) < Math.max(CREST, 0.3 * Math.abs(heights[a] - heights[b]))) return
          points.push(middle)
          depths.push(at)
          heights.push(z)
          ids.push(point(middle, z))
          return points.length - 1
        }
        const emit = (done: readonly (readonly number[])[]) => {
          for (const face of done) indices.push(ids[face[0]], ids[face[1]], ids[face[2]])
        }
        let faces = acrossBand(points, wasm.triangulate(band))
        for (let pass = 0; pass < PASSES; pass++) {
          const count = points.length
          const cut = splitEdges(faces, may, crest, count)
          if (points.length === count) break
          fresh = count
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
