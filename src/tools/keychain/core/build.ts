import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { layText } from "@/shared/lettering/layout"
import { drawLinks, fillLines, pieceCount } from "@/shared/lettering/links"
import { commonHalfStroke, raise, type Edge } from "@/shared/lettering/relief"
import { fromLoops, hasThinLetters, letterSection, type LetterQuality } from "@/shared/lettering/section"
import { signedArea } from "@/shared/text/outline"
import { BLEND, frame, SINK, validate, type Keychain } from "./params"

export type Quality = "preview" | "export"
const QUALITY = {
  preview: { arcStepDeg: 12, chord: 0.1, rings: 5, segments: 32, tolerance: 0.03 },
  export: { arcStepDeg: 4, chord: 0.02, rings: 9, segments: 90, tolerance: 0.01 },
} as const

/** Share of the widest stroke that a chamfer may take, so that every letter keeps a flat top. */
const CHAMFER_SHARE = 0.8

export interface KeychainParts {
  letters: Manifold
  plate: Manifold
  /** Bars added to keep the plate in one piece. */
  links: number
  /** A stroke is narrower than two passes of a common nozzle. */
  thin: boolean
  /** mm: the chamfer in use, when the strokes are too narrow for the requested one. */
  chamfer?: number
}

const disc = ([cx, cy]: Vec2, r: number, segments: number): Vec2[] =>
  Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })

/** Grows and shrinks back, which rounds inner corners and closes narrow notches. */
const close = (section: CrossSection, r: number, segments: number, s: Scope) =>
  s.own(s.own(section.offset(r, "Round", 2, segments)).offset(-r, "Round", 2, segments))

const filled = (wasm: ManifoldToplevel, section: CrossSection, s: Scope) =>
  fromLoops(wasm, section.toPolygons().filter((l) => signedArea(l) > 0), s)

function plateSection(wasm: ManifoldToplevel, p: Keychain, letters: CrossSection, q: LetterQuality, s: Scope) {
  const { segments, tolerance } = q
  const { plate, centre, seat, bar, bars } = frame(p)
  const { x0, x1, y0, y1 } = plate
  const outer = p.hole / 2 + p.wall
  const tab = s.own(new wasm.CrossSection([disc(centre, outer, segments)]))
  let body: CrossSection
  let links = 0
  if (p.plate === "rect") {
    const centred = s.own(new wasm.CrossSection([roundedRectPoints(x1 - x0, y1 - y0, p.radius, { arcStepDeg: 360 / segments })]))
    body = s.own(centred.translate([(x0 + x1) / 2, (y0 + y1) / 2]))
  } else {
    const rows = layText(p, q).lines.map((line) => fromLoops(wasm, line.flat(), s))
    const text = fillLines(wasm, letters, rows, s)
    const grown = s.own(s.own(text.offset(p.margin, "Round", 2, segments)).simplify(tolerance))
    // A bar between letters that already meet only widens the joint.
    links = Math.min(bars.length, pieceCount(grown) - 1)
    const tied = drawLinks(wasm, grown, bars, bar, segments, s)
    const closed = close(tied, p.margin / 2, segments, s)
    // Without the seat, slivers would hold a ring that sits across a gap.
    const seated = seat.length ? s.own(closed.add(fromLoops(wasm, [seat], s))) : closed
    // Neither the round ends of a bar nor the seat stick out of the plate.
    body = s.own(seated.intersect([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]))
  }
  const whole = filled(wasm, close(s.own(body.add(tab)), BLEND, segments, s), s)
  const hole = s.own(new wasm.CrossSection([disc(centre, p.hole / 2, segments)]))
  return { section: s.own(s.own(whole.subtract(hole)).simplify(tolerance)), links }
}

/**
 * The plate and the letters in print position, at z = 0. They overlap in volume and `union` them for the printable
 * solid. With `sink` = 0 the letters start on the plate's face, as a second colour. The caller owns both.
 */
export function buildParts(wasm: ManifoldToplevel, p: Keychain, quality: Quality, sink = SINK): KeychainParts {
  const [issue] = Object.values(validate(p))
  if (issue) throw new MessageError(issue)
  const q = QUALITY[quality]
  return scoped((s) => {
    const section = letterSection(wasm, p, q, false, s)
    const thin = hasThinLetters(wasm, p, q, s)
    // The export outline sets the limit at both qualities, so the note and the preview match the file.
    const limit = () => CHAMFER_SHARE * commonHalfStroke(quality === "export" ? section : letterSection(wasm, p, QUALITY.export, false, s), s)
    const width = p.edge === "chamfer" ? Math.min(p.chamfer, limit()) : 0
    const edge: Edge = p.edge === "chamfer" ? { kind: "chamfer", width } : { kind: p.edge }
    const { section: outline, links } = plateSection(wasm, p, section, q, s)
    const raised = s.own(raise(wasm, section, p.relief, edge, q, sink))
    return {
      letters: raised.translate([0, 0, p.plateDepth]),
      plate: raise(wasm, outline, p.plateDepth, p.bevel ? { kind: "chamfer", width: p.bevel } : { kind: "straight" }, q),
      links,
      thin,
      chamfer: p.edge === "chamfer" && width < p.chamfer - 0.005 ? width : undefined,
    }
  })
}
