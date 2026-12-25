import type { Vec2 } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { formatMm, formatNumber } from "@/shared/format"
import { bounds, cornerRoom, layText, letterCount, missingLetters, textLines, type TextSettings } from "@/shared/lettering/layout"
import { lineBands } from "@/shared/lettering/links"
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

const COARSE = { arcStepDeg: 15 }

const grow = (b: Box, d: number): Box => ({ x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d })

/** mm: radius of the blend between the ring and the plate. */
export const BLEND = 1.5

/**
 * How far the ring's centre goes from the text along its side: just enough for the hole to stay `clear` of every
 * outline that it passes. A notch narrower than `room` on both sides would close over the ring, so there the centre
 * goes up to the notch's mouth.
 */
function standoff(contours: readonly Vec2[][], at: number, clear: number, room: number, along: 0 | 1, outward: 1 | -1): number | null {
  const across = along === 0 ? 1 : 0
  let far: number | null = null
  let [before, after] = [-Infinity, -Infinity]
  const reach = (a: number, c: number) => {
    const off = Math.abs(a - at)
    const out = outward * c
    if (off < room) {
      if (a <= at) before = Math.max(before, out)
      if (a >= at) after = Math.max(after, out)
    }
    if (off >= clear) return
    const d = out + Math.sqrt(clear * clear - off * off)
    if (far === null || d > far) far = d
  }
  for (const loop of contours)
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const [p, q] = [loop[j], loop[i]]
      // Long straight sides have no points in between.
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.25))
      for (let k = 0; k < n; k++) {
        const t = k / n
        reach(p[along] + t * (q[along] - p[along]), p[across] + t * (q[across] - p[across]))
      }
    }
  return far === null ? null : Math.max(far, Math.min(before, after))
}

/** The plate without the ring, and the ring's centre. In mm, with y = 0 on the last baseline. Needs the font. */
export function frame(p: Keychain) {
  // The same arcs as the export, or a large round letter would come closer to the hole than the margin.
  const { contours, lines, box } = layText(p, { arcStepDeg: 4 })
  const letters = grow(box, p.thicken)
  const plate = grow(letters, p.margin)
  const along = p.side === "top" ? 0 : 1
  const outward = p.side === "left" ? -1 : 1
  const [low, high] = along === 0 ? [plate.x0, plate.x1] : [plate.y0, plate.y1]
  const edge = p.side === "left" ? -plate.x0 : p.side === "right" ? plate.x1 : plate.y1
  // The hole starts where the plate ends, so the ring never thins the material around a letter.
  const inset = p.plate === "rect" ? Math.min(Math.max(p.radius, p.margin), (high - low) / 2) : p.margin
  /** mm that the ring can move along its side. */
  const travel = high - low - 2 * inset
  const at = low + inset + (travel * p.position) / 100
  // The filled space between lines is backing too: through a gap between words the hole would end up deep inside it.
  const bands = lineBands(lines.map((line) => bounds(line.flat()))).map(({ x0, y0, x1, y1 }): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
  const clear = p.hole / 2 + p.margin + p.thicken
  // The tab, the plate around the letters, and what rounding the plate's notches fills in.
  const room = clear + p.wall + p.margin / 2 + BLEND
  const free = p.plate === "rect" ? null : standoff([...contours, ...bands], at, clear, room, along, outward)
  // Over a gap between words, the ring rests against the edge of the text's box.
  const out = free ?? edge + p.hole / 2
  const centre: Vec2 = along === 0 ? [at, out] : [outward * out, at]
  return { letters, plate, centre, travel }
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
