import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { closeNotches, disc, letterEdge, plateText, QUALITY, type Quality } from "@/shared/lettering/build"
import { drawLinks, pieceCount } from "@/shared/lettering/links"
import { SINK } from "@/shared/lettering/params"
import { raise } from "@/shared/lettering/relief"
import { fromLoops, hasThinLetters, letterSection, type LetterQuality } from "@/shared/lettering/section"
import { signedArea } from "@/shared/text/outline"
import { BLEND, frame, validate, type Keychain } from "./params"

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
    const { grown } = plateText(wasm, p, letters, q, s)
    // A bar between letters that already meet only widens the joint.
    links = Math.min(bars.length, pieceCount(grown) - 1)
    const tied = drawLinks(wasm, grown, bars, bar, segments, s)
    const closed = closeNotches(tied, p.margin / 2, segments, s)
    // Without the seat, slivers would hold a ring that sits across a gap.
    const seated = seat.length ? s.own(closed.add(fromLoops(wasm, [seat], s))) : closed
    // Neither the round ends of a bar nor the seat stick out of the plate.
    body = s.own(seated.intersect([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]))
  }
  const whole = filled(wasm, closeNotches(s.own(body.add(tab)), BLEND, segments, s), s)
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
    const { edge, chamfer } = letterEdge(p, () => (quality === "export" ? section : letterSection(wasm, p, QUALITY.export, false, s)), s)
    const { section: outline, links } = plateSection(wasm, p, section, q, s)
    const raised = s.own(raise(wasm, section, p.relief, edge, q, sink))
    return {
      letters: raised.translate([0, 0, p.plateDepth]),
      plate: raise(wasm, outline, p.plateDepth, p.bevel ? { kind: "chamfer", width: p.bevel } : { kind: "straight" }, q),
      links,
      thin,
      chamfer,
    }
  })
}
