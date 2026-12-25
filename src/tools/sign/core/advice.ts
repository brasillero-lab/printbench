import type { CrossSection, ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { lineSizes, textLines, touchingLetters } from "@/shared/lettering/layout"
import { hasFusedLetters, letterSection } from "@/shared/lettering/section"
import { SCRIPT_FONTS } from "@/shared/text/fonts"
import { ranges, type Sign } from "./params"

/** What to change in loose letters. Every value was tried on the real outlines and works. */
export interface Advice {
  /** Two letters that touch, how many pairs do, and the letter spacing that parts them all. */
  touching?: { a: string; b: string; count: number; spacing: number }
  /** Letters touch only across lines, and this line spacing parts them. */
  leading?: number
  /** mm: the piece that does not fit the bed, and the tallest letters found whose pieces all do. */
  tooBig?: { width: number; height: number; max?: number }
}

const Q = { arcStepDeg: 6, chord: 0.06, segments: 48, tolerance: 0.01 }
/** mm between two parts, and to the bed's edge. It also covers the difference between preview and export outlines. */
const MARGIN = 0.2
/** Heights to try. Each one rebuilds the outlines of the text. */
const TRIES = 12

/** Each pair of letters side by side, with the height of its line in mm. */
function neighbours(p: Sign) {
  const sizes = lineSizes(p)
  return textLines(p.text).flatMap((line, l) => {
    const letters = [...line]
    return letters.slice(1).flatMap((b, i) => (letters[i] === " " || b === " " ? [] : [{ pair: [letters[i], b] as [string, string], size: sizes[l] }]))
  })
}

const outline = (wasm: ManifoldToplevel, p: Sign, s: Scope) => letterSection(wasm, p, Q, false, s)

/** The piece with the least room on the bed, in its better orientation, and that room as a scale. */
function tightest(section: CrossSection, p: Sign, bed: BedArea, s: Scope) {
  const t = 2 * p.thicken
  const pieces = section.decompose().map((c) => {
    const { min, max } = s.own(c).bounds()
    const [width, height] = [max[0] - min[0], max[1] - min[1]]
    // The thickening keeps its size while the letters shrink.
    const fit = (w: number, h: number) => Math.min((bed.bedWidth - t) / (w - t), (bed.bedDepth - t) / (h - t))
    return { width, height, room: Math.max(fit(width, height), fit(height, width)) }
  })
  return pieces.reduce((a, b) => (b.room < a.room ? b : a))
}

/**
 * The first multiple of `step` above `from`, up to `max`, that works. It leaps ahead until one does and then closes in.
 * It counts whole steps, because a typed fraction would never land on a multiple by adding.
 */
export function smallest(from: number, step: number, max: number, works: (value: number) => boolean): number | undefined {
  let low = Math.floor(from / step)
  const last = Math.floor(max / step)
  let high = low
  for (let leap = 1; ; leap *= 2) {
    if (high >= last) return undefined
    high = Math.min(low + leap, last)
    if (works(high * step)) break
    low = high
  }
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (works(mid * step)) high = mid
    else low = mid
  }
  return high * step
}

export function looseAdvice(wasm: ManifoldToplevel, p: Sign, bed: BedArea): Advice {
  const attempt = <T>(q: Sign, read: (section: CrossSection, s: Scope) => T) => scoped((s) => read(outline(wasm, q, s), s))
  const fused = (q: Sign) => attempt(q, (section, s) => hasFusedLetters(wasm, section, q, Q, s))
  const apart = (q: Sign) => !fused({ ...q, thicken: q.thicken + MARGIN / 2 })
  const advice: Advice = {}
  if (!SCRIPT_FONTS.includes(p.font) && fused(p)) {
    const near = touchingLetters(p)
    // Corners can meet between the rows that it compares, so the solids have the last word.
    const pairs = near.pairs.length ? near.pairs : neighbours(p).filter(({ pair, size }) => fused({ ...p, text: pair.join(""), size })).map(({ pair }) => pair)
    if (pairs.length) {
      const enough = smallest(near.pairs.length ? near.spacing - 1 : p.spacing, 1, ranges.spacing[1], (v) => apart({ ...p, spacing: v }))
      if (enough !== undefined) advice.touching = { a: pairs[0][0], b: pairs[0][1], count: pairs.length, spacing: enough }
    } else {
      const [, high, step] = ranges.leading
      advice.leading = smallest(p.leading, step, high, (v) => apart({ ...p, leading: v }))
    }
  }
  const worst = attempt(p, (section, s) => tightest(section, p, bed, s))
  if (worst.room >= 1) return advice
  advice.tooBig = { width: worst.width, height: worst.height }
  const inner = { bedWidth: bed.bedWidth - MARGIN, bedDepth: bed.bedDepth - MARGIN }
  // Letters can touch as they shrink, so each estimate is measured, and a miss gives the next one.
  let size = Math.floor(p.size * worst.room)
  for (let i = 0; i < TRIES && size >= ranges.size[0]; i++) {
    const q = { ...p, size }
    const { room } = attempt(q, (section, s) => tightest(section, q, inner, s))
    if (room >= 1) {
      advice.tooBig.max = size
      break
    }
    size = Math.min(size - 1, Math.floor(size * room))
  }
  return advice
}
