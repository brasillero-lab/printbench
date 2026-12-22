import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped, type Scope } from "@/shared/geometry/scope"

/** A bridge laid in one layer: straight lines at `angle` (degrees), none longer than `span` (mm). */
export interface BridgeLayer {
  angle: number
  span: number
  /** What is still open after this layer, holes included. */
  open: Vec2[][]
}

const ANGLES = [0, 45, 90, 135]
const MAX_LAYERS = 4
/** mm. Three printed lines, for a strip whose free edge carries the next layer. */
const MIN_BEAM = 1.3
/** mm. One printed line, for the last layer or when holes sit closer than MIN_BEAM. */
const MIN_STRIP = 0.4
/** mm. Each bridge reaches this far under the hole's edge, so the hole crosses it instead of touching it. */
const CUT_IN = 0.05
/** mm. Bridges overlap the material that carries them, so no sliver stays between the two. */
const ANCHOR = 0.01

/** mm. Each step stands this far inside the one below, so their walls never coincide and tear the mesh. */
const INSET = 0.01

interface Strip {
  y0: number
  y1: number
  /** Ends at y0 and at y1. */
  a: [number, number]
  b: [number, number]
}

const rotate = (loops: readonly Vec2[][], degrees: number): Vec2[][] => {
  const c = Math.cos((degrees * Math.PI) / 180)
  const s = Math.sin((degrees * Math.PI) / 180)
  return loops.map((loop) => loop.map(([x, y]): Vec2 => [c * x - s * y, s * x + c * y]))
}

/** Where the horizontal line at y crosses the edges, as functions of y, from left to right. */
function crossings(loops: readonly Vec2[][], y: number): ((v: number) => number)[] {
  const out: { x: number; at: (v: number) => number }[] = []
  for (const loop of loops) {
    loop.forEach((p, i) => {
      const q = loop[(i + 1) % loop.length]
      if (p[1] > y === q[1] > y) return
      const at = (v: number) => p[0] + ((v - p[1]) * (q[0] - p[0])) / (q[1] - p[1])
      out.push({ x: at(y), at })
    })
  }
  return out.sort((a, b) => a.x - b.x).map((c) => c.at)
}

/** Horizontal lines across the opening that miss every hole and stay within `limit`, grouped into connected strips. */
function strips(open: readonly Vec2[][], holes: readonly Vec2[][], limit: number, minWidth: number): Strip[][] {
  const bounds = holes.map((h) => {
    const ys = h.map((p) => p[1])
    return [Math.min(...ys) + CUT_IN, Math.max(...ys) - CUT_IN]
  })
  const levels = [...open.flat().map((p) => p[1]), ...bounds.flat()].sort((a, b) => a - b)
  const groups: Strip[][] = []
  for (let i = 1; i < levels.length; i++) {
    const [y0, y1] = [levels[i - 1], levels[i]]
    if (y1 - y0 < 1e-6) continue
    const mid = (y0 + y1) / 2
    const edges = crossings(open, mid)
    for (let k = 0; k + 1 < edges.length; k += 2) {
      const [left, right] = [edges[k], edges[k + 1]]
      const hit = holes.some((h, j) => {
        if (mid <= bounds[j][0] || mid >= bounds[j][1]) return false
        const [l, r] = crossings([h], mid)
        return l(mid) < right(mid) && r(mid) > left(mid)
      })
      if (hit) continue
      const l0 = right(y0) - left(y0)
      const l1 = right(y1) - left(y1)
      if (Math.min(l0, l1) > limit) continue
      const cut = y0 + ((limit - l0) / (l1 - l0)) * (y1 - y0)
      const from = l0 > limit ? cut : y0
      const to = l1 > limit ? cut : y1
      const strip: Strip = { y0: from, y1: to, a: [left(from), right(from)], b: [left(to), right(to)] }
      const below = groups.find((g) => {
        const last = g[g.length - 1]
        return Math.abs(last.y1 - from) < 1e-6 && last.b[0] < strip.a[1] && last.b[1] > strip.a[0]
      })
      if (below) below.push(strip)
      else groups.push([strip])
    }
  }
  return groups.filter((g) => g[g.length - 1].y1 - g[0].y0 >= minWidth)
}

const area = (loops: readonly Vec2[][]) =>
  loops.reduce((sum, loop) => sum + loop.reduce((a, [x, y], i) => a + x * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * y, 0) / 2, 0)

