import type { Manifold, ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"

import { formatNumber } from "@/shared/format"
import { scoped, type Scope } from "@/shared/geometry/scope"
import type { FontId } from "@/shared/text/fonts"
import { blockContours, layoutText } from "@/shared/text/layout"
import { arcPoints, composeDisjoint, frameRing, type QuarterTurn } from "./board"
import {
  CORNER_CUT,
  CORNER_CUT_CHAMFER,
  FRAME_PROFILE,
  FULL_THICKNESS,
  PITCH,
  SNAP_FULL_HEIGHT,
  SNAP_FULL_NUB_ROOTS,
  SNAP_LABEL_CAP,
  SNAP_LABEL_DEPTH,
  SNAP_LABEL_MARGIN,
  SNAP_LIP_THICKNESS,
  SNAP_LITE_HEIGHT,
  SNAP_LITE_NUB_ROOTS,
  SNAP_NUB_BLEND_RADIUS,
  SNAP_NUB_PROJECTION,
  SNAP_NUB_RAMP_RUN,
  SNAP_NUB_ROOT_WIDTH,
  SNAP_NUB_TIP,
  SNAP_NUB_TIP_WIDTH,
  SNAP_SLIT_FROM_FRONT,
  SNAP_SLIT_HEIGHT,
  SNAP_SLIT_LENGTH,
  SNAP_SLOT_BRIDGE,
  SNAP_SLOT_LENGTH,
  SNAP_SLOT_OFFSET,
  SNAP_SLOT_WIDTH,
} from "./dimensions"
import { loft } from "./loft"
import type { BoardVariant, SnapParams } from "./params"
import { OPENGRID_RESOLUTION, type Quality } from "./quality"

const OVERCUT = 1

const QUARTER_TURNS: readonly QuarterTurn[] = [0, 1, 2, 3]

export function snapHeight(variant: BoardVariant): number {
  return variant === "full" ? SNAP_FULL_HEIGHT : SNAP_LITE_HEIGHT
}

/** Half the board's narrowest opening (the 25.0 land). */
const LAND_HALF = PITCH / 2 - Math.max(...FRAME_PROFILE.map(([u]) => u))

/** Distance from the cell axis to the board opening's corner face at Full height z, on the front bevel (z ≥ 5.4). */
function boardCornerFront(zFull: number): number {
  return (PITCH / 2) * Math.SQRT2 - CORNER_CUT + Math.max(0, zFull - (FULL_THICKNESS - CORNER_CUT_CHAMFER))
}

export interface SnapSection {
  /** Snap z. */
  z: number
  /** Half across flats. */
  half: number
  /** Distance from the axis to the corner face. */
  corner: number
}

/**
 * Body sections, bottom to top. The flats and the body corner faces sit `clearance` inside the board's land and
 * groove corner; the lip's corner faces lie on the board's front corner bevel (the seat that stops the snap flush),
 * so the lip keeps its measured 15.229141 corner whatever the clearance.
 */
export function snapSections(p: SnapParams): SnapSection[] {
  const h = snapHeight(p.variant)
  const half = LAND_HALF - p.clearance
  // Snap z → Full board z when seated flush.
  const toFull = (z: number) => z + FULL_THICKNESS - h
  const lipBottom = h - SNAP_LIP_THICKNESS
  const lipCorner = boardCornerFront(toFull(lipBottom))
  const body = boardCornerFront(0) - p.clearance
  const rampStart = lipBottom - (lipCorner - body)
  return [
    { z: 0, half, corner: body },
    { z: rampStart, half, corner: body },
    { z: lipBottom, half, corner: lipCorner },
    { z: h, half, corner: lipCorner },
  ]
}

/** Snap z of the band where a nub stands at its full SNAP_NUB_TIP. */
export function nubBand(variant: BoardVariant): [number, number] {
  const [lo, hi] = variant === "full" ? SNAP_FULL_NUB_ROOTS : SNAP_LITE_NUB_ROOTS
  return [lo + SNAP_NUB_RAMP_RUN, hi - SNAP_NUB_RAMP_RUN]
}

/**
 * Nub plan half-width for the +x side, [x, y] from the tip line in to `inner`: the tip flat, the R15 blend, the straight
 * flank to the 10.8 root, then straight in, so a smaller body keeps the 10.8 root.
 */
export function nubPlanHalf(inner: number, segments: number): Vec2[] {
  const tip = SNAP_NUB_TIP
  const root: Vec2 = [tip - SNAP_NUB_PROJECTION, SNAP_NUB_ROOT_WIDTH / 2]
  const corner: Vec2 = [tip, SNAP_NUB_TIP_WIDTH / 2]
  const len = Math.hypot(root[0] - corner[0], root[1] - corner[1])
  const along: Vec2 = [(root[0] - corner[0]) / len, (root[1] - corner[1]) / len]
  // Tangent length of a fillet between the tip line (direction −y from the corner) and the flank.
  const angle = Math.acos(along[1])
  const t = SNAP_NUB_BLEND_RADIUS * Math.tan(angle / 2)
  const onTip: Vec2 = [tip, corner[1] - t]
  const onFlank: Vec2 = [corner[0] + t * along[0], corner[1] + t * along[1]]
  const centre: Vec2 = [tip - SNAP_NUB_BLEND_RADIUS, onTip[1]]
  return [...arcPoints(centre, SNAP_NUB_BLEND_RADIUS, onTip, onFlank, segments), root, [inner, root[1]]]
}

/**
 * One nub on the +x side: a rectangle across it at each plan sample, from the lower ramp to the upper one, which both
 * run in to `inner`. On the Lite snap the lower ramp would pass below the insertion end: it stops on z = 0 there.
 */
export function nubTemplate(wasm: ManifoldToplevel, variant: BoardVariant, inner: number, segments: number): Manifold {
  return loft(wasm, nubRings(variant, inner, segments))
}

/** The rings of `nubTemplate`, tip line first. */
export function nubRings(variant: BoardVariant, inner: number, segments: number): Vec3[][] {
  const [b0, b1] = nubBand(variant)
  // z per mm of x along a ramp.
  const slope = SNAP_NUB_RAMP_RUN / SNAP_NUB_PROJECTION
  const samples = nubPlanHalf(inner, segments).reverse()
  const floor = SNAP_NUB_TIP - b0 / slope
  const k = samples.findIndex(([x]) => x > floor)
  // Compared in Float32: a floor ring that rounds onto a neighbour would give the loft zero-area faces.
  const f32 = Math.fround
  if (k > 0 && f32(samples[k - 1][0]) < f32(floor) && f32(floor) < f32(samples[k][0])) {
    const [[x0, y0], [x1, y1]] = [samples[k - 1], samples[k]]
    samples.splice(k, 0, [floor, y0 + ((y1 - y0) * (floor - x0)) / (x1 - x0)])
  }
  const across = ([x, y]: Vec2): Vec3[] => {
    const lo = Math.max(0, b0 - (SNAP_NUB_TIP - x) * slope)
    const hi = b1 + (SNAP_NUB_TIP - x) * slope
    return [
      [x, y, lo],
      [x, y, hi],
      [x, -y, hi],
      [x, -y, lo],
    ]
  }
  return samples.map(across)
}

/** Counter-clockwise: the R0.3 end at −y, then the one at +y. */
function capsulePoints(segments: number): Vec2[] {
  const r = SNAP_SLOT_WIDTH / 2
  const c = SNAP_SLOT_LENGTH / 2 - r
  const steps = Math.max(2, Math.ceil(segments / 2))
  const end = (cy: number, from: number): Vec2[] =>
    Array.from({ length: steps + 1 }, (_, i): Vec2 => {
      const a = from + (Math.PI * i) / steps
      return [SNAP_SLOT_OFFSET + r * Math.cos(a), cy + r * Math.sin(a)]
    })
  return [...end(-c, Math.PI), ...end(c, 0)]
}

/** The +x flex cut: a capsule slot open at the insertion end, joined to the outside by the slit under the front. */
function flexCutTemplate(wasm: ManifoldToplevel, h: number, segments: number): Manifold {
  const slitTop = h - SNAP_SLIT_FROM_FRONT
  const outside = SNAP_NUB_TIP + OVERCUT
  return scoped((s) => {
    const capsule = s.own(wasm.CrossSection.ofPolygons([capsulePoints(segments)]))
    const slot = s.own(s.own(capsule.extrude(h - SNAP_SLOT_BRIDGE + OVERCUT)).translate([0, 0, -OVERCUT]))
    const slit = s.own(
      s.own(wasm.Manifold.cube([outside - SNAP_SLOT_OFFSET, SNAP_SLIT_LENGTH, SNAP_SLIT_HEIGHT])).translate([SNAP_SLOT_OFFSET, -SNAP_SLIT_LENGTH / 2, slitTop - SNAP_SLIT_HEIGHT])
    )
    return slot.add(slit)
  })
}

/** The body without nubs or flex cuts: the flats and corner faces lofted through `snapSections`. */
export function snapBody(wasm: ManifoldToplevel, p: SnapParams): Manifold {
  return loft(wasm, snapSections(p).map((x) => frameRing(x.half, x.corner * Math.SQRT2, x.z)))
}

export const SNAP_LABEL_FONT: FontId = "barlow-condensed"

export function snapClearanceLabel(clearance: number): string {
  return formatNumber(clearance, 2, 2)
}

/**
 * Deboss cutter on the snap's insertion face (z = 0 in snap coordinates) so that after `buildSnapForPrint` rotates
 * 180° around X and translates by H, the text reads upright left-to-right on the top print face. Needs SNAP_LABEL_FONT loaded.
 */
function snapLabelCutter(wasm: ManifoldToplevel, text: string, quality: Quality, s: Scope): Manifold {
  const maxSpan = 2 * (SNAP_SLOT_OFFSET - SNAP_SLOT_WIDTH / 2 - SNAP_LABEL_MARGIN)
  const first = layoutText(SNAP_LABEL_FONT, [text], SNAP_LABEL_CAP, "center")
  const w = first.box.x1 - first.box.x0
  const h = first.box.y1 - first.box.y0
  const shrink = Math.min(1, w > 0 ? maxSpan / w : 1, h > 0 ? maxSpan / h : 1)
  const block = shrink < 1 ? layoutText(SNAP_LABEL_FONT, [text], SNAP_LABEL_CAP * shrink, "center") : first
  const cx = (block.box.x0 + block.box.x1) / 2
  const cy = (block.box.y0 + block.box.y1) / 2
  const contours = blockContours(SNAP_LABEL_FONT, block, OPENGRID_RESOLUTION[quality].text, ([u, v]): Vec2 => [u - cx, v - cy])
  const section = s.own(new wasm.CrossSection(contours, "NonZero"))
  const extruded = s.own(section.extrude(SNAP_LABEL_DEPTH + OVERCUT))
  const shifted = s.own(extruded.translate([0, 0, -SNAP_LABEL_DEPTH]))
  return s.own(shifted.rotate([180, 0, 0]))
}

/** Snap coordinates: insertion end on z = 0, front face up at z = H, centred on the cell axis. */
export function buildSnap(wasm: ManifoldToplevel, p: SnapParams, quality: Quality): Manifold {
  const segments = OPENGRID_RESOLUTION[quality].circleSegments
  const h = snapHeight(p.variant)
  return scoped((s) => {
    const body = s.own(snapBody(wasm, p))
    // Starts inside the body (and outside the slots) so the nub's root merges into the flat.
    const nub = s.own(nubTemplate(wasm, p.variant, LAND_HALF - p.clearance - 0.2, segments))
    const nubs = s.own(composeDisjoint(wasm, [nub], QUARTER_TURNS.map((turn) => ({ template: 0, at: [0, 0] as Vec2, turn }))))
    const cut = s.own(flexCutTemplate(wasm, h, segments))
    const flexCutter = s.own(composeDisjoint(wasm, [cut], QUARTER_TURNS.map((turn) => ({ template: 0, at: [0, 0] as Vec2, turn }))))
    const cutter = p.label ? s.own(flexCutter.add(snapLabelCutter(wasm, p.label, quality, s))) : flexCutter
    return s.own(body.add(nubs)).subtract(cutter)
  })
}

/** Printed front face down (the flattest face, and the lip needs no support), centred, on z = 0. */
export function buildSnapForPrint(wasm: ManifoldToplevel, p: SnapParams, quality: Quality): Manifold {
  return scoped((s) => {
    const snap = s.own(buildSnap(wasm, p, quality))
    return s.own(snap.rotate([180, 0, 0])).translate([0, 0, snapHeight(p.variant)])
  })
}
