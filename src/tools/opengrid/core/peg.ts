import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { arcPoints } from "./board"
import {
  PEG_FLANK_FILLET,
  PEG_HEIGHT,
  PEG_LOBE_CENTER,
  PEG_LOBE_RADIUS,
  PEG_TIP_FILLET,
  PEG_V_APEX,
  PEG_V_HALF_DEG,
  PEG_WAIST_CENTER,
  PEG_WAIST_RADIUS,
} from "./dimensions"
import { OPENGRID_RESOLUTION, type Quality } from "./quality"

/** Peg extent across the seam at offset 0: the round end at u = −5, the V end's fillet tops at u = 4.922715. */
export function pegExtent(offset: number): { s: number; u: [number, number] } {
  const tip = tipFilletCentre()
  return { s: PEG_LOBE_RADIUS + offset, u: [-PEG_LOBE_CENTER - PEG_LOBE_RADIUS - offset, tip[1] + PEG_TIP_FILLET + offset] }
}

/** The R0.5 fillet inside both the +u lobe and the V flank: 2.0 from the lobe centre and 0.5 from the flank. */
function tipFilletCentre(): Vec2 {
  const a = (PEG_V_HALF_DEG * Math.PI) / 180
  const r = PEG_LOBE_RADIUS - PEG_TIP_FILLET
  // With the centre at lobe + r·(cos θ, sin θ): r·cos(θ + a) = fillet + (lobe − apex)·sin a.
  const theta = Math.acos((PEG_TIP_FILLET + (PEG_LOBE_CENTER - PEG_V_APEX) * Math.sin(a)) / r) - a
  return [r * Math.cos(theta), PEG_LOBE_CENTER + r * Math.sin(theta)]
}

/**
 * The peg outline in (s, u), counter-clockwise: s along the board edge, u across the seam (u = 0). The round
 * lobe at −u, straight flanks, R0.5 into the R3.25 waist scallops, the +u lobe, R0.5 into the V relief.
 */
export function pegOutlinePoints(segments: number): Vec2[] {
  const r = PEG_LOBE_RADIUS
  const waist: Vec2 = [PEG_WAIST_CENTER, 0]
  const filletS = r - PEG_FLANK_FILLET
  const filletU = Math.sqrt((PEG_WAIST_RADIUS + PEG_FLANK_FILLET) ** 2 - (PEG_WAIST_CENTER - filletS) ** 2)
  const toWaist = (u: number): Vec2 => {
    const d = PEG_WAIST_RADIUS + PEG_FLANK_FILLET
    return [filletS + (PEG_FLANK_FILLET * (PEG_WAIST_CENTER - filletS)) / d, u - (PEG_FLANK_FILLET * u) / d]
  }
  const tip = tipFilletCentre()
  const lobe: Vec2 = [0, PEG_LOBE_CENTER]
  const k = r / (r - PEG_TIP_FILLET)
  const lobeTip: Vec2 = [tip[0] * k, PEG_LOBE_CENTER + (tip[1] - PEG_LOBE_CENTER) * k]
  const a = (PEG_V_HALF_DEG * Math.PI) / 180
  // Foot of the perpendicular from the fillet centre to the +s V flank.
  const along = (tip[0] * Math.sin(a) + (tip[1] - PEG_V_APEX) * Math.cos(a))
  const flankTip: Vec2 = [along * Math.sin(a), PEG_V_APEX + along * Math.cos(a)]
  const lower = toWaist(-filletU)
  const upper = toWaist(filletU)
  const half: Vec2[] = [
    ...arcPoints([0, -PEG_LOBE_CENTER], r, [0, -PEG_LOBE_CENTER - r], [r, -PEG_LOBE_CENTER], segments),
    ...arcPoints([filletS, -filletU], PEG_FLANK_FILLET, [r, -filletU], lower, segments),
    ...arcPoints(waist, PEG_WAIST_RADIUS, lower, upper, segments).slice(1, -1),
    ...arcPoints([filletS, filletU], PEG_FLANK_FILLET, upper, [r, filletU], segments),
    ...arcPoints(lobe, r, [r, PEG_LOBE_CENTER], lobeTip, segments),
    ...arcPoints(tip, PEG_TIP_FILLET, lobeTip, flankTip, segments).slice(1),
    [0, PEG_V_APEX],
  ]
  // Mirrored across s = 0, without the two points on the axis.
  const mirrored = half
    .slice(1, -1)
    .reverse()
    .map(([s, u]): Vec2 => [-s, u])
  return [...half, ...mirrored]
}

/** `offset` grows (+) or shrinks (−) the outline in its plane, mm; the height stays 2.2. */
export function pegSection(wasm: ManifoldToplevel, offset: number, quality: Quality): CrossSection {
  const segments = OPENGRID_RESOLUTION[quality].circleSegments
  const exact = wasm.CrossSection.ofPolygons([pegOutlinePoints(segments)])
  if (offset === 0) return exact
  try {
    return exact.offset(offset, "Round", 2, segments)
  } finally {
    exact.delete()
  }
}

/** Seam at u = 0 on the y axis, s along x, printed flat on z = 0. */
export function buildPeg(wasm: ManifoldToplevel, offset: number, quality: Quality): Manifold {
  return scoped((s) => s.own(pegSection(wasm, offset, quality)).extrude(PEG_HEIGHT))
}
