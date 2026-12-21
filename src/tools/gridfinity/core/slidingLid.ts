import type { Manifold, ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { roundedPrism, type Resolution } from "@/shared/geometry/shapes"
import { DEFAULT_MIN_WALL } from "./conventions"
import { BIN_OUTER_RADIUS, FOOT_SECTIONS } from "./spec"

/**
 * Sliding lid (not in the spec). u = inset from the outer face, z up.
 * - The groove is the lid profile grown by the clearance on every face but the one it rests on, down to the wall's
 *   inner face: the outer wall is never thinned. Its roof is the 45° chamfer, so it prints without supports.
 * - The front is cut out above zBottom to frontDepth (at least the corner radius 3.75, so the cut crosses the side
 *   walls where they are straight) and the lid carries that piece of wall and lip. Its back faces butting the bin's
 *   cut faces are the stop; the plate keeps its clearance at the back so it never stops first.
 * - The detent rib and the lid's notch are the same cylinder: closed they coincide; opening, the lid's edge passes the
 *   rib with `detent` of interference per side.
 * - Above a stacked bin's foot seat the rails follow the foot's 45° outline, so they never touch it.
 */
export type SlidingLidPull = "none" | "notch"

export const SLIDING_LID_PULLS: readonly SlidingLidPull[] = ["none", "notch"]

export interface SlidingLidInput {
  width: number
  depth: number
  bodyTop: number
  top: number
  wall: number
  /** From the outer face: 2.6 normal, 1.9 reduced, 0 minimum or no lip. */
  lipEdge: number
  thickness: number
  clearance: number
  /** mm per side. */
  detent: number
  headroom: number
  pull: SlidingLidPull
  /** Foot bottom of a stacked bin; null without a lip (no stacking). */
  stackSeat: number | null
}

export interface SlidingLidPlan extends SlidingLidInput {
  zBottom: number
  zTop: number
  /** Inset of the lid's edge along its lower part. */
  edge: number
  /** Inward run of the top-edge 45° chamfer. */
  chamfer: number
  railFace: number
  ledge: number
  /** Where the rails' lower chamfer meets the wall. */
  railBottom: number
  bearing: number
  frontDepth: number
  /** Rib / notch: the same vertical cylinder in each side groove. */
  detentRadius: number
  detentInset: number
  detentY: number
  railLevels: Level[]
  /** Infinity: nowhere below the body top. */
  railClip: number
}

/** Of the lid thickness. */
const CHAMFER_FRACTION = 1 / 2

/** Of the lid thickness. */
const LEDGE_FRACTION = 1 / 4

/** Finger pull: hull of R3 cylinders 6 apart each way. */
export const NOTCH_SIZE = 12
const NOTCH_RADIUS = 3
export const NOTCH_SETBACK = 1

export function slidingLidPlan(i: SlidingLidInput): SlidingLidPlan {
  const zTop = i.bodyTop - i.headroom
  const zBottom = zTop - i.thickness
  const edge = i.wall + i.clearance
  const chamfer = i.thickness * CHAMFER_FRACTION
  // The groove chamfer offset along its normal meets the groove top at the rail face, so the roof is all chamfer.
  const railFace = edge + chamfer - i.clearance * (Math.SQRT2 - 1)
  const ledge = i.thickness * LEDGE_FRACTION
  const railBottom = zBottom - ledge - (railFace - i.wall)
  const { levels: railLevels, clip: railClip } = clippedRail(zBottom - ledge, railFace, i.bodyTop, i.stackSeat)
  return {
    ...i,
    zBottom,
    zTop,
    edge,
    chamfer,
    railFace,
    ledge,
    railBottom,
    bearing: railFace - edge,
    frontDepth: Math.max(i.wall, i.lipEdge, BIN_OUTER_RADIUS),
  // Out of the groove face by clearance + detent, so it bites `detent` into the lid's edge.
    detentRadius: (2 + Math.SQRT2) * (i.clearance + i.detent),
    detentInset: edge + i.detent - (2 + Math.SQRT2) * (i.clearance + i.detent),
    detentY: detentCentreY(i, edge),
    railLevels,
    railClip,
  }
}

/**
 * Nubs sit 2 × the lid's corner radius from the back end; the
 * minimum keeps the whole rib on the straight edge, since with thick walls the corner radius is 0.
 */
function detentCentreY(i: SlidingLidInput, edge: number): number {
  const corner = Math.max(0, BIN_OUTER_RADIUS - edge)
  const r = (2 + Math.SQRT2) * (i.clearance + i.detent)
  return i.depth / 2 - edge - Math.max(2 * corner, corner + DEFAULT_MIN_WALL + r)
}

export interface Level {
  z: number
  d: number
}

/** Spec: 2.95 at the bottom, 2.15 from 0.8 to 2.6, 0 at 4.75; below `seat`, the lower 45° face extended. */
function footInset(z: number, seat: number): number {
  const half = BIN_ENVELOPE / 2
  const u = z - seat
  const s = FOOT_SECTIONS
  if (u <= s[0].z) return half - s[0].width / 2 - u
  for (let k = 1; k < s.length; k++) {
    if (u <= s[k].z) {
      const f = (u - s[k - 1].z) / (s[k].z - s[k - 1].z)
      return half - (s[k - 1].width + f * (s[k].width - s[k - 1].width)) / 2
    }
  }
  return 0
}

const BIN_ENVELOPE = 41.5

/** Both are piecewise linear, so the levels are the breakpoints of each plus the crossings. */
function clippedRail(z0: number, face: number, bodyTop: number, seat: number | null): { levels: Level[]; clip: number } {
  const z1 = bodyTop + OUT
  if (seat === null) return { levels: [{ z: z0, d: face }, { z: z1, d: face }], clip: Infinity }
  const g = (z: number) => Math.min(face, footInset(z, seat))
  const zs = [z0, z1, ...FOOT_SECTIONS.map((s) => seat + s.z)].filter((z) => z >= z0 && z <= z1).sort((a, b) => a - b)
  const pts: number[] = []
  let clip = Infinity
  for (let k = 0; k < zs.length; k++) {
    if (k > 0) {
      const a = zs[k - 1]
      const b = zs[k]
      const ea = face - footInset(a, seat)
      const eb = face - footInset(b, seat)
      if (ea * eb < 0) pts.push(a + ((b - a) * ea) / (ea - eb))
    }
    pts.push(zs[k])
  }
  const levels: Level[] = []
  for (const z of pts) {
    if (levels.length && z - levels[levels.length - 1].z < 1e-9) continue
    if (footInset(z, seat) < face - 1e-9 && z < clip) clip = z
    levels.push({ z, d: g(z) })
  }
  if (clip < Infinity) {
    const before = levels.filter((l) => l.z < clip).pop()
    if (before && Math.abs(footInset(before.z, seat) - face) < 1e-9) clip = before.z
  }
  return { levels, clip: clip <= bodyTop ? clip : Infinity }
}

/** Back corners rounded like every other offset (radius 3.75 − d), front square at yFront. Counter-clockwise. */
function openFrontOutline(width: number, depth: number, d: number, yFront: number, res: Resolution): Vec2[] {
  const hx = width / 2 - d
  const yBack = depth / 2 - d
  const r = Math.max(0, BIN_OUTER_RADIUS - d)
  const pts: Vec2[] = [
    [-hx, yFront],
    [hx, yFront],
  ]
  if (r <= 0) {
    pts.push([hx, yBack], [-hx, yBack])
    return pts
  }
  const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
  for (const [cx, start] of [
    [hx - r, 0],
    [-hx + r, 90],
  ] as const) {
    for (let k = 0; k <= steps; k++) {
      const a = ((start + (90 * k) / steps) * Math.PI) / 180
      pts.push([cx + r * Math.cos(a), yBack - r + r * Math.sin(a)])
    }
  }
  return pts
}

/** Each pair hulled: exact for 45° and vertical faces. */
function loftOpenFront(wasm: ManifoldToplevel, plan: SlidingLidPlan, levels: readonly Level[], yFront: number, res: Resolution): Manifold {
  const { Manifold } = wasm
  const ring = (l: Level): Vec3[] => openFrontOutline(plan.width, plan.depth, l.d, yFront, res).map(([x, y]) => [x, y, l.z])
  return scoped((s) => {
    const pieces = levels.slice(1).map((l, i) => s.own(Manifold.hull([...ring(levels[i]), ...ring(l)])))
    return s.keep(pieces.length > 1 ? s.own(Manifold.union(pieces)) : pieces[0])
  })
}

/** Extends cutters and sweeps past the front face to avoid coplanar faces. */
const OUT = 1

export function slidingLidRails(wasm: ManifoldToplevel, plan: SlidingLidPlan, res: Resolution): Manifold {
  const yFront = -plan.depth / 2 - OUT
  return scoped((s) => {
    const outer = s.own(loftOpenFront(wasm, plan, [{ z: plan.railBottom, d: plan.wall / 2 }, { z: plan.bodyTop, d: plan.wall / 2 }], yFront, res))
    const inner = s.own(
      loftOpenFront(
        wasm,
        plan,
        [
          { z: plan.railBottom - OUT, d: plan.wall - OUT },
          { z: plan.railBottom, d: plan.wall },
          ...plan.railLevels,
        ],
        yFront,
        res
      )
    )
    return s.keep(s.own(outer.subtract(inner)))
  })
}

function lidLevels(plan: SlidingLidPlan, c: number, edge = plan.edge): Level[] {
  const t = plan.thickness
  const k = Math.SQRT2 - 1
  return [
    { z: plan.zBottom, d: edge - c },
    { z: plan.zBottom + t - plan.chamfer + c * k, d: edge - c },
    { z: plan.zTop + c, d: edge + plan.chamfer - c * k },
  ]
}

export function slidingLidGroove(wasm: ManifoldToplevel, plan: SlidingLidPlan, res: Resolution): Manifold {
  return loftOpenFront(wasm, plan, lidLevels(plan, plan.clearance), -plan.depth / 2 - OUT, res)
}

export function slidingLidDetents(wasm: ManifoldToplevel, plan: SlidingLidPlan, res: Resolution): Manifold {
  const { Manifold } = wasm
  const r = plan.detentRadius
  const segments = 4 * Math.ceil(360 / res.arcStepDeg / 4)
  const x = plan.width / 2 - plan.detentInset
  return scoped((s) => {
    const z0 = plan.zBottom - OUT
    const post = s.own(s.own(Manifold.cylinder(plan.zTop + plan.clearance + 2 * OUT - z0, r, r, segments)).translate([0, plan.detentY, z0]))
    return s.keep(s.own(Manifold.union([s.own(post.translate([x, 0, 0])), s.own(post.translate([-x, 0, 0]))])))
  })
}

export function slidingLidFrontCut(wasm: ManifoldToplevel, plan: SlidingLidPlan): Manifold {
  return frontBox(wasm, plan, plan.frontDepth)
}

function frontBox(wasm: ManifoldToplevel, plan: SlidingLidPlan, depth: number): Manifold {
  const half = plan.width / 2 + OUT
  const y0 = -plan.depth / 2 - OUT
  const y1 = -plan.depth / 2 + depth
  return scoped((s) => s.keep(s.own(s.own(wasm.Manifold.cube([2 * half, y1 - y0, plan.top + OUT - plan.zBottom])).translate([-half, y0, plan.zBottom]))))
}

export function slidingLidSolid(wasm: ManifoldToplevel, plan: SlidingLidPlan, shell: Manifold, res: Resolution, clearance = plan.clearance): Manifold {
  const { Manifold } = wasm
  return scoped((s) => {
    const plate = s.own(loftOpenFront(wasm, plan, lidLevels(plan, 0, plan.wall + clearance), -plan.depth / 2, res))
    const gate = s.own(shell.intersect(s.own(frontBox(wasm, plan, plan.frontDepth))))
    let lid = s.own(s.own(Manifold.union([plate, gate])).subtract(s.own(slidingLidDetents(wasm, plan, res))))
    if (plan.pull === "notch") {
      const yc = -plan.depth / 2 + plan.frontDepth + NOTCH_SETBACK + NOTCH_SIZE / 2
      const depth = plan.thickness / 2
      const notch = s.own(s.own(roundedPrism(wasm, NOTCH_SIZE, NOTCH_SIZE, NOTCH_RADIUS, plan.zTop - depth, plan.zTop + OUT, res)).translate([0, yc, 0]))
      lid = s.own(lid.subtract(notch))
    }
    return s.keep(lid)
  })
}
