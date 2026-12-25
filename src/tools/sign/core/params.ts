import type { Vec2 } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { formatMm } from "@/shared/format"
import { bounds, layText, lineSizes, textLines } from "@/shared/lettering/layout"
import { COARSE, FINE, largestRadius, largestThatFits, placeOnBed, rangeIssue, textIssue, type LetteringSettings, type plates } from "@/shared/lettering/params"
import { message, type Message } from "@/shared/message"

export const shapes = ["letters", "plate", "stand"] as const
export const joins = ["loose", "joined"] as const
export const tails = ["show", "hide"] as const
export const mounts = ["none", "screws"] as const
export const screwSizes = ["3", "3.5", "4"] as const

export const ranges = {
  size: [8, 150, 1],
  spacing: [-20, 60, 1],
  leading: [90, 250, 5],
  line1: [20, 100, 1],
  line2: [20, 100, 1],
  line3: [20, 100, 1],
  line4: [20, 100, 1],
  thicken: [0, 3, 0.1],
  depth: [0.6, 40, 0.2],
  relief: [0.4, 20, 0.2],
  chamfer: [0.2, 5, 0.1],
  link: [1, 12, 0.5],
  plateDepth: [1.2, 12, 0.2],
  margin: [1, 30, 0.5],
  radius: [0, 60, 0.5],
  baseHeight: [4, 40, 0.5],
  baseDepth: [8, 80, 1],
  baseMargin: [0, 40, 1],
} as const
export type Measure = keyof typeof ranges
export const measures = Object.keys(ranges) as Measure[]

export type Sign = LetteringSettings &
  Record<Measure, number> & {
    shape: (typeof shapes)[number]
    join: (typeof joins)[number]
    plate: (typeof plates)[number]
    tails: (typeof tails)[number]
    mount: (typeof mounts)[number]
    screw: (typeof screwSizes)[number]
  }

export const defaults: Sign = {
  text: "Marina",
  font: "pacifico",
  size: 40,
  spacing: 0,
  leading: 150,
  line1: 100,
  line2: 100,
  line3: 100,
  line4: 100,
  align: "center",
  thicken: 0,
  depth: 12,
  relief: 3,
  edge: "straight",
  chamfer: 1,
  shape: "stand",
  join: "joined",
  link: 3,
  tails: "show",
  plate: "contour",
  plateDepth: 4,
  margin: 5,
  radius: 6,
  mount: "none",
  screw: "4",
  baseHeight: 10,
  baseDepth: 28,
  baseMargin: 8,
}

export const MAX_LETTERS = 60
export const MAX_LINES = 4

/**
 * Bores follow the medium clearance series. Each recess takes the widest countersunk head sold for that size, so a
 * smaller head only sinks a little deeper. `plate` leaves 1.2 mm under the recess, a design choice still to print.
 */
export const SCREWS = {
  "3": { bore: 3.4, head: 6, plate: 3 },
  "3.5": { bore: 3.9, head: 7.3, plate: 3.4 },
  "4": { bore: 4.5, head: 8.4, plate: 3.8 },
} as const
/** mm of straight wall above the 90° cone, for the flat rim that countersunk heads have. */
export const RECESS_RIM = 0.5
/** mm from the recess to the plate's edge and to the letters. */
export const SCREW_CLEARANCE = 2

/** mm: the letters that stand on the base are those of the last line. */
const lastSize = (p: Sign) => lineSizes(p).at(-1) ?? p.size

/** mm that standing letters sink into their base, so round bottoms get a wide foot. */
export const footing = (p: Sign) => Math.max(0.6, 0.04 * lastSize(p))
export const hasScrews = (p: Sign) => p.shape === "plate" && p.mount === "screws"

/** mm that the letters stand out from their back or from the plate. */
export const height = (p: Sign) => (p.shape === "plate" ? p.relief : p.depth)

export type Field = Measure | "text"
export type Issues = Partial<Record<Field, Message>>

