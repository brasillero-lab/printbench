import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { FOOT_DROP, FOOT_THICKNESS, SLOT_END_RADIUS, SLOT_HEIGHT, TONGUE_EMBED, TONGUE_HEIGHT } from "./conventions"
import type { FitSettings } from "./params"

/** Half the slot's height at a distance x (≤ the end radius) from its centre line, where the end arcs bound it. */
export function slotHalfOpening(x: number): number {
  return SLOT_HEIGHT / 2 - SLOT_END_RADIUS + Math.sqrt(SLOT_END_RADIUS ** 2 - x ** 2)
}

/**
 * How far the tongue's bottom sits below the slot centre: its corners at x = ±w/2 rest on the lower arc.
 */
export function seatDepth(tongueWidth: number): number {
  return slotHalfOpening(tongueWidth / 2)
}

/** From the board's front face to the foot's inner face. */
export function footDepth(fit: FitSettings): number {
  return fit.thickness + fit.clearance
}

/** An axis-aligned rectangle in the installed (y, z) plane. */
export interface Block {
  y: readonly [number, number]
  z: readonly [number, number]
}

/** The seated tongue and foot. Both are w wide in x; they overlap where the foot meets the bar. */
export function engagementBlocks(fit: FitSettings): { bar: Block; foot: Block } {
  const q = seatDepth(fit.tongueWidth)
  const d = footDepth(fit)
  const back = d + FOOT_THICKNESS
  return {
    // Through the slot, from inside the body to the back of the foot.
    bar: { y: [-TONGUE_EMBED, back], z: [-q, -q + TONGUE_HEIGHT] },
    // Behind the board, inner face on y = D, hanging below the bar.
    foot: { y: [d, back], z: [-q - FOOT_DROP, -q + TONGUE_HEIGHT] },
  }
}

export function tongueTop(fit: FitSettings): number {
  return engagementBlocks(fit).bar.z[1]
}

/** The seated z range of the tongue and foot together. */
export function engagementSpan(fit: FitSettings): [number, number] {
  const { bar, foot } = engagementBlocks(fit)
  return [Math.min(bar.z[0], foot.z[0]), Math.max(bar.z[1], foot.z[1])]
}

/**
 * How far the part is raised to go in or come out: the lift that centres the tongue-and-foot span in the slot's
 * opening over the tongue width, which is symmetric about z = 0.
 */
export function entryLift(fit: FitSettings): number {
  const [lo, hi] = engagementSpan(fit)
  return -(lo + hi) / 2
}

/** Room left at each end of that opening with the part lifted (mm); negative when the span doesn't pass. */
export function entryMargin(fit: FitSettings): number {
  const [lo, hi] = engagementSpan(fit)
  return seatDepth(fit.tongueWidth) - (hi - lo) / 2
}

function blockSection(wasm: ManifoldToplevel, b: Block, s: Scope): CrossSection {
  const [y0, y1] = b.y
  const [z0, z1] = b.z
  return s.own(
    new wasm.CrossSection([
      [
        [y0, z0],
        [y1, z0],
        [y1, z1],
        [y0, z1],
      ],
    ])
  )
}

/** mm: how far `simplify` may move a vertex; far below any arc's sagitta at export resolution. */
export const STRAIGHT = 1e-6

/** The tongue and foot as one region of the installed (y, z) plane. */
export function tongueSection(wasm: ManifoldToplevel, fit: FitSettings, s: Scope): CrossSection {
  const { bar, foot } = engagementBlocks(fit)
  const both = s.own(blockSection(wasm, bar, s).add(blockSection(wasm, foot, s)))
  // The union keeps the foot's corner on the bar's edge as a straight-through vertex.
  return s.own(both.simplify(STRAIGHT))
}

/** A region of the installed (y, z) plane, extruded across x0 ≤ x ≤ x1. */
export function extrudeAcrossX(profile: CrossSection, x0: number, x1: number, s: Scope): Manifold {
  const prism = s.own(profile.extrude(x1 - x0))
  const shifted = s.own(prism.translate([0, 0, x0]))
  // The extrusion's (X, Y, Z) become installed (y, z, x).
  return shifted.rotate([90, 0, 90])
}

/** One tongue and foot, w wide, centred on x = 0; the caller translates it to each engaged slot. */
export function tongueTemplate(wasm: ManifoldToplevel, fit: FitSettings, s: Scope): Manifold {
  const w = fit.tongueWidth / 2
  return extrudeAcrossX(tongueSection(wasm, fit, s), -w, w, s)
}
