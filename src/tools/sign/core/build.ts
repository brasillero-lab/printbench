import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { closeNotches, letterEdge, plateText, QUALITY, type Quality } from "@/shared/lettering/build"
import { bounds, layText } from "@/shared/lettering/layout"
import { disc, drawLinks, linkLines, linkPieces, needsBar, pieceCount, plateBar, type Segment } from "@/shared/lettering/links"
import { SINK } from "@/shared/lettering/params"
import { raise } from "@/shared/lettering/relief"
import { fromLoops, hasFusedLetters, hasThinLetters, hasWeakJoints, letterSection, type LetterQuality } from "@/shared/lettering/section"
import { signedArea } from "@/shared/text/outline"
import {
  footing,
  letterBox,
  plateFrame,
  RECESS_RIM,
  restLine,
  SCREWS,
  validate,
  type Sign,
} from "./params"

/** Share of the letters' depth taken by the strip behind the tails, so they stand out in front of it. */
const STRIP = 0.4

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

const block = (wasm: ManifoldToplevel, x0: number, y0: number, x1: number, y1: number, s: Scope) =>
  s.own(new wasm.CrossSection([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]))

/**
 * What holds the screws of a sign with more than one line. On each side of their height, the plate is as wide as the
 * widest line there, from the middle of that line. A short line half way up would leave the ears on long, thin arms.
 */
function webs(wasm: ManifoldToplevel, p: Sign, middle: number, q: LetterQuality, s: Scope): CrossSection[] {
  const lines = layText(p, q).lines.map((line) => bounds(line.flat())).map((l) => ({ ...l, y: (l.y0 + l.y1) / 2 }))
  if (lines.length < 2) return []
  return [lines.filter((l) => l.y > middle), lines.filter((l) => l.y <= middle)].flatMap((half) => {
    if (!half.length) return []
    const { x0, x1, y } = half.reduce((a, b) => (b.x1 - b.x0 > a.x1 - a.x0 ? b : a))
    const t = p.thicken
    return [s.own(block(wasm, x0 - t, Math.min(y, middle), x1 + t, Math.max(y, middle), s).offset(p.margin, "Round", 2, q.segments))]
  })
}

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
  const { text, grown } = plateText(wasm, p, letters, q, s)
  const bar = plateBar(p.margin)
  // Close letters already meet. The others get a bar, cut at the margin so it never sticks out.
  const length = ([a, b]: Segment) => Math.hypot(a[0] - b[0], a[1] - b[1])
  // Near the top or the bottom of the text, a bar moves in to keep its full width.
  const inside = (l: Segment) => l.map(([x, y]): Vec2 => [x, Math.min(Math.max(y, frame.y0 + bar / 2), frame.y1 - bar / 2)]) as Segment
  const bars = linkPieces(text, bar).filter((l) => needsBar(length(l), p.margin))
  const joined = drawLinks(wasm, grown, bars.map(inside), bar, segments, s)
  const { x0, x1, y0, y1 } = frame
  const word = bars.length ? s.own(joined.intersect(block(wasm, x0, y0, x1, y1, s))) : joined
  const held = screws.length ? webs(wasm, p, screws[0][1], q, s) : []
  const ears = screws.map((at, i) => {
    // An arm runs to the text, or a round letter would hold the screw by a thin neck.
    const near = i ? Math.max(at[0] - reach - p.margin, 0) : Math.min(at[0] + reach + p.margin, 0)
    // One line can be lower than an ear, so there the arm narrows to the margin. Webs leave room for all of it.
    const arm = disc([near, at[1]], held.length ? reach : Math.min(reach, p.margin), segments)
    return s.own(wasm.CrossSection.hull([[...disc(at, reach, segments), ...arm]]))
  })
  const outline = ears.length ? s.own(wasm.CrossSection.union([word, ...held, ...ears])) : word
  const tied = drawLinks(wasm, outline, linkPieces(outline, reach), reach, segments, s)
  // Growing and shrinking back rounds the notches between letters.
  const loops = s.own(closeNotches(tied, p.margin / 2, segments, s).simplify(tolerance)).toPolygons()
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

