import type { Vec2 } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { formatMm, formatNumber } from "@/shared/format"
import { bounds, cornerRoom, layText, letterCount, missingLetters, textLines, type TextSettings } from "@/shared/lettering/layout"
import { lineBands, linkLoops, loopsMeet, type Segment } from "@/shared/lettering/links"
import { message, type Message } from "@/shared/message"
import type { Box } from "@/shared/text/layout"
import { FONT_LABELS } from "@/shared/text/fonts"

export const plates = ["contour", "rect"] as const
export const edges = ["straight", "chamfer", "balloon"] as const
export const sides = ["left", "top", "right"] as const

export const ranges = {
  size: [6, 60, 0.5],
  spacing: [-20, 60, 1],
  leading: [90, 250, 5],
  thicken: [0, 2, 0.1],
  margin: [1, 12, 0.1],
  radius: [0, 40, 0.5],
  plateDepth: [1.2, 8, 0.2],
  bevel: [0, 2, 0.1],
  relief: [0.4, 8, 0.2],
  chamfer: [0.2, 3, 0.1],
  hole: [2.5, 12, 0.1],
  wall: [1.6, 6, 0.1],
  position: [0, 100, 1],
} as const
export type Measure = keyof typeof ranges
export const measures = Object.keys(ranges) as Measure[]

export type Keychain = TextSettings &
  Record<Measure, number> & {
    plate: (typeof plates)[number]
    edge: (typeof edges)[number]
    side: (typeof sides)[number]
  }

/** The hole takes two turns of a common 25 or 30 mm split ring with room to swing. */
export const defaults: Keychain = {
  text: "Maria",
  font: "fredoka",
  size: 14,
  spacing: 0,
  leading: 140,
  align: "center",
  thicken: 0,
  plate: "contour",
  margin: 2.5,
  radius: 4,
  plateDepth: 3,
  bevel: 0.6,
  relief: 2,
  edge: "balloon",
  chamfer: 0.6,
  side: "left",
  position: 50,
  hole: 5,
  wall: 2.5,
}

export const MAX_LETTERS = 40
export const MAX_LINES = 3

/** mm that raised letters sink into the plate. */
export const SINK = 0.4
/** mm of straight side left under the plate's bevel. */
const RIM = 0.6

export type Field = Measure | "text"
export type Issues = Partial<Record<Field, Message>>

export function usedMeasures(p: Keychain): Measure[] {
  return measures.filter((k) => {
    if (k === "leading") return textLines(p.text).length > 1
    if (k === "radius") return p.plate === "rect"
    if (k === "chamfer") return p.edge === "chamfer"
    return true
  })
}

const COARSE = { arcStepDeg: 15, chord: 0.1 }

const grow = (b: Box, d: number): Box => ({ x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d })

/** mm: radius of the blend between the ring and the plate. */
export const BLEND = 1.5

/** mm between the samples of an outline. */
const STEP = 0.25

/** Evenly spaced from -r to r. */
const span = (r: number) => {
  const n = Math.floor(r / STEP)
  return Array.from({ length: 2 * n + 1 }, (_, i) => (i - n) * STEP)
}

/** How far out the centre of a disc of radius `r` stops at `x` when it comes in from outside and meets the points. */
const rest = (points: readonly Vec2[], x: number, r: number) => {
  let max = -Infinity
  for (const [a, out] of points) if (Math.abs(a - x) < r) max = Math.max(max, out + Math.sqrt(r * r - (a - x) ** 2))
  return max
}

/** mm of plate under the ring where it sits across a gap. */
const SEAT = 4

/**
 * How far out the ring's centre goes at `at` along its side, and the piece of plate that it rests on. The backing keeps
 * `keep` around the text and closes over notches, so a disc of radius `roller` rolls over it from outside. The hole
 * rests on the surface that the disc leaves, and the seat fills the plate up to that same surface.
 */
