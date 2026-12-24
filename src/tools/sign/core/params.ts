import type { BedArea } from "@/shared/bed/bedArea"
import { formatMm, formatNumber } from "@/shared/format"
import { bounds, cornerRoom, layText, letterCount, textLines, type TextSettings } from "@/shared/lettering/layout"
import { message, type Message } from "@/shared/message"
import { FONT_LABELS, getFont } from "@/shared/text/fonts"

export const shapes = ["letters", "plate", "stand"] as const
export const joins = ["loose", "joined"] as const
export const plates = ["contour", "rect"] as const
export const edges = ["straight", "chamfer", "balloon"] as const
export const tails = ["show", "hide"] as const
export const mounts = ["none", "screws"] as const
export const screwSizes = ["3", "3.5", "4"] as const

export const ranges = {
  size: [8, 150, 1],
  spacing: [-20, 60, 1],
  leading: [90, 250, 5],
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

export type Sign = TextSettings &
  Record<Measure, number> & {
    shape: (typeof shapes)[number]
    join: (typeof joins)[number]
    plate: (typeof plates)[number]
    edge: (typeof edges)[number]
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

/** mm that raised letters sink into the plate. */
export const SINK = 0.4
/** mm that standing letters sink into their base, so round bottoms get a wide foot. */
export const footing = (p: Sign) => Math.max(0.6, 0.04 * p.size)
export const hasScrews = (p: Sign) => p.shape === "plate" && p.mount === "screws"

/** mm that the letters stand out from their back or from the plate. */
export const height = (p: Sign) => (p.shape === "plate" ? p.relief : p.depth)

export type Field = Measure | "text"
export type Issues = Partial<Record<Field, Message>>

export function usedMeasures(p: Sign): Measure[] {
  const multiline = textLines(p.text).length > 1
  const joined = p.shape === "letters" && p.join === "joined"
  const used: Record<Measure, boolean> = {
    size: true,
    thicken: true,
    depth: p.shape !== "plate",
    relief: p.shape === "plate",
    spacing: !joined,
    leading: multiline,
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
const COARSE = { arcStepDeg: 15 }

/** Extents of the letters in the front view, mm, with y = 0 on the last baseline. Needs the font. */
export function letterBox(p: Sign) {
  const { box } = layText(p, COARSE, p.shape === "letters" && p.join === "joined")
  const t = p.thicken
  return { x0: box.x0 - t, y0: box.y0 - t, x1: box.x1 + t, y1: box.y1 + t }
}

type LetterBox = ReturnType<typeof letterBox>

/** Part of the text hangs below the line: a tail, a cedilla or a whole mark such as _. Round letters only dip a little. */
export function hasTails(p: Sign): boolean {
  const { contours, box } = layText(p, COARSE)
  return (
    box.y0 < -0.1 * p.size ||
    contours.some((loop) => Math.max(...loop.map(([, y]) => y)) + p.thicken < footing(p))
  )
}

/** The line on which the desk base starts, mm. Shown tails rest on it. Hidden ones end inside the base. */
export const restLine = (p: Sign, box: LetterBox) => (p.tails === "show" && hasTails(p) ? Math.min(0, box.y0) : 0)

/** Height of a screw: mid-plate on a rectangle, and beside the line that reaches that end on a contour. */
function screwLine(p: Sign, box: LetterBox, end: "x0" | "x1"): number {
  if (p.plate === "rect") return (box.y0 + box.y1) / 2
  const lines = layText(p, COARSE).lines.map((line) => bounds(line.flat()))
  const out = (b: LetterBox) => (end === "x0" ? -b.x0 : b.x1)
  const line = lines.reduce((a, b) => (out(b) > out(a) + EPS ? b : a))
  return (line.y0 + line.y1) / 2
}

/** Extents of the plate and the screw axes, from the letters' box. */
export function plateFrame(p: Sign, box: ReturnType<typeof letterBox>) {
  const screw = SCREWS[p.screw]
  const reach = screw.head / 2 + SCREW_CLEARANCE
  const side = hasScrews(p) ? Math.max(p.margin, 2 * reach) : p.margin
  const x0 = box.x0 - side
  const x1 = box.x1 + side
  const screws = hasScrews(p)
    ? [[box.x0 - reach, screwLine(p, box, "x0")] as const, [box.x1 + reach, screwLine(p, box, "x1")] as const]
    : []
  return { x0, x1, y0: box.y0 - p.margin, y1: box.y1 + p.margin, screws, reach }
}

/** The text alone, before any layout: it runs without the font. */
function textIssue(p: Sign): Message | undefined {
  const count = letterCount(p.text)
  if (!count) return message("sign.errors.empty")
  if (count > MAX_LETTERS) return message("sign.errors.long", { max: MAX_LETTERS })
  if (textLines(p.text).length > MAX_LINES) return message("sign.errors.lines", { max: MAX_LINES })
}

/** Needs the font. */
export function validate(p: Sign): Issues {
  const issues: Issues = {}
  const text = textIssue(p)
  if (text) issues.text = text
  else {
    const font = getFont(p.font)
    const missing = [...new Set(textLines(p.text).join(""))].filter((c) => c !== " " && !font.hasChar(c))
    if (missing.length)
      issues.text = message("sign.errors.missing", {
        count: missing.length,
        chars: missing.join(" "),
        font: FONT_LABELS[p.font],
      })
  }
  const used = usedMeasures(p)
  for (const key of used) {
    const [min, max] = ranges[key]
    if (!(p[key] >= min && p[key] <= max))
      issues[key] = message(key === "spacing" || key === "leading" ? "sign.errors.percent" : "sign.errors.range", {
        min: formatNumber(min),
        max: formatNumber(max),
      })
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
    if (p.radius > round) issues.radius = message("sign.errors.radius", { max: formatMm(Math.floor(round * 2) / 2) })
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
      // Rounder corners would leave the first and last letters hanging over the edge.
      const room = cornerRoom(layText(p, COARSE).contours, frame, p.thicken + 0.5)
      const max = Math.min(Math.floor(Math.min(tall, frame.x1 - frame.x0)), Math.floor(2 * room)) / 2
      if (p.radius > max) issues.radius = message("sign.errors.radius", { max: formatMm(max) })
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
export function layout(p: Sign, bed: BedArea) {
  const { width, height } = dimensions(p)
  const fits = (w: number, d: number) => w <= bed.bedWidth + 1e-6 && d <= bed.bedDepth + 1e-6
  const flat = fits(width, height)
  const turned = !flat && fits(height, width)
  return { width, height, turned, overflows: !flat && !turned }
}

/** How loose pieces built with `built` mm letters fit the bed one by one, at the size in use now. */
export function piecesOnBed(p: Sign, pieces: readonly (readonly [number, number])[], built: number, bed: BedArea) {
  // How much each piece could still grow, in its better orientation.
  const room = pieces.map(([w, h]) => {
    const fit = (x: number, y: number) => Math.min(bed.bedWidth / x, bed.bedDepth / y)
    return (Math.max(fit(w, h), fit(h, w)) * built) / p.size
  })
  const least = room.indexOf(Math.min(...room))
  const [width, height] = pieces[least].map((v) => (v * p.size) / built)
  return { fits: room[least] >= 1 - EPS, width, height, max: Math.floor(p.size * room[least]) }
}

/** The tallest letters, in whole mm, whose sign fits the bed. Undefined when none does. */
export function largestSize(p: Sign, bed: BedArea): number | undefined {
  const fits = (size: number) => !layout({ ...p, size }, bed).overflows
  let [low, high] = [ranges.size[0], Math.ceil(p.size)] as [number, number]
  if (!fits(low)) return undefined
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (fits(mid)) low = mid
    else high = mid
  }
  return low
}
