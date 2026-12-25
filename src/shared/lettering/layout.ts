import type { Font, Glyph, KerningTable, PathCommand } from "opentype.js"
import type { Vec2 } from "manifold-3d"

import type { Resolution } from "@/shared/geometry/shapes"
import { getFont, type LetterFont } from "@/shared/text/fonts"
import type { Box, TextAlign } from "@/shared/text/layout"
import { pathContours } from "@/shared/text/outline"
import { DRAWINGS, drawingOf } from "./drawings"

export interface TextSettings {
  text: string
  font: LetterFont
  /** Height of a flat capital, mm. */
  size: number
  /** Extra room between letters, % of the size. */
  spacing: number
  /** Baseline to baseline, % of the size. Between lines of two sizes, the gap follows the larger one. */
  leading: number
  /** Height of the letters of each line, % of the size. A text of one line ignores them. */
  line1?: number
  line2?: number
  line3?: number
  line4?: number
  align: TextAlign
}

export interface LaidText {
  /** Closed contours in mm, x centred on the text and y = 0 on the last baseline. Fill with the non-zero rule. */
  contours: Vec2[][]
  /** The same contours, grouped by line and letter. */
  lines: Vec2[][][][]
  /** The character behind each letter of `lines`. */
  chars: string[][]
  box: Box
}

// Invisible marks, such as the ones pasted from a page or after an emoji.
const MARKS = /[\p{Cf}\uFE0E\uFE0F]/gu

// A decomposed accent loses its placement in the font, so letters are composed first.
export function textLines(text: string): string[] {
  return text
    .normalize("NFC")
    .replace(MARKS, "")
    // Every other blank is a space.
    .replace(/[^\S\n]/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
}

export const letterCount = (text: string) =>
  [...textLines(text).join("")].filter((c) => c !== " ").length

/** Display fonts declare a capital height that can differ from their H by a tenth. */
export function capitalUnits(font: Font): number {
  return font.charToGlyph("H").getBoundingBox().y2
}

/**
 * Characters that neither the drawings nor the font have, or that the font draws as nothing. An emoji made of several
 * comes whole, as the person sees and deletes it.
 */
export function missingLetters(font: LetterFont, text: string): string[] {
  const f = getFont(font)
  const known = (c: string) => !c.trim() || !!drawingOf(c) || (f.hasChar(c) && f.charToGlyph(c).path.commands.length > 0)
  const seen = Array.from(new Intl.Segmenter().segment(text.normalize("NFC")), ({ segment }) => segment)
  return [...new Set(seen)].filter((c) => ![...c.replace(MARKS, "")].every(known))
}

const kerning = new WeakMap<Font, KerningTable[] | null>()

// Some fonts keep their pairs only under the Latin script, where the parser does not look by default.
function kern(font: Font, left: Glyph, right: Glyph): number {
  let tables = kerning.get(font)
  if (tables === undefined) {
    const latin = font.position.getKerningTables("latn")
    tables = latin?.length ? latin : null
    kerning.set(font, tables)
  }
  return tables
    ? font.position.getKerningValue(tables, left.index, right.index)
    : font.getKerningValue(left, right)
}

/** A letter or a drawing. */
interface Shape {
  /** Names the path in the cache of outlines. */
  id: string
  path: readonly PathCommand[]
  /** mm per unit of the path. */
  scale: number
  /** Units of the path. */
  advance: number
  /** What the font kerns. Drawings keep their own margins. */
  glyph?: Glyph
}

export const LINE_KEYS = ["line1", "line2", "line3", "line4"] as const

/** mm: the height of a flat capital in each line, from the top. */
export function lineSizes(p: TextSettings): number[] {
  const { length } = textLines(p.text)
  return Array.from({ length }, (_, i) => (length > 1 ? (p.size * (p[LINE_KEYS[i]] ?? 100)) / 100 : p.size))
}

/** mm: the baseline of each line, from the top. The last one is 0. */
function baselines(p: TextSettings): number[] {
  const sizes = lineSizes(p)
  const ys = sizes.map(() => 0)
  // The larger line sets a gap, because its tails or accents need the most room. Under 100%, the smaller one sets how far
  // the lines move into each other, or the large one would cover it. With one size, this is the leading times the size.
  const share = p.leading / 100 - 1
  for (let i = sizes.length - 2; i >= 0; i--) ys[i] = ys[i + 1] + sizes[i + 1] + share * (share > 0 ? Math.max : Math.min)(sizes[i], sizes[i + 1])
  return ys
}

function shapeOf(char: string, p: TextSettings, size: number, font: Font): Shape {
  const drawing = drawingOf(char)
  if (drawing) return { id: drawing, ...DRAWINGS[drawing], scale: size }
  const glyph = font.charToGlyph(char)
  return { id: `${p.font}|${glyph.index}`, path: glyph.path.commands, scale: size / capitalUnits(font), advance: glyph.advanceWidth ?? 0, glyph }
}

const ROWS = 48
/** The outlines that decide how letters meet. The same for every resolution, or the preview and the file would differ in length. */
const JOINING: Resolution = { arcStepDeg: 4, chord: 0.02 }

/** The outline's reach on each row of the line, towards +x or −x. */
function reach(contours: readonly Vec2[][], y0: number, step: number, right: boolean, count = ROWS): number[] {
  const rows: number[] = new Array(count).fill(right ? -Infinity : Infinity)
  const pick = right ? Math.max : Math.min
  for (const c of contours) {
    for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
      const [ax, ay] = c[j]
      const [bx, by] = c[i]
      const from = Math.max(0, Math.ceil((Math.min(ay, by) - y0) / step))
      const to = Math.min(count - 1, Math.floor((Math.max(ay, by) - y0) / step))
      for (let r = from; r <= to; r++) {
        const t = ay === by ? 0 : (y0 + r * step - ay) / (by - ay)
        rows[r] = pick(rows[r], ax + t * (bx - ax))
      }
    }
  }
  return rows
}

