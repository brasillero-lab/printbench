import type { Section } from "@/shared/geometry/shapes"
import { FOOT_SECTIONS } from "./spec"

// Every profile is an offset of the same rounded core square, so comparing half-widths on one axis is exact, corners included.

/** Half-width (centre to straight side) of a profile at height z. */
export interface ProfilePoint {
  z: number
  half: number
}

export function footProfile(): ProfilePoint[] {
  const pts = FOOT_SECTIONS.map((s) => ({ z: s.z, half: s.width / 2 }))
  const top = pts[pts.length - 1]
  // The body continues straight up at the envelope; 1000 mm covers any bin.
  return [...pts, { z: top.z + 1000, half: top.half }]
}

export function sectionsProfile(stacks: readonly (readonly Section[])[]): (z: number) => number | undefined {
  return (z) => {
    let best: number | undefined
    for (const stack of stacks) {
      const h = interpolate(stack.map((s) => ({ z: s.z, half: s.width / 2 })), z)
      if (h !== undefined && (best === undefined || h > best)) best = h
    }
    return best
  }
}

export function interpolate(profile: readonly ProfilePoint[], z: number): number | undefined {
  const tol = 1e-12
  if (!profile.length || z < profile[0].z - tol || z > profile[profile.length - 1].z + tol) return undefined
  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i]
    const b = profile[i + 1]
    if (z >= a.z - tol && z <= b.z + tol) {
      if (b.z === a.z) return Math.max(a.half, b.half)
      const t = Math.min(1, Math.max(0, (z - a.z) / (b.z - a.z)))
      return a.half + t * (b.half - a.half)
    }
  }
  return profile[profile.length - 1].half
}

/** Lowest z0 ≥ zFloor with foot(z − z0) ≤ receiver(z) below zTop; the foot widens upward, so bisection finds contact. */
export function seatHeight(
  foot: readonly ProfilePoint[],
  receiver: (z: number) => number | undefined,
  receiverZs: readonly number[],
  zFloor: number,
  zTop: number
): number {
  const overlap = (z0: number) => {
    const zs = new Set<number>()
    for (const z of receiverZs) zs.add(z)
    for (const p of foot) zs.add(p.z + z0)
    const lo = Math.max(z0, zFloor)
    for (let i = 0; i <= 400; i++) zs.add(lo + ((zTop - lo) * i) / 400)
    let worst = -Infinity
    for (const z of zs) {
      if (z < lo || z > zTop) continue
      const f = interpolate(foot, z - z0)
      const r = receiver(z)
      if (f === undefined || r === undefined) continue
      worst = Math.max(worst, f - r)
    }
    return worst
  }
  const fits = (z0: number) => overlap(z0) <= 1e-9
  if (fits(zFloor)) return zFloor
  let lo = zFloor
  let hi = zTop
  if (!fits(hi)) return hi
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) hi = mid
    else lo = mid
  }
  // Snap to the nearest 1e-9 so exact geometric values print cleanly.
  return Math.round(hi * 1e9) / 1e9
}
