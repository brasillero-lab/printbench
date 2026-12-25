import type { BedArea } from "@/shared/bed/bedArea"
import type { Affine } from "@/shared/geometry/stl"
import { packBeds } from "@/shared/grid/pack"
import { formatMm } from "@/shared/format"
import { textLines } from "@/shared/lettering/layout"
import { largestThatFits } from "@/shared/lettering/params"
import { message } from "@/shared/message"
import { extent, frame, layout, MAX_KEYCHAINS, ranges, roundest, validate, type Issues, type Keychain } from "./params"

/** mm between keychains on a bed. */
const GAP = 3

/** Every keychain that the settings make, with the line of the field that it comes from, counted from 1. */
export function items(p: Keychain): { line: number; part: Keychain }[] {
  if (p.batch === "one") return [{ line: 1, part: p }]
  return p.text.split(/\r?\n/).flatMap((row, i) => {
    // Only a slash between spaces breaks a name, so that 1/2 and c/ stay whole.
    const text = row.split(/\s+\/\s+/).join("\n")
    return textLines(text).length ? [{ line: i + 1, part: { ...p, batch: "one" as const, text } }] : []
  })
}

export const keychains = (p: Keychain): Keychain[] => items(p).map(({ part }) => part)

/** The text in one line, as people call the keychain. */
export const nameOf = (p: Keychain) => textLines(p.text).join(" ")

/** Names that come more than once, in the order of the list. */
export function repeated(list: readonly Keychain[]): string[] {
  const names = list.map(nameOf)
  return [...new Set(names.filter((name, i) => names.indexOf(name) !== i))]
}

export interface Place {
  /** From 0. */
  bed: number
  /** From the keychain's own axes to the bed's, whose origin is a corner. */
  transform: Affine
  fits: boolean
}

/** Where each keychain goes, on as few beds as the rows allow. Needs the font. */
export function arrange(list: readonly Keychain[], bed: BedArea): { places: Place[]; beds: number } {
  const boxes = list.map((p) => extent(frame(p), p))
  const packed = packBeds(boxes.map((b) => ({ width: b.x1 - b.x0, depth: b.y1 - b.y0 })), bed.bedWidth, bed.bedDepth, GAP)
  const places = packed.map(({ bed, x, y, rotated, fits }, i): Place => {
    const { x0, y0, y1 } = boxes[i]
    return { bed, fits, transform: rotated ? [0, 1, 0, -1, 0, 0, 0, 0, 1, x + y1, y - x0, 0] : [1, 0, 0, 0, 1, 0, 0, 0, 1, x - x0, y - y0, 0] }
  })
  return { places, beds: Math.max(0, ...places.map((p) => p.bed + 1)) }
}

/** The tallest letters, in half millimetres, at which every keychain of a list fits the bed. Undefined when none does. */
export function largestForAll(list: readonly Keychain[], bed: BedArea): number | undefined {
  // Smaller letters never make a keychain that fits stop fitting.
  const big = list.filter((p) => layout(p, bed).overflows)
  const size = largestThatFits(ranges.size[0], list[0].size, 0.5, (size) => big.every((p) => !layout({ ...p, size }, bed).overflows))
  return size === undefined || list.some((p) => Object.keys(validate({ ...p, size })).length) ? undefined : size
}

/** The same problems of a text, said of one line of a list. */
const ON_LINE = {
  "lettering.errors.long": "keychain.errors.line.long",
  "lettering.errors.lines": "keychain.errors.line.lines",
  "lettering.errors.missing": "keychain.errors.line.missing",
  "lettering.errors.drawing": "keychain.errors.line.drawing",
} as const

/** For everything that the settings make. Needs the font. */
export function check(p: Keychain): Issues {
  if (p.batch === "one") return validate(p)
  const list = items(p)
  if (!list.length) return { text: message("lettering.errors.empty") }
  if (list.length > MAX_KEYCHAINS) return { text: message("keychain.errors.many", { count: list.length, max: MAX_KEYCHAINS }) }
  const issues: Issues = {}
  const written: Keychain[] = []
  for (const { line, part } of list) {
    const { text, ...others } = validate(part)
    if (!text) written.push(part)
    else if (!issues.text) issues.text = { key: ON_LINE[text.key as keyof typeof ON_LINE], values: { ...text.values, line } }
    Object.assign(issues, others)
  }
  if (issues.radius && p.radius <= ranges.radius[1])
    issues.radius = message("lettering.errors.radius", { max: formatMm(Math.min(...written.map(roundest))) })
  return issues
}
