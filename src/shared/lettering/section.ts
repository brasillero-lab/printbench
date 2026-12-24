import type { CrossSection, ManifoldToplevel, Vec2 } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { signedArea } from "@/shared/text/outline"
import { layText, type TextSettings } from "./layout"

export interface LetterQuality {
  arcStepDeg: number
  /** Points per circle on offset corners. */
  segments: number
}

/** mm: far below what a nozzle draws. It drops the slivers that offsets and overlapping glyphs leave. */
export const SMOOTH = 0.01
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
  const loops = s.own(grown.simplify(SMOOTH)).toPolygons()
  return fromLoops(wasm, loops.filter((l) => signedArea(l) > 0 || signedArea(l) < -PINHOLE), s)
}

/** A stroke is narrower than two passes of a common nozzle: moving both sides in splits, opens or drops a piece. */
export function hasThinStrokes(section: CrossSection, q: LetterQuality, s: Scope): boolean {
  const shape = (c: CrossSection) => {
    const loops = c.toPolygons()
    const solid = loops.filter((l) => signedArea(l) > 0).length
    return `${solid}/${loops.length - solid}`
  }
  return section.decompose().some((c) => {
    const piece = s.own(c)
    return shape(s.own(piece.offset(-THIN / 2, "Round", 2, q.segments))) !== shape(piece)
  })
}