/** What stays open once every hole has a straight bridge on each side. */
function boxedArea(wasm: ManifoldToplevel, ceiling: Vec2[], holes: readonly Vec2[][]): number {
  if (!holes.length) return 0
  return scoped((s) => {
    const whole = s.own(new wasm.CrossSection([ceiling]))
    const areas = [0, 45].map((angle) => {
      const boxes = rotate(holes, -angle).map((h): Vec2[] => {
        const [x, y] = [0, 1].map((axis) => h.map((p) => p[axis]))
        const [x0, x1, y0, y1] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]
        return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
      })
      return s.own(whole.intersect(s.own(new wasm.CrossSection(rotate(boxes, angle), "NonZero")))).area()
    })
    return Math.min(...areas)
  })
}

function lay(wasm: ManifoldToplevel, open: Vec2[][], holes: readonly Vec2[][], angle: number, limit: number, minWidth: number): BridgeLayer | null {
  const groups = strips(rotate(open, -angle), rotate(holes, -angle), limit, minWidth)
  if (!groups.length) return null
  const span = Math.max(...groups.flat().flatMap((s) => [s.a[1] - s.a[0], s.b[1] - s.b[0]]))
  const laid = groups.flat().map((s): Vec2[] => [
    [s.a[0] - ANCHOR, s.y0],
    [s.a[1] + ANCHOR, s.y0],
    [s.b[1] + ANCHOR, s.y1],
    [s.b[0] - ANCHOR, s.y1],
  ])
  return scoped((s) => {
    const before = s.own(new wasm.CrossSection(open))
    const bridges = s.own(new wasm.CrossSection(rotate(laid, angle), "NonZero"))
    const after: CrossSection = s.own(s.own(before.subtract(bridges)).simplify(1e-4))
    return { angle, span, open: after.toPolygons() }
  })
}

/**
 * Closes a flat ceiling around its holes, layer by layer, with bridges that always end on material below.
 * Short bridges go first and carry the next ones, which keeps every span near the shortest the holes allow.
 */
export function planBridges(wasm: ManifoldToplevel, ceiling: Vec2[], holes: readonly Vec2[][]): BridgeLayer[] {
  const target = boxedArea(wasm, ceiling, holes)
  if (!target) return []
  const done = target * 1.02
  const width = 2 * Math.max(...ceiling.map(([x, y]) => Math.hypot(x, y)))
  // Prefer wide beams that carry the next layer; fall back to single-line strips only when holes sit closer than MIN_BEAM.
  for (const minBeam of [MIN_BEAM, MIN_STRIP]) {
    for (let limit = width / 2; limit <= width + 1; limit += width / 40) {
      let best: BridgeLayer[] | null = null
      // Bridges on separate corners reach the same opening in any order.
      const seen = new Map<string, number>()
      const search = (open: Vec2[][], layers: BridgeLayer[]) => {
        if (area(open) <= done) {
          if (!best || layers.length < best.length) best = layers
          return
        }
        if (layers.length >= Math.min(MAX_LAYERS, best ? best.length - 1 : MAX_LAYERS)) return
        const key = open.flat().map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).sort().join(" ")
        if ((seen.get(key) ?? Infinity) <= layers.length) return
        seen.set(key, layers.length)
        for (const angle of ANGLES) {
          if (angle === layers.at(-1)?.angle) continue
          const last = lay(wasm, open, holes, angle, limit, MIN_STRIP)
          const next = last && area(last.open) > done && minBeam > MIN_STRIP ? lay(wasm, open, holes, angle, limit, minBeam) : last
          if (next) search(next.open, [...layers, next])
        }
      }
      search([ceiling], [])
      if (best) return best
    }
  }
  return []
}

/** Cutters for the steps above a ceiling at `z`. A step at least one printed layer high is never skipped by the slicer. Empty without a plan. Owned by `s`. */
export function bridgeSteps(wasm: ManifoldToplevel, ceiling: Vec2[], holes: readonly Vec2[][], z: number, height: number, s: Scope): Manifold[] {
  // Starts inside the space below, so the two never share a face.
  const start = z - height / 2
  return planBridges(wasm, ceiling, holes).flatMap(({ open }, i) => {
    if (!open.length) return []
    const section = s.own(s.own(new wasm.CrossSection(open)).offset(-INSET * (i + 1), "Miter"))
    if (section.isEmpty()) return []
    return [s.own(s.own(section.extrude(z + (i + 1) * height - start)).translate([0, 0, start]))]
  })
}
