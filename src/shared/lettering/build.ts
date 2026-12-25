import type { CrossSection, ManifoldToplevel, Vec2 } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { layText } from "./layout"
import { fillLines } from "./links"
import type { LetteringSettings } from "./params"
import { commonHalfStroke, type Edge, type ReliefQuality } from "./relief"
import { fromLoops, type LetterQuality } from "./section"

export type Quality = "preview" | "export"
export const QUALITY: Readonly<Record<Quality, LetterQuality & ReliefQuality>> = {
  preview: { arcStepDeg: 12, chord: 0.1, rings: 5, segments: 32, tolerance: 0.03 },
  export: { arcStepDeg: 4, chord: 0.02, rings: 9, segments: 90, tolerance: 0.01 },
}

/** Share of the widest stroke that a chamfer may take, so that every letter keeps a flat top. */
const CHAMFER_SHARE = 0.8

/** The finish as built, and the chamfer in use when the strokes are too narrow for the requested one. */
export function letterEdge(p: LetteringSettings, outline: () => CrossSection, s: Scope): { edge: Edge; chamfer?: number } {
  if (p.edge !== "chamfer") return { edge: { kind: p.edge } }
  // The outline of the file sets the limit at both qualities, so the note and the preview match it.
  const width = Math.min(p.chamfer, CHAMFER_SHARE * commonHalfStroke(outline(), s))
  return { edge: { kind: "chamfer", width }, chamfer: width < p.chamfer - 0.005 ? width : undefined }
}

export const disc = ([cx, cy]: readonly [number, number], r: number, segments: number): Vec2[] =>
  Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })

/** Grows and shrinks back, which rounds inner corners and closes narrow notches. */
export const closeNotches = (section: CrossSection, r: number, segments: number, s: Scope) =>
  s.own(s.own(section.offset(r, "Round", 2, segments)).offset(-r, "Round", 2, segments))

/** The letters with the space between lines filled, and the same moved out by the margin. */
export function plateText(wasm: ManifoldToplevel, p: LetteringSettings & { margin: number }, letters: CrossSection, q: LetterQuality, s: Scope) {
  const rows = layText(p, q).lines.map((line) => fromLoops(wasm, line.flat(), s))
  const text = fillLines(wasm, letters, rows, s)
  return { text, grown: s.own(s.own(text.offset(p.margin, "Round", 2, q.segments)).simplify(q.tolerance)) }
}
