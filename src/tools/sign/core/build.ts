import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { drawLinks, linkPieces, pieceCount } from "@/shared/lettering/links"
import { raise, type Edge } from "@/shared/lettering/relief"
import { fromLoops, hasThinStrokes, letterSection, SMOOTH } from "@/shared/lettering/section"
import { signedArea } from "@/shared/text/outline"
import {
  footing,
  letterBox,
  plateFrame,
  RECESS_RIM,
  SCREWS,
  SINK,
  validate,
  type Sign,
} from "./params"

export type Quality = "preview" | "export"
const QUALITY = {
  preview: { arcStepDeg: 12, rings: 6, segments: 32, tolerance: 0.03 },
  export: { arcStepDeg: 4, rings: 10, segments: 90, tolerance: 0.01 },
} as const

/** mm: past the longest text at the largest size. */
const REACH = 1e5
/** mm. A thinner bar between two words would snap. */
const MIN_BAR = 4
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
}

const disc = ([cx, cy]: readonly [number, number], r: number, segments: number): Vec2[] =>
  Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })

/** The outline that follows the letters, always in one piece and without holes. */
function contourPlate(
  wasm: ManifoldToplevel,
  p: Sign,
  letters: CrossSection,
  frame: ReturnType<typeof plateFrame>,
  segments: number,
  s: Scope
) {
  const { screws, reach } = frame
  const grown = s.own(letters.offset(p.margin, "Round", 2, segments))
  const bar = Math.max(MIN_BAR, 2 * p.margin)
  // Closer letters already meet. The others get a bar, cut at the margin so it never sticks out.
  const links =
    pieceCount(grown) > 1
      ? linkPieces(letters, bar).filter(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 2 * p.margin)
      : []
  const joined = drawLinks(wasm, grown, links, bar, segments, s)
  const { x0, x1, y0, y1 } = frame
  const area = s.own(new wasm.CrossSection([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]))
  const word = links.length ? s.own(joined.intersect(area)) : joined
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
  const loops = s.own(closed.simplify(SMOOTH)).toPolygons()
  return { section: fromLoops(wasm, loops.filter((l) => signedArea(l) > 0), s), links: links.length }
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

function buildPlate(wasm: ManifoldToplevel, p: Sign, letters: CrossSection, segments: number, s: Scope) {
  const frame = plateFrame(p, letterBox(p))
  let section: CrossSection
  let links = 0
  if (p.plate === "rect") {
    const { x0, x1, y0, y1 } = frame
    const at = s.own(
      new wasm.CrossSection([roundedRectPoints(x1 - x0, y1 - y0, p.radius, { arcStepDeg: 360 / segments })])
    )
    section = s.own(at.translate([(x0 + x1) / 2, (y0 + y1) / 2]))
  } else ({ section, links } = contourPlate(wasm, p, letters, frame, segments, s))
  const slab = s.own(section.extrude(p.plateDepth))
  if (!frame.screws.length) return { body: slab, links }
  const tool = screwCutter(wasm, p, segments, s)
  const holes = frame.screws.map(([x, y]) => s.own(tool.translate([x, y, 0])))
  return { body: s.own(wasm.Manifold.difference([slab, ...holes])), links }
}

/** The base lies on its back, so only its front corners are rounded: at the back they would overhang the bed. */
function buildBase(wasm: ManifoldToplevel, p: Sign, segments: number, s: Scope) {
  const box = letterBox(p)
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
  const foot = footing(p)
  const front = s.own(new wasm.CrossSection([[[cx - half, -p.baseHeight], [cx + half, -p.baseHeight], [cx + half, foot], [cx - half, foot]]]))
  const plan = s.own(new wasm.CrossSection([points]))
  const upright = s.own(plan.extrude(p.baseHeight + foot))
  return { front, body: s.own(s.own(upright.rotate([90, 0, 0])).translate([0, foot, 0])) }
}

/**
 * Letters and body in print position: on their backs at z = 0, with the text readable from above. They overlap in
 * volume and `union` them for the printable solid. The caller owns both.
 */
export function buildParts(wasm: ManifoldToplevel, p: Sign, quality: Quality): SignParts {
  const [issue] = Object.values(validate(p))
  if (issue) throw new MessageError(issue)
  const q = QUALITY[quality]
  const edge: Edge = p.edge === "chamfer" ? { kind: "chamfer", width: p.chamfer } : { kind: p.edge }
  return scoped((s) => {
    const section = letterSection(wasm, p, q, p.shape === "letters" && p.join === "joined", s)
    const thin = hasThinStrokes(section, q, s)
    if (p.shape === "plate") {
      const { body, links } = buildPlate(wasm, p, section, q.segments, s)
      const letters = s.own(raise(wasm, section, p.relief, edge, q, SINK))
      return { letters: letters.translate([0, 0, p.plateDepth]), body: s.keep(body), links, pieces: 1, thin }
    }
    if (p.shape === "stand") {
      const { front, body } = buildBase(wasm, p, q.segments, s)
      // Tails such as the one on g would be buried in the base, or come out under a low one.
      const standing = s.own(section.intersect([[[-REACH, 0], [REACH, 0], [REACH, REACH], [-REACH, REACH]]]))
      const links = linkPieces(s.own(standing.add(front)), p.link)
      const tied = drawLinks(wasm, standing, links, p.link, q.segments, s)
      return { letters: raise(wasm, tied, p.depth, edge, q), body: s.keep(body), links: links.length, pieces: 1, thin }
    }
    const links = p.join === "joined" ? linkPieces(section, p.link) : []
    const tied = drawLinks(wasm, section, links, p.link, q.segments, s)
    return { letters: raise(wasm, tied, p.depth, edge, q), links: links.length, pieces: pieceCount(tied), thin }
  })
}
