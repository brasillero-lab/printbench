import type { CrossSection, ManifoldToplevel, SimplePolygon, Vec2 } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import type { Box } from "@/shared/text/layout"
import { signedArea } from "@/shared/text/outline"
import { bounds } from "./layout"

export type Segment = [Vec2, Vec2]

const outers = (section: CrossSection): SimplePolygon[] =>
  section.toPolygons().filter((c) => signedArea(c) > 0)

export const pieceCount = (section: CrossSection) => outers(section).length

/** mm. Links this close in length count as equal. */
const TIE = 0.05

/** The loop's corners, plus the point `rise` above the foot of every tall side. */
function landings(loop: SimplePolygon, rise: number): Vec2[] {
  const points = [...loop]
  if (rise > 0)
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const [low, high] = loop[i][1] < loop[j][1] ? [loop[i], loop[j]] : [loop[j], loop[i]]
      const tall = high[1] - low[1]
      if (tall > rise) points.push([low[0] + ((high[0] - low[0]) * rise) / tall, low[1] + rise])
    }
  return points
}

/** The shortest link between two loops up to `limit`. Among equals, the one closest to `level` wins. */
function nearest(a: SimplePolygon, b: SimplePolygon, limit: number, level: number, rise: number) {
  let best: { d: number; off: number; link: Segment } | null = null
  const scan = (points: Vec2[], loop: SimplePolygon, flip: boolean, stride = 1) => {
    const box = bounds([loop])
    for (let k = 0; k < points.length; k += stride) {
      const [px, py] = points[k]
      const reach = Math.hypot(Math.max(0, box.x0 - px, px - box.x1), Math.max(0, box.y0 - py, py - box.y1))
      if (reach >= limit || (best && reach > best.d + TIE)) continue
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const [ax, ay] = loop[j]
        const dx = loop[i][0] - ax
        const dy = loop[i][1] - ay
        const len = dx * dx + dy * dy
        const t = len ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
        const q: Vec2 = [ax + t * dx, ay + t * dy]
        const d = Math.hypot(px - q[0], py - q[1])
        if (d >= limit || (best && d > best.d + TIE)) continue
        const off = Math.abs((py + q[1]) / 2 - level)
        if (!best || d < best.d - TIE || off < best.off) best = { d, off, link: flip ? [q, [px, py]] : [[px, py], q] }
      }
    }
  }
  // A sparse first pass gives a bound that rules out most points of the full one.
  scan(a, b, false, 16)
  scan(landings(a, rise), b, false)
  scan(landings(b, rise), a, true)
  return best as { d: number; link: Segment } | null
}

const within = ([x, y]: Vec2, loop: SimplePolygon) => {
  let odd = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [[ax, ay], [bx, by]] = [loop[j], loop[i]]
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) odd = !odd
  }
  return odd
}

const side = (a: Vec2, b: Vec2, p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0

/** One loop crosses the other or lies inside it. */
export const loopsMeet = (a: SimplePolygon, b: SimplePolygon): boolean =>
  within(a[0], b) ||
  within(b[0], a) ||
  a.some((p, i) => {
    const q = a.at(i - 1)!
    return b.some((u, k) => {
      const v = b.at(k - 1)!
      return side(p, q, u) !== side(p, q, v) && side(u, v, p) !== side(u, v, q)
    })
  })

/**
 * The shortest set of straight links that ties every loop into one. Where straight sides leave a choice, a bar of that
 * `width` rests on the baseline. Loops that already `meet` need no link.
 */
export function linkLoops(loops: readonly SimplePolygon[], width: number, meet?: (a: SimplePolygon, b: SimplePolygon) => boolean): Segment[] {
  if (loops.length < 2) return []
  const boxes = loops.map((l) => bounds([l]))
  const apart = (i: number, j: number) => {
    const [a, b] = [boxes[i], boxes[j]]
    return Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1))
  }
  const links: Segment[] = []
  // Each open loop keeps its best link so far and the joined loops that may still be closer, by the gap between boxes.
  const open = new Map(loops.map((_, i) => [i, { d: Infinity, link: null as Segment | null, maybe: [] as { from: number; gap: number }[] }]))
  let at = 0
  open.delete(at)
  while (open.size) {
    for (const [j, best] of open) {
      const gap = apart(at, j)
      if (gap < best.d) best.maybe.push({ from: at, gap })
    }
    // Measuring a pair is slow, so only the closest boxes are measured until a link beats every box.
    for (;;) {
      let next = -1
      let least = Infinity
      let pair = -1
      for (const [j, { d, maybe }] of open) {
        if (d < least) [next, least, pair] = [j, d, -1]
        maybe.forEach(({ gap }, k) => {
          if (gap < d && gap <= least) [next, least, pair] = [j, gap, k]
        })
      }
      const best = open.get(next)!
      if (pair < 0) {
        at = next
        open.delete(at)
        if (best.link) links.push(best.link)
        break
      }
      const [{ from, gap }] = best.maybe.splice(pair, 1)
      if (!gap && meet?.(loops[from], loops[next])) {
        Object.assign(best, { d: 0, link: null })
        continue
      }
      const level = Math.max(boxes[from].y0, boxes[next].y0) + width / 2
      const found = nearest(loops[from], loops[next], best.d, level, width / 2)
      if (found) Object.assign(best, found)
    }
  }
  return links
}

