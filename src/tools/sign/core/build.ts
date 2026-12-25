import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { layText } from "@/shared/lettering/layout"
import { drawLinks, fillLines, linkLines, linkPieces, pieceCount, type Segment } from "@/shared/lettering/links"
import { commonHalfStroke, raise, type Edge } from "@/shared/lettering/relief"
import { fromLoops, hasFusedLetters, hasThinLetters, hasWeakJoints, letterSection, type LetterQuality } from "@/shared/lettering/section"
import { signedArea } from "@/shared/text/outline"
import {
  footing,
  letterBox,
  plateFrame,
  RECESS_RIM,
  restLine,
  SCREWS,
  SINK,
  validate,
  type Sign,
} from "./params"

export type Quality = "preview" | "export"
const QUALITY = {
  preview: { arcStepDeg: 12, chord: 0.1, rings: 5, segments: 32, tolerance: 0.03 },
  export: { arcStepDeg: 4, chord: 0.02, rings: 9, segments: 90, tolerance: 0.01 },
} as const

/** Share of the letters' depth taken by the strip behind the tails, so they stand out in front of it. */
const STRIP = 0.4
/** Share of the widest stroke that a chamfer may take, so that every sign keeps a flat top. */
const CHAMFER_SHARE = 0.8
/** mm. A thinner bar between two words would snap. */
const MIN_BAR = 4
/** mm that the outline of the preview may move to drop points. More on large letters, seen from farther away. */
const LIGHT = 0.05

export interface SignParts {
  letters: Manifold
  /** The plate or the desk base. */
  body?: Manifold
  /** Bars added to tie loose pieces together. */
  links: number
  /** Separate solids once letters and body are one. */
  pieces: number
  /** A stroke is narrower than two passes of a common nozzle. */
  thin: boolean
  /** Letters that should come out loose touch each other. */
  fused: boolean
  /** mm: the chamfer in use, when the strokes are too narrow for the requested one. */
  chamfer?: number
}

const disc = ([cx, cy]: readonly [number, number], r: number, segments: number): Vec2[] =>
  Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })

const block = (wasm: ManifoldToplevel, x0: number, y0: number, x1: number, y1: number, s: Scope) =>
  s.own(new wasm.CrossSection([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]))

/** The outline that follows the letters, always in one piece and without holes. */
function contourPlate(
  wasm: ManifoldToplevel,
  p: Sign,
  letters: CrossSection,
  frame: ReturnType<typeof plateFrame>,
  q: LetterQuality,
  s: Scope
) {
  const { segments, tolerance } = q
  const { screws, reach } = frame
  const rows = layText(p, q).lines.map((line) => fromLoops(wasm, line.flat(), s))
  const text = fillLines(wasm, letters, rows, s)
  const grown = s.own(s.own(text.offset(p.margin, "Round", 2, segments)).simplify(tolerance))
  const bar = Math.max(MIN_BAR, 2 * p.margin)
  // Close letters already meet. The others get a bar, cut at the margin so it never sticks out.
  const length = ([a, b]: Segment) => Math.hypot(a[0] - b[0], a[1] - b[1])
  // Near the top or the bottom of the text, a bar moves in to keep its full width.
  const inside = (l: Segment) => l.map(([x, y]): Vec2 => [x, Math.min(Math.max(y, frame.y0 + bar / 2), frame.y1 - bar / 2)]) as Segment
  const bars = linkPieces(text, bar).filter((l) => length(l) > 2 * Math.sqrt(Math.max(0, p.margin ** 2 - (MIN_BAR / 2) ** 2)))
  const joined = drawLinks(wasm, grown, bars.map(inside), bar, segments, s)
  const { x0, x1, y0, y1 } = frame
  const word = bars.length ? s.own(joined.intersect(block(wasm, x0, y0, x1, y1, s))) : joined
  const ears = screws.map((at, i) => {
    // An arm runs to the text, or a round letter would hold the screw by a thin neck.
    const inner: Vec2 = [at[0] + (i ? -1 : 1) * (reach + p.margin), at[1]]
    const arm = disc(inner, Math.min(reach, p.margin), segments)
    return s.own(wasm.CrossSection.hull([[...disc(at, reach, segments), ...arm]]))
  })
  const outline = ears.length ? s.own(wasm.CrossSection.union([word, ...ears])) : word
  const tied = drawLinks(wasm, outline, linkPieces(outline, reach), reach, segments, s)
  // Growing and shrinking back rounds the notches between letters.
  const soft = p.margin / 2
  const closed = s.own(s.own(tied.offset(soft, "Round", 2, segments)).offset(-soft, "Round", 2, segments))
  const loops = s.own(closed.simplify(tolerance)).toPolygons()
  return { section: fromLoops(wasm, loops.filter((l) => signedArea(l) > 0), s), links: bars.filter((l) => length(l) > 2 * p.margin).length }
}

