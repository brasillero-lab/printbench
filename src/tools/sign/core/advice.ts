import type { CrossSection, ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { touchingLetters } from "@/shared/lettering/layout"
import { hasFusedLetters, letterSection } from "@/shared/lettering/section"
import { SCRIPT_FONTS } from "@/shared/text/fonts"
import { ranges, type Sign } from "./params"

/** What to change in loose letters. Every value was tried on the real outlines and works. */
export interface Advice {
  /** Two letters that touch, how many pairs do, and the letter spacing that parts them all. */
  touching?: { a: string; b: string; count: number; spacing: number }
  /** mm: the piece that does not fit the bed, and the tallest letters found whose pieces all do. */
  tooBig?: { width: number; height: number; max?: number }
}

const Q = { arcStepDeg: 12, segments: 32, tolerance: 0.03 }
/** Tries before giving up on a value. Each one rebuilds the outlines of the text. */
const TRIES = 12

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

export function looseAdvice(wasm: ManifoldToplevel, p: Sign, bed: BedArea): Advice {
  const attempt = <T>(q: Sign, read: (section: CrossSection, s: Scope) => T) => scoped((s) => read(outline(wasm, q, s), s))
  const fused = (q: Sign) => attempt(q, (section, s) => hasFusedLetters(wasm, section, q, Q, s))
  const advice: Advice = {}
  if (!SCRIPT_FONTS.includes(p.font) && fused(p)) {
    const { pairs, spacing } = touchingLetters(p)
    for (let i = 0; pairs.length && i < TRIES && spacing + i <= ranges.spacing[1]; i++) {
      if (fused({ ...p, spacing: spacing + i })) continue
      advice.touching = { a: pairs[0][0], b: pairs[0][1], count: pairs.length, spacing: spacing + i }
      break
    }
  }
  const worst = attempt(p, (section, s) => tightest(section, p, bed, s))
  if (worst.room >= 1) return advice
  advice.tooBig = { width: worst.width, height: worst.height }
  const first = Math.floor(p.size * worst.room)
  // Letters can touch as they shrink, so the estimate is checked too.
  for (let size = first; size > first - TRIES && size >= ranges.size[0]; size--) {
    const q = { ...p, size }
    if (attempt(q, (section, s) => tightest(section, q, bed, s)).room < 1) continue
    advice.tooBig.max = size
    break
  }
  return advice
}
