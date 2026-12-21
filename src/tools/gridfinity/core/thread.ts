import type {
  CrossSection,
  Manifold,
  ManifoldToplevel,
  Vec2,
} from "manifold-3d"

import type { Resolution } from "@/shared/geometry/shapes"

/**
 * ISO 68-1 basic profile, H = (√3 / 2) · P: crest flat P/8 at D, root flat P/4 at D1 = D − 1.082532 · P, 60° flanks.
 * ISO 724: M15 × 1.5 has d2 = D − 0.649519 P = 14.026 and D1 = 13.376.
 *
 * A section at z is the z0 section rotated by 360 · (z − z0) / P, so the solid is a twisted extrusion. Each layer turns
 * by exactly one angular step, so the profile corners (multiples of P/16) stay exact: 16k points per turn.
 */

export interface ThreadSpec {
  /** mm. */
  major: number
  /** mm. */
  pitch: number
}

/** [ISO 68-1] */
export function fundamentalHeight(pitch: number): number {
  return (Math.sqrt(3) / 2) * pitch
}

/** D1 = D − 2 · 5H/8. [ISO 68-1] */
export function basicMinor(t: ThreadSpec): number {
  return t.major - 2 * (5 / 8) * fundamentalHeight(t.pitch)
}

/** D2 = D − 2 · 3H/8. [ISO 68-1] */
export function basicPitchDiameter(t: ThreadSpec): number {
  return t.major - 2 * (3 / 8) * fundamentalHeight(t.pitch)
}

/** Crest centred on s = 0 (mod P). A radial offset δ moves the 30° flanks by δ / 2 along their normal. */
export function profileRadius(t: ThreadSpec, s: number, offset = 0): number {
  const P = t.pitch
  const u = ((s % P) + P) % P
  const d = Math.min(u, P - u)
  const crest = P / 16
  const root = (3 * P) / 8
  let r: number
  if (d <= crest) r = t.major / 2
  else if (d >= root) r = basicMinor(t) / 2
  else r = t.major / 2 - Math.sqrt(3) * (d - crest)
  return r + offset
}

/** Twice the arc step, a multiple of 16: preview 32, export 64 (sagitta 0.036 / 0.009 mm on the R7.5 crest). */
export function threadSegments(res: Resolution): number {
  return 16 * Math.max(2, Math.ceil(360 / (16 * 2 * res.arcStepDeg)))
}

/** Counter-clockwise. */
export function threadSectionPoints(
  t: ThreadSpec,
  z0: number,
  offset: number,
  n: number
): Vec2[] {
  const pts: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    const r = profileRadius(t, z0 - (t.pitch * i) / n, offset)
    pts.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return pts
}

/** The phase is absolute: any two rods of the same spec mesh wherever they are cut in z. */
export function threadedRod(
  wasm: ManifoldToplevel,
  t: ThreadSpec,
  z0: number,
  z1: number,
  offset: number,
  res: Resolution
): Manifold {
  const n = threadSegments(res)
  const h = z1 - z0
  const layers = Math.max(1, Math.round((h / t.pitch) * n))
  // Whole layers, so each layer turns one angular step.
  const twist = (360 * h) / t.pitch
  const section: CrossSection = new wasm.CrossSection([
    threadSectionPoints(t, z0, offset, n),
  ])
  try {
    const rod = section.extrude(h, layers - 1, twist)
    try {
      return rod.translate([0, 0, z0])
    } finally {
      rod.delete()
    }
  } finally {
    section.delete()
  }
}