/** Ties every separate piece of the section, as `linkLoops` does. */
export const linkPieces = (section: CrossSection, width: number): Segment[] => linkLoops(outers(section), width)

/** Lines hang on their neighbour near both ends, or a long line would swing on a single bar. */
export function linkLines(
  lines: readonly CrossSection[],
  width: number,
  s: Scope
): Segment[] {
  return lines.slice(1).flatMap((lower, i) => {
    const upper = lines[i]
    const [a, b] = [upper.bounds(), lower.bounds()]
    const x0 = Math.max(a.min[0], b.min[0])
    const x1 = Math.min(a.max[0], b.max[0])
    const third = (x1 - x0) / 3
    if (third < width) return []
    return [x0, x1 - third].flatMap((from) => {
      const strip = [[[from, b.min[1]], [from + third, b.min[1]], [from + third, a.max[1]], [from, a.max[1]]]] as SimplePolygon[]
      const [up, down] = [upper, lower].map((line) => outers(s.own(line.intersect(strip))))
      const links = up.flatMap((p) => down.flatMap((q) => nearest(p, q, Infinity, 0, 0) ?? []))
      return links.length ? [links.reduce((a, b) => (b.d < a.d ? b : a)).link] : []
    })
  })
}

/** Rectangles between neighbouring lines, from the middle of one to the middle of the other, where both have text. */
export const lineBands = (lines: readonly Box[]): Box[] =>
  lines.slice(1).flatMap((b, i) => {
    const a = lines[i]
    const band = { x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), y0: (b.y0 + b.y1) / 2, y1: (a.y0 + a.y1) / 2 }
    return band.x1 > band.x0 && band.y1 > band.y0 ? [band] : []
  })

/** mm. A thinner bar between two words would snap. */
const MIN_BAR = 4
/** mm: width of the bars that tie a plate that follows the letters. */
export const plateBar = (margin: number) => Math.max(MIN_BAR, 2 * margin)
/** Over a smaller gap the margins of the two sides already meet, as wide as the thinnest bar. */
export const needsBar = (gap: number, margin: number) => gap > 2 * Math.sqrt(Math.max(0, margin ** 2 - (MIN_BAR / 2) ** 2))

/** Fills the bands between lines. */
export function fillLines(
  wasm: ManifoldToplevel,
  section: CrossSection,
  lines: readonly CrossSection[],
  s: Scope
): CrossSection {
  const boxes = lines.map((line) => {
    const { min, max } = line.bounds()
    return { x0: min[0], y0: min[1], x1: max[0], y1: max[1] }
  })
  const bands = lineBands(boxes).map(({ x0, y0, x1, y1 }) =>
    s.own(new wasm.CrossSection([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]))
  )
  return bands.length ? s.own(wasm.CrossSection.union([section, ...bands])) : section
}

export const disc = ([cx, cy]: readonly [number, number], r: number, segments: number): Vec2[] =>
  Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })

/** Each link as a bar with round ends that reach half its width into both pieces. */
export function drawLinks(
  wasm: ManifoldToplevel,
  section: CrossSection,
  links: readonly Segment[],
  width: number,
  segments: number,
  s: Scope
): CrossSection {
  if (!links.length) return section
  const bars = links.map(([a, b]) => {
    const points = [a, b].flatMap((end) => disc(end, width / 2, segments))
    return s.own(wasm.CrossSection.hull([[points]]))
  })
  return s.own(wasm.CrossSection.union([section, ...bars]))
}
