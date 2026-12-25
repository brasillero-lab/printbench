import type { CrossSection, ManifoldToplevel, Vec2 } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { signedArea } from "@/shared/text/outline"
import { layText, lineSizes, type TextSettings } from "./layout"
import { pieceCount } from "./links"

export interface LetterQuality {
  arcStepDeg: number
  /** mm that a straight piece may stand off a letter's curve. */
  chord: number
  /** Points per circle on offset corners. */
  segments: number
  /** mm that an outline may move to drop points. */
  tolerance: number
}

/** mm². Pinholes in a glyph would only leave a blemish in the print. */
const PINHOLE = 0.2
/** mm: two passes of a 0.4 mm nozzle. */
const THIN = 0.8

export const fromLoops = (wasm: ManifoldToplevel, loops: Vec2[][], s: Scope): CrossSection =>
  s.own(new wasm.CrossSection(loops, "NonZero"))

/** The letters in plan, each side of a stroke moved out by `thicken` mm. */
export function letterSection(
  wasm: ManifoldToplevel,
  p: TextSettings & { thicken: number },
  q: LetterQuality,
  touching: boolean,
  s: Scope
): CrossSection {
  return outline(wasm, layText(p, q, touching).contours, p.thicken, q, s)
}

function outline(wasm: ManifoldToplevel, contours: Vec2[][], thicken: number, q: LetterQuality, s: Scope): CrossSection {
  const filled = fromLoops(wasm, contours, s)
  const grown = thicken ? s.own(filled.offset(thicken, "Round", 2, q.segments)) : filled
  const loops = s.own(grown.simplify(q.tolerance)).toPolygons()
  return fromLoops(wasm, loops.filter((l) => signedArea(l) > 0 || signedArea(l) < -PINHOLE), s)
}

/** Neighbouring letters overlap, as in a script, so they come out as fewer pieces than each letter on its own. */
export function hasFusedLetters(
  wasm: ManifoldToplevel,
  section: CrossSection,
  p: TextSettings & { thicken: number },
  q: LetterQuality,
  s: Scope
): boolean {
  const apart = layText(p, q).lines.flat().reduce((sum, glyph) => {
    const alone = fromLoops(wasm, glyph, s)
    return sum + pieceCount(p.thicken ? s.own(alone.offset(p.thicken, "Round", 2, q.segments)) : alone)
  }, 0)
  return pieceCount(section) < apart
}

/** A stroke is narrower than two passes of a common nozzle: moving both sides in splits, opens or drops a piece. */
export function hasThinStrokes(section: CrossSection, q: LetterQuality, s: Scope): boolean {
  const shape = (c: CrossSection) => {
    const loops = c.toPolygons()
    const solid = loops.filter((l) => signedArea(l) > 0).length
    return `${solid}/${loops.length - solid}`
  }
  const pieces = section.decompose().map((c) => s.own(c))
  return pieces.some((piece) => shape(s.own(piece.offset(-THIN / 2, "Round", 2, q.segments))) !== shape(piece))
}

/** Pieces hang together only by a neck narrower than two passes of a common nozzle. Counters that close don't matter. */
export function hasWeakJoints(section: CrossSection, q: LetterQuality, s: Scope): boolean {
  return section.decompose().some((c) => {
    const inset = s.own(s.own(c).offset(-THIN / 2, "Round", 2, q.segments))
    return pieceCount(inset) > 1
  })
}

/** Letter by letter, because on a backing the neck where two neighbours graze does no harm. */
export function hasThinLetters(wasm: ManifoldToplevel, p: TextSettings & { thicken: number }, q: LetterQuality, s: Scope): boolean {
  const { lines, chars } = layText(p, q)
  const sizes = lineSizes(p)
  const seen = new Set<string>()
  return lines.some((letters, l) =>
    letters.some((letter, i) => {
      const key = `${sizes[l]}|${chars[l][i]}`
      const repeated = seen.has(key)
      seen.add(key)
      return !repeated && hasThinStrokes(outline(wasm, letter, p.thicken, q, s), q, s)
    })
  )
}