function standoff(contours: readonly Vec2[][], at: number, hole: number, ringWall: number, keep: number, roller: number, along: 0 | 1, outward: 1 | -1): { out: number; seat: Vec2[] } {
  const across = along === 0 ? 1 : 0
  const clear = hole + keep
  // From one wall of the widest gap that the disc rests across to the other.
  const wide = 2 * roller + 2 * STEP
  const cells = Math.ceil((wide + 2 * roller + keep) / STEP)
  /** The outermost point of the text in each cell. */
  const top: (Vec2 | undefined)[] = Array.from({ length: 2 * cells + 1 })
  let far = -Infinity
  const reach = (a: number, out: number) => {
    const cell = Math.round(a / STEP) + cells
    if (cell < 0 || cell > 2 * cells) return
    const best = top[cell]
    if (!best || out > best[1]) top[cell] = [a, out]
    if (Math.abs(a) < clear) far = Math.max(far, out + Math.sqrt(clear * clear - a * a))
  }
  for (const loop of contours)
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const [p, q] = [loop[j], loop[i]]
      // Long straight sides have no points in between.
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / STEP))
      for (let k = 0; k < n; k++) {
        const t = k / n
        reach(p[along] + t * (q[along] - p[along]) - at, outward * (p[across] + t * (q[across] - p[across])))
      }
    }
  const tops = top.filter((q) => q !== undefined)
  const rolled = span(wide + roller).map((x) => ({ x, out: rest(tops, x, keep + roller) }))
  const surface = span(wide)
    .map((x): Vec2 => {
      const low = rolled.map((c) => (Math.abs(c.x - x) <= roller ? c.out - Math.sqrt(roller * roller - (c.x - x) ** 2) : Infinity))
      return [x, Math.min(...low)]
    })
    .filter(([, out]) => Number.isFinite(out))
  const height = ([x, out]: Vec2) => (Math.abs(x) < hole ? out + Math.sqrt(hole * hole - x * x) : -Infinity)
  const contact = surface.reduce((best, q, i) => (height(q) > height(surface[best]) ? i : best), 0)
  const out = Math.max(far, height(surface[contact]))
  // The seat never needs to climb past the hole's centre.
  const shelf = surface.map(([x, y]): Vec2 => [x, Math.min(y, out)])
  const touches = ([x, y]: Vec2) => tops.some(([a, b]) => Math.hypot(a - x, b - y) < keep + 0.1)
  /** Where the seat meets the plate on one side, or undefined when the gap falls away before that. */
  const wall = (step: 1 | -1) => {
    for (let i = contact; shelf[i]?.[1] >= shelf[contact][1] - SEAT; i += step) if (touches(shelf[i])) return i
  }
  const [before, after] = [wall(-1), wall(1)]
  const [first, last] = [before ?? contact, after ?? contact]
  // Held on one side only, the seat thins out until the ring's own wall hides its end.
  const depth = (i: number) => {
    const share = before === undefined ? (i - first) / (last - first) : after === undefined ? (last - i) / (last - first) : 1
    return ringWall + (SEAT - ringWall) * share
  }
  const under = shelf.slice(first, last + 1)
  const ring = [...under, ...under.map(([x, y], i): Vec2 => [x, y - depth(first + i)]).reverse()]
  return {
    out,
    // Resting on the plate itself, the ring needs no seat.
    seat: first === last ? [] : ring.map(([x, y]) => (along === 0 ? [at + x, y] : [outward * y, at + x])),
  }
}

const loopOf = ({ x0, y0, x1, y1 }: Box): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

/** mm. A thinner bar between two words would snap in a pocket. */
const MIN_BAR = 4

/** The bars that keep a plate that follows the letters in one piece, `bar` mm wide. */
function plateBars(p: Keychain, plate: Box) {
  const { contours, lines } = layText(p, COARSE)
  const bar = Math.max(MIN_BAR, 2 * p.margin)
  const loops = [...contours, ...lineBands(lines.map((line) => bounds(line.flat()))).map(loopOf)]
  // Near the top or the bottom of the text, a bar moves in to keep its full width.
  const inside = (y: number) => Math.min(Math.max(y, plate.y0 + bar / 2), plate.y1 - bar / 2)
  const bars = linkLoops(loops, bar, loopsMeet).flatMap(([a, b]) => {
    const gap = Math.hypot(a[0] - b[0], a[1] - b[1]) - 2 * p.thicken
    // Closer letters already meet over that width.
    if (gap <= 2 * Math.sqrt(Math.max(0, p.margin ** 2 - (MIN_BAR / 2) ** 2))) return []
    return [[[a[0], inside(a[1])], [b[0], inside(b[1])]] as Segment]
  })
  return { bar, bars }
}

/**
 * The plate without the ring, the bars inside it, the ring's centre and its seat. In mm, with y = 0 on the last
 * baseline. Needs the font.
 */