/** Share of the size that neighbours overlap when the letters are pushed together. */
const TOUCH = 0.05

/**
 * With `touching`, letters of a word slide together until they overlap. Letters that already overlap, as in a
 * script, stay where the font puts them.
 */
export function layText(p: TextSettings, res: Resolution, touching = false): LaidText {
  const font = getFont(p.font)
  const sizes = lineSizes(p)
  const ys = baselines(p)
  const laid = textLines(p.text).map((line, l) => {
    const size = sizes[l]
    const shapes = [...line].map((c) => shapeOf(c, p, size, font))
    const letters: Vec2[][][] = []
    const chars: string[] = []
    let pen = 0
    let last: number[] | null = null
    const y0 = -size / 2
    const step = (2 * size) / (ROWS - 1)
    shapes.forEach(({ id, path, scale, advance, glyph }, i) => {
      const outline = pathContours(id, path, res, scale)
      if (outline.length) {
        let placed = outline.map((c) => c.map(([x, y]): Vec2 => [x * scale + pen, y * scale]))
        if (touching) {
          const guide = pathContours(id, path, JOINING, scale).map((c) => c.map(([x, y]): Vec2 => [x * scale + pen, y * scale]))
          const edge = reach(guide, y0, step, false)
          let slide = 0
          if (last) {
            const gap = Math.min(...edge.map((x, r) => x - last![r]))
            const shift = Number.isFinite(gap) ? Math.max(0, gap + TOUCH * size) : 0
            if (shift) {
              placed = placed.map((c) => c.map(([x, y]): Vec2 => [x - shift, y]))
              pen -= shift
              slide = shift
            }
          }
          // The word so far, not only its last letter: a small apostrophe does not hide the letter before it.
          const edgeNow = reach(guide, y0, step, true).map((x) => x - slide)
          last = last ? last.map((x, r) => Math.max(x, edgeNow[r])) : edgeNow
        }
        letters.push(placed)
        chars.push([...line][i])
      } else last = null
      pen += advance * scale
      const next = shapes[i + 1]
      if (next)
        pen += (glyph && next.glyph ? kern(font, glyph, next.glyph) * scale : 0) + (touching ? 0 : (p.spacing / 100) * size)
    })
    return { letters, chars, box: bounds(letters.flat()) }
  })
  const width = Math.max(0, ...laid.map((l) => l.box.x1 - l.box.x0))
  const lines = laid.map(({ letters, box }, i) => {
    const free = width - (box.x1 - box.x0)
    const dx = -width / 2 - box.x0 + (p.align === "left" ? 0 : p.align === "right" ? free : free / 2)
    const dy = ys[i]
    return letters.map((letter) => letter.map((c) => c.map(([x, y]): Vec2 => [x + dx, y + dy])))
  })
  const contours = lines.flat(2)
  return { contours, lines, chars: laid.map((l) => l.chars), box: bounds(contours) }
}

export function bounds(contours: readonly (readonly Vec2[])[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const c of contours)
    for (const [x, y] of c) {
      if (x < box.x0) box.x0 = x
      if (x > box.x1) box.x1 = x
      if (y < box.y0) box.y0 = y
      if (y > box.y1) box.y1 = y
    }
  return contours.length ? box : { x0: 0, y0: 0, x1: 0, y1: 0 }
}

/**
 * The largest corner radius of a rectangle that keeps every point at least `inset` mm inside it, or Infinity when no
 * letter comes near a corner.
 */
export function cornerRoom(contours: readonly (readonly Vec2[])[], frame: Box, inset: number): number {
  let room = Infinity
  for (const loop of contours)
    for (const [x, y] of loop) {
      const dx = Math.min(x - frame.x0, frame.x1 - x)
      const dy = Math.min(y - frame.y0, frame.y1 - y)
      // The point touches the arc when (r − dx)² + (r − dy)² = (r − inset)².
      const b = dx + dy - inset
      const r = b + Math.sqrt(Math.max(0, b * b - dx * dx - dy * dy + inset * inset))
      if (r < room) room = r
    }
  return room
}

/** Neighbours that touch once each side of a stroke grows by `thicken` mm, and the spacing that parts them all, in %. */
export function touchingLetters(p: TextSettings & { thicken: number }): { pairs: [string, string][]; spacing: number } {
  const { lines, chars } = layText(p, JOINING)
  // Close enough to notice corners that barely graze.
  const count = 8 * ROWS
  const sizes = lineSizes(p)
  const ys = baselines(p)
  const pairs: [string, string][] = []
  /** The widest overlap, as a share of the size of its line. */
  let share = 0
  lines.forEach((letters, l) => {
    // Rows cover the line from below its tails to above its accents.
    const size = sizes[l]
    const step = (2 * size) / (count - 1)
    const y0 = ys[l] - size / 2
    letters.slice(1).forEach((letter, i) => {
      const right = reach(letters[i], y0, step, true, count)
      const gap = Math.min(...reach(letter, y0, step, false, count).map((x, r) => x - right[r])) - 2 * p.thicken
      if (gap > 0) return
      pairs.push([chars[l][i], chars[l][i + 1]])
      // A nozzle needs about 0.5 mm between two parts to leave them apart.
      share = Math.max(share, (0.5 - gap) / size)
    })
  })
  return { pairs, spacing: p.spacing + Math.ceil(100 * share) }
}
