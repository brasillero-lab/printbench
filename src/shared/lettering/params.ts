import type { BedArea } from "@/shared/bed/bedArea"
import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { FONT_LABELS } from "@/shared/text/fonts"
import type { Box } from "@/shared/text/layout"
import { cornerRoom, layText, letterCount, missingLetters, textLines, type TextSettings } from "./layout"

/** Finish of the raised letters. */
export const edges = ["straight", "chamfer", "balloon"] as const
/** Plate behind the letters. */
export const plates = ["contour", "rect"] as const

/** What every part made of text can set. */
export type LetteringSettings = TextSettings & {
  edge: (typeof edges)[number]
  /** mm, as asked for. Narrow strokes take less. */
  chamfer: number
  /** mm added to each side of a stroke. */
  thicken: number
}

/** Arcs that place parts and check limits. */
export const COARSE = { arcStepDeg: 15, chord: 0.1 }
/** The arcs of the file, for sizes that decide whether the part fits the bed. */
export const FINE = { arcStepDeg: 4, chord: 0.02 }

/** mm that raised letters sink into the plate. */
export const SINK = 0.4
/** The preview and the files in colors show the parts in these. */
export const COLORS = { body: "#2f7f7b", letters: "#f0b24a" }

/** Needs the font only when the length is right. */
export function textIssue({ text, font }: TextSettings, most: { letters: number; lines: number }): Message | undefined {
  const count = letterCount(text)
  if (!count) return message("lettering.errors.empty")
  if (count > most.letters) return message("lettering.errors.long", { max: most.letters })
  if (textLines(text).length > most.lines) return message("lettering.errors.lines", { max: most.lines })
  const missing = missingLetters(font, text)
  // No font would help with these.
  const pictures = missing.filter((c) => /(?![©®™])[\p{Extended_Pictographic}\p{Emoji_Presentation}\u20E3]/u.test(c))
  if (pictures.length) return message("lettering.errors.drawing", { chars: pictures.join(" ") })
  if (missing.length) return message("lettering.errors.missing", { count: missing.length, chars: missing.join(" "), font: FONT_LABELS[font] })
}

/** An empty field is NaN, which no range contains. */
export function rangeIssue(key: string, value: number, [min, max]: readonly [number, number, number]): Message | undefined {
  if (value >= min && value <= max) return
  const shares = key === "spacing" || key === "leading"
  return message(shares ? "lettering.errors.percent" : "lettering.errors.range", { min: formatNumber(min), max: formatNumber(max) })
}

/** mm, in half millimetres: rounder corners would leave the first and last letters hanging `inset` mm from the edge. Needs the font. */
export function largestRadius(p: LetteringSettings, plate: Box, inset: number): number {
  const room = cornerRoom(layText(p, COARSE).contours, plate, p.thicken + inset)
  return Math.min(Math.floor(Math.min(plate.x1 - plate.x0, plate.y1 - plate.y0)), Math.floor(2 * room)) / 2
}

/** Lying flat, turned a quarter when only that fits. */
export function placeOnBed({ width, height }: { width: number; height: number }, bed: BedArea) {
  const fits = (w: number, d: number) => w <= bed.bedWidth + 1e-6 && d <= bed.bedDepth + 1e-6
  const flat = fits(width, height)
  const turned = !flat && fits(height, width)
  return { width, height, turned, overflows: !flat && !turned }
}

/** The largest multiple of `step` from `min` to `size` that fits. Undefined when not even `min` does. */
export function largestThatFits(min: number, size: number, step: number, fits: (size: number) => boolean): number | undefined {
  let [low, high] = [Math.round(min / step), Math.ceil(size / step)]
  if (!fits(low * step)) return undefined
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (fits(mid * step)) low = mid
    else high = mid
  }
  return low * step
}