function screwCutter(wasm: ManifoldToplevel, p: Sign, segments: number, s: Scope) {
  const { bore, head } = SCREWS[p.screw]
  const top = p.plateDepth
  const [b, h] = [bore / 2, head / 2]
  const rim = top - RECESS_RIM
  const half = s.own(
    new wasm.CrossSection([[[0, -1], [b, -1], [b, rim - (h - b)], [h, rim], [h, top + 1], [0, top + 1]]])
  )
  return s.own(half.revolve(segments))
}

function buildPlate(wasm: ManifoldToplevel, p: Sign, letters: CrossSection, q: LetterQuality, s: Scope) {
  const { segments } = q
  const frame = plateFrame(p, letterBox(p))
  let section: CrossSection
  let links = 0
  if (p.plate === "rect") {
    const { x0, x1, y0, y1 } = frame
    const at = s.own(
      new wasm.CrossSection([roundedRectPoints(x1 - x0, y1 - y0, p.radius, { arcStepDeg: 360 / segments })])
    )
    section = s.own(at.translate([(x0 + x1) / 2, (y0 + y1) / 2]))
  } else ({ section, links } = contourPlate(wasm, p, letters, frame, q, s))
  const slab = s.own(section.extrude(p.plateDepth))
  if (!frame.screws.length) return { body: slab, links }
  const tool = screwCutter(wasm, p, segments, s)
  const holes = frame.screws.map(([x, y]) => s.own(tool.translate([x, y, 0])))
  return { body: s.own(wasm.Manifold.difference([slab, ...holes])), links }
}

/** The base lies on its back, so only its front corners are rounded: at the back they would overhang the bed. */
function buildBase(wasm: ManifoldToplevel, p: Sign, segments: number, s: Scope) {
  const box = letterBox(p)
  const line = restLine(p, box)
  const half = (box.x1 - box.x0) / 2 + p.baseMargin
  const cx = (box.x0 + box.x1) / 2
  const r = p.radius
  const points: Vec2[] = [[cx - half, 0], [cx + half, 0]]
  const steps = r ? Math.ceil(segments / 4) : 0
  for (const side of [1, -1])
    for (let i = 0; i <= steps; i++) {
      const a = (Math.PI / 2) * (side > 0 ? i / (steps || 1) : 1 + i / (steps || 1))
      points.push([cx + side * (half - r) + r * Math.cos(a), p.baseDepth - r + r * Math.sin(a)])
    }
  const top = line + footing(p)
  const plan = s.own(new wasm.CrossSection([points]))
  const upright = s.own(plan.extrude(p.baseHeight + footing(p)))
  const slab = s.own(s.own(upright.rotate([90, 0, 0])).translate([0, top, 0]))
  const front = block(wasm, cx - half, line - p.baseHeight, cx + half, top, s)
  if (line === 0) return { front, body: slab, line }
  // Letters without a tail would float above the base. The strip carries them on the baseline.
  const strip = block(wasm, box.x0, line, box.x1, footing(p), s)
  return { front: s.own(front.add(strip)), body: s.own(slab.add(s.own(strip.extrude(STRIP * p.depth)))), line }
}