export function frame(p: Keychain) {
  // The same arcs as the export, or a large round letter would come closer to the hole than the margin.
  const { contours, lines, box } = layText(p, { arcStepDeg: 4, chord: 0.02 })
  const keep = p.margin + p.thicken
  const plate = grow(box, keep)
  const along = p.side === "top" ? 0 : 1
  const outward = p.side === "left" ? -1 : 1
  const [low, high] = along === 0 ? [plate.x0, plate.x1] : [plate.y0, plate.y1]
  // The hole starts where the plate ends, so the ring never thins the material around a letter.
  const inset = p.plate === "rect" ? Math.min(Math.max(p.radius, p.margin), (high - low) / 2) : p.margin
  /** mm that the ring can move along its side. */
  const travel = high - low - 2 * inset
  const at = low + inset + (travel * p.position) / 100
  // At least as wide as the ring's tab, so that a split ring reaches the hole through what stays open.
  const roller = Math.max(p.hole / 2 + p.wall, p.margin / 2, BLEND)
  const { bar, bars } = p.plate === "rect" ? { bar: 0, bars: [] } : plateBars(p, plate)
  let out: number
  let seat: Vec2[] = []
  if (p.plate === "rect") out = (p.side === "left" ? -plate.x0 : p.side === "right" ? plate.x1 : plate.y1) + p.hole / 2
  else {
    // The space between lines and the bars are backing too, and the hole would end up deep inside them.
    const bands = lineBands(lines.map((line) => bounds(line.flat()))).map(loopOf)
    const extra = Math.max(0, bar / 2 - keep)
    const beams = bars.map(([a, b]): Vec2[] => {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const [nx, ny] = [((a[1] - b[1]) * extra) / length, ((b[0] - a[0]) * extra) / length]
      return [[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]
    })
    // The slack covers the sampling, or a gap at the limit would still close over the hole.
    ;({ out, seat } = standoff([...contours, ...bands, ...beams], at, p.hole / 2, Math.min(p.wall, SEAT), keep, roller + STEP, along, outward))
  }
  const centre: Vec2 = along === 0 ? [at, out] : [outward * out, at]
  return { plate, centre, seat, travel, bar, bars }
}

function textIssue(p: Keychain): Message | undefined {
  const count = letterCount(p.text)
  if (!count) return message("keychain.errors.empty")
  if (count > MAX_LETTERS) return message("keychain.errors.long", { max: MAX_LETTERS })
  if (textLines(p.text).length > MAX_LINES) return message("keychain.errors.lines", { max: MAX_LINES })
}

/** Needs the font. */
export function validate(p: Keychain): Issues {
  const issues: Issues = {}
  const text = textIssue(p)
  if (text) issues.text = text
  else {
    const missing = missingLetters(p.font, p.text)
    if (missing.length)
      issues.text = message("keychain.errors.missing", {
        count: missing.length,
        chars: missing.join(" "),
        font: FONT_LABELS[p.font],
      })
  }
  for (const key of usedMeasures(p)) {
    const [min, max] = ranges[key]
    if (!(p[key] >= min && p[key] <= max))
      issues[key] = message(
        key === "position" ? "keychain.errors.position" : key === "spacing" || key === "leading" ? "keychain.errors.percent" : "keychain.errors.range",
        { min: formatNumber(min), max: formatNumber(max) }
      )
  }
  if (Object.keys(issues).length) return issues
  if (p.edge === "chamfer" && p.chamfer > p.relief - 0.2 + 1e-9)
    issues.chamfer = message("keychain.errors.chamfer", { max: formatMm(Math.max(0, p.relief - 0.2)) })
  // A wider bevel would reach under the letters. The ring's wall is bevelled on both sides and keeps half of it flat.
  const bevel = Math.floor(10 * Math.min(p.margin, p.wall / 4, p.plateDepth - RIM) + 1e-9) / 10
  if (p.bevel > bevel) issues.bevel = message("keychain.errors.bevel", { max: formatMm(bevel) })
  if (p.plate === "rect") {
    const { plate } = frame(p)
    // Rounder corners would leave the first and last letters hanging over the bevel.
    const room = cornerRoom(layText(p, COARSE).contours, plate, p.thicken + p.bevel)
    const max = Math.min(Math.floor(Math.min(plate.x1 - plate.x0, plate.y1 - plate.y0)), Math.floor(2 * room)) / 2
    if (p.radius > max) issues.radius = message("keychain.errors.radius", { max: formatMm(max) })
  }
  return issues
}

/** The box around the plate and the ring. Nothing of the keychain leaves it. */
export function extent({ plate, centre }: ReturnType<typeof frame>, p: Keychain): Box {
  const ring = grow({ x0: centre[0], x1: centre[0], y0: centre[1], y1: centre[1] }, p.hole / 2 + p.wall)
  return bounds([
    [
      [plate.x0, plate.y0],
      [plate.x1, plate.y1],
      [ring.x0, ring.y0],
      [ring.x1, ring.y1],
    ],
  ])
}

/** Needs the font. */
export function dimensions(p: Keychain) {
  const all = extent(frame(p), p)
  return { width: all.x1 - all.x0, height: all.y1 - all.y0, depth: p.plateDepth + p.relief }
}

export function layout(p: Keychain, bed: BedArea) {
  const { width, height } = dimensions(p)
  const fits = (w: number, d: number) => width <= w + 1e-6 && height <= d + 1e-6
  const flat = fits(bed.bedWidth, bed.bedDepth)
  const turned = !flat && fits(bed.bedDepth, bed.bedWidth)
  return { width, height, turned, overflows: !flat && !turned }
}

/** The tallest letters, in half millimetres, whose keychain fits the bed without breaking another rule. Undefined when none does. */
export function largestSize(p: Keychain, bed: BedArea): number | undefined {
  const fits = (halves: number) => !layout({ ...p, size: halves / 2 }, bed).overflows
  let [low, high] = [2 * ranges.size[0], Math.ceil(2 * p.size)] as [number, number]
  if (!fits(low)) return undefined
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (fits(mid)) low = mid
    else high = mid
  }
  const issues = validate({ ...p, size: low / 2 })
  // A shorter text can be too low for the corners, and then no number helps.
  return Object.keys(issues).length ? undefined : low / 2
}
