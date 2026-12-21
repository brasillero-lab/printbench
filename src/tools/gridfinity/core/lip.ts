import { arcSteps, type Resolution } from "@/shared/geometry/shapes"
import { LIP_DEPTH, LIP_NOMINAL_HEIGHT, LIP_PROFILE } from "./spec"

/**
 * Every lip option keeps the spec receiving profile wherever a stacked foot bears or is guided.
 * Rounded top at 4.4 − R·√2 (3.5515 for R0.6, spec).
 * Profile points {d, z}: d inset from the outer envelope, z above the body top 7N.
 */

export type LipStyle = "normal" | "reduced" | "minimum"
export type LipTop = "flat" | "rounded"

export interface LipShape {
  style: LipStyle
  top: LipTop
  truncation: number
  filletRadius: number
  notches: boolean
}

export interface ProfilePt {
  d: number
  z: number
}

const SQRT2 = Math.SQRT2

export function lipTopHeight(l: LipShape): number {
  return l.top === "rounded" ? LIP_NOMINAL_HEIGHT - l.filletRadius * SQRT2 : LIP_NOMINAL_HEIGHT - l.truncation
}

export function lipTopInset(l: LipShape): number {
  return l.top === "rounded" ? l.filletRadius : l.truncation
}

/** Tangent inset ≤ 1.9: 1.9 / (1 + 1/√2). */
export const MAX_LIP_FILLET_RADIUS = LIP_PROFILE.upperChamfer / (1 + 1 / SQRT2)

export function lipInnerInset(style: LipStyle): number {
  return style === "normal" ? LIP_DEPTH : style === "reduced" ? LIP_DEPTH - LIP_PROFILE.lowerChamfer : 0
}

const VERTICAL_TOP: ProfilePt = {
  d: LIP_DEPTH - LIP_PROFILE.lowerChamfer,
  z: LIP_PROFILE.lowerChamfer + LIP_PROFILE.vertical,
}

/** θ in degrees from the outward direction: 0 on the outer face, 90 at the apex, 135 on the chamfer. */
function arcPoint(r: number, deg: number): ProfilePt {
  const zc = LIP_NOMINAL_HEIGHT - r - r * SQRT2
  const a = (deg * Math.PI) / 180
  if (deg === 90) return { d: r, z: zc + r }
  return { d: r - r * Math.cos(a), z: zc + r * Math.sin(a) }
}

export function lipOuterTop(l: LipShape, res: Resolution): ProfilePt[] {
  if (l.top === "flat") return [{ d: 0, z: lipTopHeight(l) }]
  const n = arcSteps(90, l.filletRadius, res)
  return Array.from({ length: n + 1 }, (_, i) => arcPoint(l.filletRadius, (90 * i) / n))
}

/** The last point extends above the part so the pocket cuts through the top. */
export function lipUpperProfile(l: LipShape, res: Resolution): ProfilePt[] {
  if (l.top === "flat") return [VERTICAL_TOP, { d: 0, z: LIP_NOMINAL_HEIGHT }]
  const r = l.filletRadius
  const n = arcSteps(45, r, res)
  const arc = Array.from({ length: n + 1 }, (_, i) => arcPoint(r, 135 - (45 * i) / n))
  const apex = arc[arc.length - 1]
  return dedupe([VERTICAL_TOP, ...arc, { d: apex.d - 1, z: apex.z + 1 }])
}

/** At the largest radius the arc meets the chamfer exactly at the vertical's top, and a loft needs strictly rising sections. */
function dedupe(pts: ProfilePt[]): ProfilePt[] {
  const out: ProfilePt[] = []
  for (const pt of pts) {
    const last = out[out.length - 1]
    if (last && pt.z - last.z < 1e-9 && Math.abs(pt.d - last.d) < 1e-9) continue
    out.push(pt)
  }
  return out
}

export function lipArcTangentInset(r: number): number {
  return r * (1 + 1 / SQRT2)
}

function lowerProfile(style: LipStyle): ProfilePt[] {
  if (style === "reduced") return [{ d: VERTICAL_TOP.d, z: 0 }, VERTICAL_TOP]
  return [{ d: LIP_DEPTH, z: 0 }, { d: LIP_DEPTH - LIP_PROFILE.lowerChamfer, z: LIP_PROFILE.lowerChamfer }, VERTICAL_TOP]
}

export const ABOVE_LIP = LIP_NOMINAL_HEIGHT + 1

/** d non-increasing as z rises. With notches the vertical goes straight up; the upper part is cut per cell. */
export function lipPocketProfile(l: LipShape, res: Resolution): ProfilePt[] {
  const lower = lowerProfile(l.style)
  if (l.notches) return [...lower, { d: VERTICAL_TOP.d, z: ABOVE_LIP }]
  return [...lower, ...lipUpperProfile(l, res).slice(1)]
}

export function lipCellPocket(l: LipShape, res: Resolution): ProfilePt[] {
  return lipUpperProfile(l, res)
}

/** One stack with the crossing as a point, so seating and slices see the exact corner. */
export function clipToWall(profile: readonly ProfilePt[], t: number): ProfilePt[] {
  const k = profile.findIndex((pt) => pt.d < t)
  if (k <= 0) return k === 0 ? [{ d: t, z: profile[0].z }, ...profile] : []
  const a = profile[k - 1]
  const b = profile[k]
  const z = a.d === t ? a.z : a.z + ((a.d - t) / (a.d - b.d)) * (b.z - a.z)
  return [{ d: t, z }, ...profile.slice(k)]
}