/**
 * Letters and body in print position: on their backs at z = 0, with the text readable from above. They overlap in
 * volume and `union` them for the printable solid. The caller owns both.
 */
export function buildParts(wasm: ManifoldToplevel, p: Sign, quality: Quality): SignParts {
  const [issue] = Object.values(validate(p))
  if (issue) throw new MessageError(issue)
  const q = QUALITY[quality]
  return scoped((s) => {
    const joined = p.shape === "letters" && p.join === "joined"
    const exact = letterSection(wasm, p, QUALITY.export, joined, s)
    // The same outline with fewer points. Letters that barely touch in one resolution can be apart in another, so the
    // preview is drawn from it, and the bridges and notes come from it at both qualities.
    const light = s.own(exact.simplify(Math.max(LIGHT, p.size / 1000)))
    const section = quality === "export" ? exact : light
    const box = letterBox(p)
    const width = p.edge === "chamfer" ? Math.min(p.chamfer, CHAMFER_SHARE * commonHalfStroke(light, s)) : 0
    const edge: Edge = p.edge === "chamfer" ? { kind: "chamfer", width } : { kind: p.edge }
    const info = {
      thin: hasThinLetters(wasm, p, QUALITY.preview, s),
      fused: p.shape === "letters" && p.join === "loose" && hasFusedLetters(wasm, light, p, QUALITY.preview, s),
      chamfer: width < p.chamfer - 0.005 && p.edge === "chamfer" ? width : undefined,
    }
    if (p.shape === "plate") {
      const { body, links } = buildPlate(wasm, p, section, q, s)
      const letters = s.own(raise(wasm, section, p.relief, edge, q, SINK))
      return { letters: letters.translate([0, 0, p.plateDepth]), body: s.keep(body), links, pieces: 1, ...info }
    }
    const draw = (letters: CrossSection, bridges: readonly Segment[]) => drawLinks(wasm, letters, bridges, p.link, q.segments, s)
    /** What ties the text to itself, and to the front of the base if there is one. */
    const findBridges = (letters: CrossSection, front?: CrossSection): Segment[] => {
      const rows = layText(p, QUALITY.preview, joined).lines.map((line) => fromLoops(wasm, line.flat(), s))
      const across = linkLines(rows, p.link, s)
      const hung = draw(letters, across)
      return [...across, ...linkPieces(front ? s.own(hung.add(front)) : hung, p.link)]
    }
    /** The text tied and trimmed, as drawn and as judged. */
    const finish = (bridges: readonly Segment[], trim: (c: CrossSection) => CrossSection) => {
      const word = trim(draw(section, bridges))
      return { word, judged: section === light ? word : trim(draw(light, bridges)) }
    }
    if (p.shape === "stand") {
      const { front, body, line } = buildBase(wasm, p, q.segments, s)
      // The trim ends hidden tails inside the base and keeps wide bridges from coming out under it.
      const above = block(wasm, box.x0, line, box.x1, box.y1, s)
      const bridges = findBridges(s.own(light.intersect(above)), front)
      const { word, judged } = finish(bridges, (c) => s.own(c.intersect(above)))
      const thin = info.thin || hasWeakJoints(s.own(judged.add(front)), QUALITY.preview, s)
      return { letters: raise(wasm, word, p.depth, edge, q), body: s.keep(body), links: bridges.length, pieces: 1, ...info, thin }
    }
    if (!joined) return { letters: raise(wasm, section, p.depth, edge, q), links: 0, pieces: pieceCount(light), ...info }
    const bridges = findBridges(light)
    // A bridge wider than the stroke it lands on would stick out of the text.
    const { word, judged } = finish(bridges, (c) => (bridges.length ? s.own(c.intersect(block(wasm, box.x0, box.y0, box.x1, box.y1, s))) : c))
    return { letters: raise(wasm, word, p.depth, edge, q), links: bridges.length, pieces: pieceCount(judged), ...info, thin: info.thin || hasWeakJoints(judged, QUALITY.preview, s) }
  })
}
