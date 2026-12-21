import type { Glyph } from "opentype.js"
import type { Vec2 } from "manifold-3d"

import type { Resolution } from "@/shared/geometry/shapes"
import { capHeightUnits, getFont, type FontId } from "./fonts"
import { glyphContours } from "./outline"

export type TextAlign = "left" | "center" | "right"

export const TEXT_ALIGNS: readonly TextAlign[] = ["left", "center", "right"]

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** mm, reading frame (x right, y up). */
export interface PlacedGlyph {
  glyph: Glyph
  /** mm per font unit. */
  scale: number
  /** Pen position on the baseline. */
  x: number
  y: number
}

export interface TextBlock {
  glyphs: PlacedGlyph[]
  /** Curve extremes, so every flattened polygon lies inside it. */
  box: Box
}

// Line 2 sits `min(size × 0.25, 3)` below line 1.
// Measured between ink boxes here, so descenders never touch the next line.
export const LINE_GAP_FRACTION = 0.25
export const LINE_GAP_MAX = 3

export function missingChars(fontId: FontId, text: string): string[] {
  const font = getFont(fontId)
  const out = new Set<string>()
  for (const ch of text) if (ch !== " " && !font.hasChar(ch)) out.add(ch)
  return [...out]
}

// `capMm`: height of a capital letter, mm. Lines without ink are skipped.
export function layoutText(fontId: FontId, lines: readonly string[], capMm: number, align: TextAlign): TextBlock {
  const font = getFont(fontId)
  const scale = capMm / capHeightUnits(font)
  const gap = Math.min(LINE_GAP_FRACTION * capMm, LINE_GAP_MAX)
  type Line = { glyphs: { glyph: Glyph; x: number }[]; box: Box }
  const laid: Line[] = []
  for (const text of lines) {
    const glyphs = font.stringToGlyphs(text)
    let pen = 0
    const placed: { glyph: Glyph; x: number }[] = []
    let box: Box | null = null
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i]
      placed.push({ glyph: g, x: pen })
      const b = g.getBoundingBox()
      if (!b.isEmpty() && (b.x2 > b.x1 || b.y2 > b.y1)) {
        const gb = { x0: (pen + b.x1) * scale, y0: b.y1 * scale, x1: (pen + b.x2) * scale, y1: b.y2 * scale }
        box = box ? { x0: Math.min(box.x0, gb.x0), y0: Math.min(box.y0, gb.y0), x1: Math.max(box.x1, gb.x1), y1: Math.max(box.y1, gb.y1) } : gb
      }
      pen += g.advanceWidth ?? 0
      if (i + 1 < glyphs.length) pen += font.getKerningValue(g, glyphs[i + 1])
    }
    if (box) laid.push({ glyphs: placed, box })
  }
  if (!laid.length) return { glyphs: [], box: { x0: 0, y0: 0, x1: 0, y1: 0 } }
  const width = Math.max(...laid.map((l) => l.box.x1 - l.box.x0))
  const out: PlacedGlyph[] = []
  let top = 0
  let block: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const l of laid) {
    const baseline = top - l.box.y1
    const w = l.box.x1 - l.box.x0
    const left = align === "left" ? 0 : align === "right" ? width - w : (width - w) / 2
    const dx = left - l.box.x0
    for (const g of l.glyphs) out.push({ glyph: g.glyph, scale, x: g.x * scale + dx, y: baseline })
    block = {
      x0: Math.min(block.x0, l.box.x0 + dx),
      y0: Math.min(block.y0, l.box.y0 + baseline),
      x1: Math.max(block.x1, l.box.x1 + dx),
      y1: Math.max(block.y1, l.box.y1 + baseline),
    }
    top = baseline + l.box.y0 - gap
  }
  const cx = (block.x0 + block.x1) / 2
  const cy = (block.y0 + block.y1) / 2
  return {
    glyphs: out.map((g) => ({ ...g, x: g.x - cx, y: g.y - cy })),
    box: { x0: block.x0 - cx, y0: block.y0 - cy, x1: block.x1 - cx, y1: block.y1 - cy },
  }
}

// Winding is kept up to the map's orientation; fill with the non-zero rule.
export function blockContours(fontId: FontId, block: TextBlock, res: Resolution, map: (p: Vec2) => Vec2): Vec2[][] {
  const out: Vec2[][] = []
  for (const g of block.glyphs) {
    for (const c of glyphContours(fontId, g.glyph, res)) {
      out.push(c.map(([u, v]) => map([g.x + u * g.scale, g.y + v * g.scale])))
    }
  }
  return out
}
