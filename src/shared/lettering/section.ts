import type { CrossSection, ManifoldToplevel, Vec2 } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { signedArea } from "@/shared/text/outline"
import { layText, type TextSettings } from "./layout"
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
  const filled = fromLoops(wasm, layText(p, q, touching).contours, s)
  const grown = p.thicken ? s.own(filled.offset(p.thicken, "Round", 2, q.segments)) : filled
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