export function usedMeasures(p: Sign): Measure[] {
  const lines = textLines(p.text).length
  const multiline = lines > 1
  const joined = p.shape === "letters" && p.join === "joined"
  const used: Record<Measure, boolean> = {
    size: true,
    thicken: true,
    depth: p.shape !== "plate",
    relief: p.shape === "plate",
    spacing: !joined,
    leading: multiline,
    line1: multiline,
    line2: multiline,
    line3: lines > 2,
    line4: lines > 3,
    chamfer: p.edge === "chamfer",
    link: joined || p.shape === "stand",
    plateDepth: p.shape === "plate",
    margin: p.shape === "plate",
    radius: (p.shape === "plate" && p.plate === "rect") || p.shape === "stand",
    baseHeight: p.shape === "stand",
    baseDepth: p.shape === "stand",
    baseMargin: p.shape === "stand",
  }
  return measures.filter((k) => used[k])
}

/** Float noise in sums of tenths, not a tolerance. */
const EPS = 1e-9

/** Extents of the letters in the front view, mm, with y = 0 on the last baseline. Needs the font. */
export function letterBox(p: Sign) {
  const { box } = layText(p, FINE, p.shape === "letters" && p.join === "joined")
  const t = p.thicken
  return { x0: box.x0 - t, y0: box.y0 - t, x1: box.x1 + t, y1: box.y1 + t }
}

type LetterBox = ReturnType<typeof letterBox>

/** Part of the text hangs below the line: a tail, a cedilla or a whole mark such as _. Round letters only dip a little. */
export function hasTails(p: Sign): boolean {
  const { contours, box } = layText(p, COARSE)
  return (
    box.y0 < -0.1 * lastSize(p) ||
    contours.some((loop) => Math.max(...loop.map(([, y]) => y)) + p.thicken < footing(p))
  )
}

/** The line on which the desk base starts, mm. Shown tails rest on it. Hidden ones end inside the base. */
export const restLine = (p: Sign, box: LetterBox) => (p.tails === "show" && hasTails(p) ? Math.min(0, box.y0) : 0)

/**
 * Height of both screws, so the sign hangs level: half way up the plate. On a contour that goes in too far there, as
 * beside a short middle line, they would hang on long arms, so they go beside the widest line.
 */
function screwHeight(p: Sign, box: LetterBox, reach: number): number {
  const middle = (box.y0 + box.y1) / 2
  if (p.plate === "rect") return middle
  // From the top.
  const lines = layText(p, COARSE).lines.map((line) => bounds(line.flat()))
  // An ear beside the corner of a line still overlaps its margin by half.
  const near = lines.filter((l) => Math.abs(middle - (l.y0 + l.y1) / 2) < (l.y1 - l.y0) / 2 + p.margin + reach / 2)
  const above = lines.findLastIndex((l) => l.y0 >= middle)
  const around = above >= 0 && above + 1 < lines.length ? [lines[above], lines[above + 1]] : []
  // Between two lines, the plate is as wide as the shorter one.
  const x0 = Math.min(...near.map((l) => l.x0), Math.max(...around.map((l) => l.x0), around.length ? -Infinity : Infinity))
  const x1 = Math.max(...near.map((l) => l.x1), Math.min(...around.map((l) => l.x1), around.length ? Infinity : -Infinity))
  if (x0 - box.x0 <= 2 * reach && box.x1 - x1 <= 2 * reach) return middle
  const widest = lines.reduce((a, b) => (b.x1 - b.x0 > a.x1 - a.x0 + EPS ? b : a))
  return (widest.y0 + widest.y1) / 2
}

