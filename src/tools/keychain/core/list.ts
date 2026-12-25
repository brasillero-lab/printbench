import type { BedArea } from "@/shared/bed/bedArea"
import type { Affine } from "@/shared/geometry/stl"
import { packBeds } from "@/shared/grid/pack"
import { formatCount, formatMm } from "@/shared/format"
import { textLines } from "@/shared/lettering/layout"
import { largestThatFits, placeOnBed } from "@/shared/lettering/params"
import { message } from "@/shared/message"
import type { Box } from "@/shared/text/layout"
import { extent, frame, MAX_KEYCHAINS, MAX_LINES, ranges, roundest, validate, type Issues, type Keychain } from "./params"

/** mm between keychains on a bed. */
const GAP = 3
/** mm of free bed around the keychains, for a brim or a skirt. */
const BORDER = 5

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

/** The ring of each keychain takes about 2 ms to place, and an edit of a long list changes one line. */
const boxes = new Map<string, Box>()
function boxOf(p: Keychain): Box {
  const key = JSON.stringify(p)
  let box = boxes.get(key)
  if (!box) {
    box = extent(frame(p), p)
    // Room for the sizes that a search tries.
    if (boxes.size >= 20 * MAX_KEYCHAINS) boxes.clear()
    boxes.set(key, box)
  }
  return box
}

export interface Bed {
  count: number
  /** The first keychain that only fits without the border on one of the sides, or on both. */
  tight?: number
}

/** The border on each side of the bed, from the one that everything should have. */
const BORDERS = [[BORDER, BORDER], [0, BORDER], [BORDER, 0], [0, 0]] as const

const inside = (bed: BedArea, [x, y]: readonly [number, number]): BedArea => ({ bedWidth: bed.bedWidth - 2 * x, bedDepth: bed.bedDepth - 2 * y })

/**
 * Where each keychain goes, on few beds, with the pieces of each bed in its middle. A bed gives up the border only on
 * the side where a keychain needs it, and takes others beside that one. Needs the font.
 */
export function arrange(list: readonly Keychain[], bed: BedArea): { places: Place[]; beds: Bed[] } {
  const boxes = list.map(boxOf)
  const sizes = boxes.map((b) => ({ width: b.x1 - b.x0, depth: b.y1 - b.y0 }))
  const fits = (i: number, area: BedArea) => !placeOnBed({ width: sizes[i].width, height: sizes[i].depth }, area).overflows
  const places: Place[] = new Array(list.length)
  const beds: Bed[] = []
  let left = list.map((_, i) => i)
  /** Packs what is left and keeps the beds that `keep` accepts. */
  const fill = (area: BedArea, keep: (here: number[]) => Omit<Bed, "count"> | undefined) => {
    const packed = packBeds(left.map((i) => sizes[i]), area.bedWidth, area.bedDepth, GAP)
    const last = Math.max(-1, ...packed.map((at) => at.bed))
    for (let b = 0; b <= last; b++) {
      const group = left.flatMap((i, k) => (packed[k].bed === b ? [{ i, at: packed[k] }] : []))
      const kept = keep(group.map(({ i }) => i))
      if (!kept) continue
      const placed = group.map(({ i, at }) => ({ i, at, w: at.rotated ? sizes[i].depth : sizes[i].width, d: at.rotated ? sizes[i].width : sizes[i].depth }))
      // The first row starts at 0, and so does every other one.
      const dx = (bed.bedWidth - Math.max(...placed.map(({ at, w }) => at.x + w))) / 2
      const dy = (bed.bedDepth - Math.max(...placed.map(({ at, d }) => at.y + d))) / 2
      for (const { i, at } of placed) {
        const { x0, y0, y1 } = boxes[i]
        const [x, y] = [at.x + dx, at.y + dy]
        places[i] = { bed: beds.length, fits: at.fits, transform: at.rotated ? [0, 1, 0, -1, 0, 0, 0, 0, 1, x + y1, y - x0, 0] : [1, 0, 0, 0, 1, 0, 0, 0, 1, x - x0, y - y0, 0] }
      }
      beds.push({ count: group.length, ...kept })
    }
    left = left.filter((i) => !places[i])
  }
  const roomy = inside(bed, BORDERS[0])
  for (const border of BORDERS.slice(1)) {
    const area = inside(bed, border)
    const needs = (i: number) => !fits(i, roomy) && fits(i, area)
    if (left.some(needs)) fill(area, (here) => (here.some(needs) ? { tight: here.find(needs) } : undefined))
  }
  fill(roomy, () => ({}))
  return { places, beds }
}

const overflows = (p: Keychain, bed: BedArea) => {
  const { x0, y0, x1, y1 } = boxOf(p)
  return placeOnBed({ width: x1 - x0, height: y1 - y0 }, bed).overflows
}

/** The tallest letters, in half millimetres, at which every keychain of a list fits the bed with its border. Undefined when none does. */
export function largestForAll(list: readonly Keychain[], bed: BedArea): number | undefined {
  // Smaller letters never make a keychain that fits stop fitting.
  const area = inside(bed, BORDERS[0])
  const big = list.filter((p) => overflows(p, area))
  const size = largestThatFits(ranges.size[0], list[0].size, 0.5, (size) => big.every((p) => !overflows({ ...p, size }, area)))
  return size === undefined || list.some((p) => Object.keys(validate({ ...p, size })).length) ? undefined : size
}

/** More beds than this would fill the panel of a phone. */
const MAX_SPLIT = 8

/** How many keychains go on each bed, such as 18 + 6. Undefined when it says nothing new or is too long to read. */
export const splitOf = (beds: readonly { count: number }[]) =>
  beds.length > 1 && beds.length <= MAX_SPLIT && beds.some(({ count }) => count > 1) ? beds.map(({ count }) => formatCount(count)).join(" + ") : undefined

/** The same problems of a text, said of one line of a list. */
const ON_LINE = {
  "lettering.errors.long": "keychain.errors.line.long",
  "lettering.errors.lines": "keychain.errors.line.lines",
  "lettering.errors.missing": "keychain.errors.line.missing",
  "lettering.errors.drawing": "keychain.errors.line.drawing",
} as const

/** For everything that the settings make. Needs the font. */
export function check(p: Keychain): Issues {
  if (p.batch === "one") {
    const issues = validate(p)
    // Most likely a list that was pasted before the choice.
    return issues.text && textLines(p.text).length > MAX_LINES ? { ...issues, text: message("keychain.errors.toList", { max: MAX_LINES }) } : issues
  }
  const list = items(p)
  if (!list.length) return { text: message("lettering.errors.empty") }
  if (list.length > MAX_KEYCHAINS) return { text: message("keychain.errors.many", { count: list.length, max: MAX_KEYCHAINS }) }
  const issues: Issues = {}
  const written: Keychain[] = []
  for (const { line, part } of list) {
    const { text, ...others } = validate(part)
    if (!text) written.push(part)
    else if (!issues.text) issues.text = { key: ON_LINE[text.key as keyof typeof ON_LINE], values: { ...text.values, line, name: nameOf(part) } }
    Object.assign(issues, others)
  }
  // A radius outside its range keeps that message.
  if (p.radius >= ranges.radius[0] && p.radius <= ranges.radius[1] && issues.radius)
    issues.radius = message("lettering.errors.radius", { max: formatMm(Math.min(...written.map(roundest))) })
  return issues
}
