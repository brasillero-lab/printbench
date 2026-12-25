import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon, Vec2 } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { layText } from "@/shared/lettering/layout"
import { drawLinks, fillLines, linkPieces, type Segment } from "@/shared/lettering/links"
import { commonHalfStroke, raise, type Edge } from "@/shared/lettering/relief"
import { fromLoops, hasThinStrokes, letterSection, type LetterQuality } from "@/shared/lettering/section"
import { signedArea } from "@/shared/text/outline"
import { BLEND, extent, frame, SINK, validate, type Keychain } from "./params"

export type Quality = "preview" | "export"
const QUALITY = {
  preview: { arcStepDeg: 12, rings: 6, segments: 32, tolerance: 0.03 },
  export: { arcStepDeg: 4, rings: 10, segments: 90, tolerance: 0.01 },
} as const

/** mm. A thinner bar between two words would snap in a pocket. */
const MIN_BAR = 4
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

const rect = (x0: number, y0: number, x1: number, y1: number): SimplePolygon[] => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]

/** Grows and shrinks back, which rounds inner corners and closes narrow notches. */
const close = (section: CrossSection, r: number, segments: number, s: Scope) =>
  s.own(s.own(section.offset(r, "Round", 2, segments)).offset(-r, "Round", 2, segments))

const filled = (wasm: ManifoldToplevel, section: CrossSection, s: Scope) =>
  fromLoops(wasm, section.toPolygons().filter((l) => signedArea(l) > 0), s)

function plateSection(wasm: ManifoldToplevel, p: Keychain, letters: CrossSection, { segments, tolerance }: LetterQuality, s: Scope) {
  const placed = frame(p)
  const { plate, centre, roller } = placed
  const { x0, x1, y0, y1 } = plate
  const outer = p.hole / 2 + p.wall
  let body: CrossSection
  let links = 0
  if (p.plate === "rect") {
    const centred = s.own(new wasm.CrossSection([roundedRectPoints(x1 - x0, y1 - y0, p.radius, { arcStepDeg: 360 / segments })]))
    body = s.own(centred.translate([(x0 + x1) / 2, (y0 + y1) / 2]))
  } else {
    const rows = layText(p, { arcStepDeg: 360 / segments }).lines.map((line) => fromLoops(wasm, line.flat(), s))
    const text = fillLines(wasm, letters, rows, s)
    const grown = s.own(s.own(text.offset(p.margin, "Round", 2, segments)).simplify(tolerance))
    const bar = Math.max(MIN_BAR, 2 * p.margin)
    // Close letters already meet. The others get a bar, cut at the margin so it never sticks out.
    const length = ([a, b]: Segment) => Math.hypot(a[0] - b[0], a[1] - b[1])
    // Near the top or the bottom of the text, a bar moves in to keep its full width.
    const inside = (l: Segment) => l.map(([x, y]): Vec2 => [x, Math.min(Math.max(y, y0 + bar / 2), y1 - bar / 2)]) as Segment
    const bars = linkPieces(text, bar).filter((l) => length(l) > 2 * Math.sqrt(Math.max(0, p.margin ** 2 - (MIN_BAR / 2) ** 2)))
    links = bars.filter((l) => length(l) > 2 * p.margin).length
    let tied = grown
    if (bars.length) {
      const drawn = s.own(drawLinks(wasm, grown, bars.map(inside), bar, segments, s).intersect(rect(x0, y0, x1, y1)))
      // A wide bar would bury the ring, so it stays below the ring's outer end.
      const [x, y] = centre
      const beyond = p.side === "top" ? rect(x - roller, y + outer, x + roller, y1 + 1) : p.side === "left" ? rect(x0 - 1, y - roller, x - outer, y + roller) : rect(x + outer, y - roller, x1 + 1, y + roller)
      tied = s.own(s.own(drawn.subtract(beyond)).add(grown))
    }
    body = close(tied, p.margin / 2, segments, s)
  }
  const tab = s.own(new wasm.CrossSection([disc(centre, outer, segments)]))
  const both = s.own(body.add(tab))
  // Over a gap between words the ring can miss the plate, so an arm as wide as the ring reaches it.
  const armed = drawLinks(wasm, both, linkPieces(both, outer), outer, segments, s)
  // The round ends of an arm would stick out of the announced size.
  const box = extent(placed, p)
  const kept = s.own(armed.intersect(rect(box.x0, box.y0, box.x1, box.y1)))
  const whole = filled(wasm, close(kept, BLEND, segments, s), s)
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
    const thin = hasThinStrokes(section, q, s)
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