/** Extents of the plate and the screw axes, from the letters' box. */
export function plateFrame(p: Sign, box: ReturnType<typeof letterBox>) {
  const reach = SCREWS[p.screw].head / 2 + SCREW_CLEARANCE
  const side = hasScrews(p) ? Math.max(p.margin, 2 * reach) : p.margin
  const y = hasScrews(p) ? screwHeight(p, box, reach) : 0
  const screws: Vec2[] = hasScrews(p) ? [[box.x0 - reach, y], [box.x1 + reach, y]] : []
  return { x0: box.x0 - side, x1: box.x1 + side, y0: box.y0 - p.margin, y1: box.y1 + p.margin, screws, reach }
}

/** Needs the font. */
export function validate(p: Sign): Issues {
  const issues: Issues = {}
  const text = textIssue(p, { letters: MAX_LETTERS, lines: MAX_LINES })
  if (text) issues.text = text
  for (const key of usedMeasures(p)) {
    const issue = rangeIssue(key, p[key], ranges[key])
    if (issue) issues[key] = issue
  }
  // The rest reads the laid text, which a wrong size or character would make meaningless.
  if (Object.keys(issues).length) return issues
  if (p.edge === "chamfer" && p.chamfer > height(p) - 0.2 + EPS)
    issues.chamfer = message("sign.errors.chamfer", { max: formatMm(height(p) - 0.2) })
  const box = letterBox(p)
  if (p.shape === "stand") {
    if (restLine(p, box) === 0 && box.y1 < 2 * footing(p)) issues.text = message("sign.errors.sunk")
    if (p.baseDepth < p.depth) issues.baseDepth = message("sign.errors.baseDepth", { min: formatMm(p.depth) })
    const round = Math.min(p.baseDepth, (box.x1 - box.x0) / 2 + p.baseMargin)
    if (p.radius > round) issues.radius = message("lettering.errors.radius", { max: formatMm(Math.floor(round * 2) / 2) })
  }
  if (p.shape === "plate") {
    const screw = SCREWS[p.screw]
    if (hasScrews(p) && p.plateDepth < screw.plate)
      issues.plateDepth = message("sign.errors.screwDepth", { min: formatMm(screw.plate) })
    if (p.plate === "rect") {
      const frame = plateFrame(p, box)
      const tall = frame.y1 - frame.y0
      if (hasScrews(p) && tall < 2 * frame.reach)
        issues.margin = message("sign.errors.screwMargin", {
          min: formatMm(Math.ceil(2 * frame.reach - (box.y1 - box.y0)) / 2),
        })
      const max = largestRadius(p, frame, 0.5)
      if (p.radius > max) issues.radius = message("lettering.errors.radius", { max: formatMm(max) })
    }
  }
  return issues
}

/** Width, height and depth of the part as it is seen from the front. Needs the font. */
export function dimensions(p: Sign) {
  const box = letterBox(p)
  if (p.shape === "stand")
    return { width: box.x1 - box.x0 + 2 * p.baseMargin, height: Math.max(box.y1, footing(p)) - restLine(p, box) + p.baseHeight, depth: p.baseDepth }
  if (p.shape === "letters") return { width: box.x1 - box.x0, height: box.y1 - box.y0, depth: p.depth }
  const f = plateFrame(p, box)
  // A screw ear can stand taller than a short word.
  const ears = f.screws.map(([, y]) => y)
  const y0 = Math.min(f.y0, ...ears.map((y) => y - f.reach))
  const y1 = Math.max(f.y1, ...ears.map((y) => y + f.reach))
  return { width: f.x1 - f.x0, height: y1 - y0, depth: p.plateDepth + p.relief }
}

/** Every shape prints on its back. */
export const layout = (p: Sign, bed: BedArea) => placeOnBed(dimensions(p), bed)

/** The tallest letters, in whole mm, whose sign fits the bed without breaking another rule. Undefined when none does. */
export function largestSize(p: Sign, bed: BedArea): number | undefined {
  const size = largestThatFits(ranges.size[0], p.size, 1, (size) => !layout({ ...p, size }, bed).overflows)
  // A shorter text can be too low for the corners or the screws, and then no number helps.
  return size === undefined || Object.keys(validate({ ...p, size })).length ? undefined : size
}