/** Drops what is left of a letter that barely leaves the base: a sliver smaller than the dot of a 0.4 mm nozzle. */
function printable(wasm: ManifoldToplevel, letters: Manifold, depth: number, s: Scope) {
  const pieces = letters.decompose().map((m) => s.own(m))
  return wasm.Manifold.compose(pieces.filter((m) => m.volume() > 0.4 ** 2 * depth))
}

/**
 * Letters and body in print position: on their backs at z = 0, with the text readable from above. They overlap in
 * volume and `union` them for the printable solid. Parts built `apart`, one for each colour, only touch. The caller
 * owns both.
 */
export function buildParts(wasm: ManifoldToplevel, p: Sign, quality: Quality, apart = false): SignParts {
  const [issue] = Object.values(validate(p))
  if (issue) throw new MessageError(issue)
  const q = QUALITY[quality]
  return scoped((s) => {
    const joined = p.shape === "letters" && p.join === "joined"
    // Letters that barely touch in one resolution can be apart in another. So both qualities tie and trim the outline
    // of the file, and only the result loses points for the preview.
    const exact = letterSection(wasm, p, QUALITY.export, joined, s)
    const light = (c: CrossSection) => s.own(c.simplify(Math.max(0.03, Math.min(0.05, p.size / 400), p.size / 1000)))
    const drawn = (c: CrossSection) => (quality === "export" ? c : light(c))
    const box = letterBox(p)
    const { edge, chamfer } = letterEdge(p, () => exact, s)
    const info = {
      thin: hasThinLetters(wasm, p, QUALITY.preview, s),
      fused: p.shape === "letters" && p.join === "loose" && hasFusedLetters(wasm, exact, p, QUALITY.export, s),
      chamfer,
    }
    if (p.shape === "plate") {
      const section = drawn(exact)
      const { body, links } = buildPlate(wasm, p, section, q, s)
      const letters = s.own(raise(wasm, section, p.relief, edge, q, apart ? 0 : SINK))
      return { letters: letters.translate([0, 0, p.plateDepth]), body: s.keep(body), links, pieces: 1, ...info }
    }
    const draw = (letters: CrossSection, bridges: readonly Segment[]) => drawLinks(wasm, letters, bridges, p.link, QUALITY.export.segments, s)
    /** Ties the text to itself, and to the front of the base if there is one. */
    const tie = (letters: CrossSection, front?: CrossSection) => {
      const rows = layText(p, QUALITY.preview, joined).lines.map((line) => fromLoops(wasm, line.flat(), s))
      const across = linkLines(rows, p.link, s)
      const hung = draw(letters, across)
      const whole = front ? s.own(hung.add(front)) : hung
      // Fewer points make the search quick, as long as no gap closes.
      const quick = light(whole)
      const links = linkPieces(pieceCount(quick) === pieceCount(whole) ? quick : whole, p.link)
      return { tied: draw(hung, links), links: across.length + links.length }
    }
    if (p.shape === "stand") {
      const { front, body, line } = buildBase(wasm, p, q.segments, s)
      // The trim ends hidden tails inside the base and keeps wide bridges from coming out under it.
      const above = block(wasm, box.x0, line, box.x1, box.y1, s)
      const { tied, links } = tie(s.own(exact.intersect(above)), front)
      const word = s.own(tied.intersect(above))
      // On the exact outline: with fewer points, a sliver can look solid.
      const thin = info.thin || hasWeakJoints(s.own(word.add(front)), QUALITY.preview, s)
      const letters = s.own(raise(wasm, drawn(word), p.depth, edge, q))
      // The base stays whole. Cut the other way, the strip would fall apart between the letters.
      return { letters: apart ? printable(wasm, s.own(letters.subtract(body)), p.depth, s) : s.keep(letters), body: s.keep(body), links, pieces: 1, ...info, thin }
    }
    if (!joined) return { letters: raise(wasm, drawn(exact), p.depth, edge, q), links: 0, pieces: pieceCount(exact), ...info }
    const { tied, links } = tie(exact)
    // A bridge wider than the stroke it lands on would stick out of the text.
    const word = links ? s.own(tied.intersect(block(wasm, box.x0, box.y0, box.x1, box.y1, s))) : tied
    return { letters: raise(wasm, drawn(word), p.depth, edge, q), links, pieces: pieceCount(word), ...info, thin: info.thin || hasWeakJoints(word, QUALITY.preview, s) }
  })
}
