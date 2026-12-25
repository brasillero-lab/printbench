import type { Font, Glyph, PathCommand } from "opentype.js"
import type { Vec2 } from "manifold-3d"

import type { Resolution } from "@/shared/geometry/shapes"
import { flattenCurve } from "./bezier"
import { getFont, type FontId } from "./fonts"

// Holes are contours of opposite winding, filled non-zero, which also merges overlapping contours common in fonts.

/** `res.chord` in the units of the path. */
export function flattenPath(commands: readonly PathCommand[], res: Resolution): Vec2[][] {
  const step = (res.arcStepDeg * Math.PI) / 180
  const contours: Vec2[][] = []
  let cur: Vec2[] = []
  let x = 0
  let y = 0
  const close = () => {
    if (cur.length > 1) {
      const [fx, fy] = cur[0]
      const [lx, ly] = cur[cur.length - 1]
      if (Math.abs(fx - lx) < 1e-9 && Math.abs(fy - ly) < 1e-9) cur.pop()
    }
    if (cur.length >= 3) contours.push(cur)
    cur = []
  }
  for (const c of commands) {
    switch (c.type) {
      case "M":
        close()
        cur.push([c.x, c.y])
        break
      case "L":
        cur.push([c.x, c.y])
        break
      case "Q":
        cur.push(...flattenCurve([[x, y], [c.x1, c.y1], [c.x, c.y]], step, res.chord))
        break
      case "C":
        cur.push(...flattenCurve([[x, y], [c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]], step, res.chord))
        break
      case "Z":
        close()
        break
    }
    if (c.type !== "Z") {
      x = c.x
      y = c.y
    } else if (cur.length === 0 && contours.length) {
      const last = contours[contours.length - 1]
      ;[x, y] = last[0]
    }
  }
  close()
  return contours
}

// Font units: any size is a scale of these. Plain arrays, no WASM objects.
const glyphCache = new Map<string, Vec2[][]>()

/** In font units. `scale` is mm per unit, for the chord. */
export const glyphContours = (fontId: FontId, glyph: Glyph, res: Resolution, scale = 1): Vec2[][] =>
  pathContours(`${fontId}|${glyph.index}`, glyph.path.commands, res, scale)

/** In the units of the path, which `id` names. `scale` is mm per unit, for the chord. */
export function pathContours(id: string, path: readonly PathCommand[], res: Resolution, scale: number): Vec2[][] {
  // In steps of a fifth, so that a drag of the size reuses the outlines.
  const chord = res.chord && 2 ** (Math.floor(4 * Math.log2(res.chord / scale)) / 4)
  const key = `${id}|${res.arcStepDeg}|${chord}`
  let hit = glyphCache.get(key)
  if (!hit) {
    hit = flattenPath(path, { arcStepDeg: res.arcStepDeg, chord })
    if (glyphCache.size > 4096) glyphCache.clear()
    glyphCache.set(key, hit)
  }
  return hit
}

/** Positive counter-clockwise. */
export function signedArea(c: readonly Vec2[]): number {
  let a = 0
  for (let i = 0, j = c.length - 1; i < c.length; j = i++) a += c[j][0] * c[i][1] - c[i][0] * c[j][1]
  return a / 2
}

/** Non-zero rule. */
export function insideRuns(contours: readonly Vec2[][], axis: "x" | "y", at: number): number[] {
  const hits: { t: number; w: number }[] = []
  for (const c of contours) {
    for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
      const [a, b] = axis === "x" ? [c[j], c[i]] : [[c[j][1], c[j][0]] as Vec2, [c[i][1], c[i][0]] as Vec2]
      if ((a[1] <= at) === (b[1] <= at)) continue
      const t = a[0] + ((at - a[1]) / (b[1] - a[1])) * (b[0] - a[0])
      hits.push({ t, w: b[1] > a[1] ? 1 : -1 })
    }
  }
  hits.sort((p, q) => p.t - q.t)
  const runs: number[] = []
  let w = 0
  let start = 0
  for (const h of hits) {
    const was = w !== 0
    w += h.w
    if (!was && w !== 0) start = h.t
    else if (was && w === 0) runs.push(h.t - start)
  }
  return runs
}

// Font units: the thinner of "H"'s stems and crossbar, where a bold sans has its thinnest regular strokes.
const strokeCache = new Map<FontId, number>()

export function strokeUnits(fontId: FontId): number {
  const hit = strokeCache.get(fontId)
  if (hit !== undefined) return hit
  const font: Font = getFont(fontId)
  const glyph = font.charToGlyph("H")
  const box = glyph.getBoundingBox()
  const contours = glyphContours(fontId, glyph, { arcStepDeg: 1 })
  const stems = insideRuns(contours, "x", box.y1 + (box.y2 - box.y1) / 4)
  const bars = insideRuns(contours, "y", (box.x1 + box.x2) / 2)
  const all = [...stems, ...bars].filter((r) => r > 0)
  const v = all.length ? Math.min(...all) : 0
  strokeCache.set(fontId, v)
  return v
}
