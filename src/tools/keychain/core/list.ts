import type { BedArea } from "@/shared/bed/bedArea"
import type { Affine } from "@/shared/geometry/stl"
import { packBeds } from "@/shared/grid/pack"
import { formatMm } from "@/shared/format"
import { textLines } from "@/shared/lettering/layout"
import { largestThatFits, placeOnBed } from "@/shared/lettering/params"
import { message } from "@/shared/message"
import type { Box } from "@/shared/text/layout"
import { extent, frame, MAX_KEYCHAINS, MAX_LINES, ranges, roundest, validate, type Issues, type Keychain } from "./params"

/** mm between keychains on a bed. */
const GAP = 3

/** 3x before a name. After the name, x3 can be part of it. */
const COPIES = /^[\s\p{Cf}]*0*([1-9]\d*)\s*[x×][\s\p{Cf}]+(?=\S)/iu

export interface Item {
  /** In the field, counted from 1. */
  line: number
  part: Keychain
  copies: number
}

/** Each different keychain that the settings ask for. */
export function items(p: Keychain): Item[] {
  if (p.batch === "one") return [{ line: 1, part: p, copies: 1 }]
  return p.text.split(/\r?\n/).flatMap((row, i) => {
    const copies = Number(COPIES.exec(row)?.[1] ?? 1)
    // Only a slash between spaces breaks a name, so that 1/2 and c/ stay whole.
    const text = row.replace(COPIES, "").split(/\s+\/\s+/).join("\n")
    return textLines(text).length ? [{ line: i + 1, part: { ...p, batch: "one" as const, text }, copies }] : []
  })
}

export const total = (list: readonly Item[]) => list.reduce((n, { copies }) => n + copies, 0)

/** Every keychain to print. Only for a list that `check` accepts, because a quantity can be any number. */
export const keychains = (p: Keychain): Keychain[] => items(p).flatMap(({ part, copies }) => Array<Keychain>(copies).fill(part))

/** The text in one line, as people call the keychain. */
export const nameOf = (p: Keychain) => textLines(p.text).join(" ")

/** Names on more than one line, in the order of the list. */
export function repeated(list: readonly Item[]): string[] {
  const names = list.map(({ part }) => nameOf(part))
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

/** Where each keychain goes, on as few beds as the rows allow. Needs the font. */
export function arrange(list: readonly Keychain[], bed: BedArea): { places: Place[]; beds: number } {
  const boxes = list.map(boxOf)
  const packed = packBeds(boxes.map((b) => ({ width: b.x1 - b.x0, depth: b.y1 - b.y0 })), bed.bedWidth, bed.bedDepth, GAP)
  const places = packed.map(({ bed, x, y, rotated, fits }, i): Place => {
    const { x0, y0, y1 } = boxes[i]
    return { bed, fits, transform: rotated ? [0, 1, 0, -1, 0, 0, 0, 0, 1, x + y1, y - x0, 0] : [1, 0, 0, 0, 1, 0, 0, 0, 1, x - x0, y - y0, 0] }
  })
  return { places, beds: Math.max(0, ...places.map((p) => p.bed + 1)) }
}

function overflows(p: Keychain, bed: BedArea) {
  const { x0, y0, x1, y1 } = boxOf(p)
  return placeOnBed({ width: x1 - x0, height: y1 - y0 }, bed).overflows
}

/** The tallest letters, in half millimetres, at which every keychain of a list fits the bed. Undefined when none does. */
export function largestForAll(list: readonly Keychain[], bed: BedArea): number | undefined {
  // Smaller letters never make a keychain that fits stop fitting.
  const big = list.filter((p) => overflows(p, bed))
  const size = largestThatFits(ranges.size[0], list[0].size, 0.5, (size) => big.every((p) => !overflows({ ...p, size }, bed)))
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
  if (p.batch === "one") {
    const issues = validate(p)
    // Most likely a list that was pasted before the choice.
    return issues.text && textLines(p.text).length > MAX_LINES ? { ...issues, text: message("keychain.errors.toList", { max: MAX_LINES }) } : issues
  }
  const list = items(p)
  if (!list.length) return { text: message("lettering.errors.empty") }
  const count = total(list)
  if (count > MAX_KEYCHAINS) return { text: message("keychain.errors.many", { count, max: MAX_KEYCHAINS }) }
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
