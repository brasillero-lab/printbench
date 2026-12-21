import type {
  CrossSection,
  Manifold,
  ManifoldToplevel,
  Vec2,
} from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { SIDE_POKE_FROM, SIDE_POKE_TO, SIDE_POKE_WIDTH } from "./conventions"
import { HOLE_OFFSET, MAGNET_HOLE_DIAMETER, PITCH } from "./spec"

/**
 * Not in the spec (only the Ø6.5 hole). All keep the hole centre at (±13, ±13).
 * "ribs": crush ribs. "refined": a press-fit pocket inside the foot, slid in from the side. "captive": a closed Ø6.5
 * pocket slid in from the side, held by the baseplate wall once seated.
 */
export type MagnetStyle = "round" | "ribs" | "refined" | "captive"

export const MAGNET_STYLES: readonly MagnetStyle[] = ["round", "ribs", "refined", "captive"]

export const SIDE_STYLES: readonly MagnetStyle[] = ["refined", "captive"]

export const isSideStyle = (s: MagnetStyle | undefined): boolean =>
  !!s && SIDE_STYLES.includes(s)

/** A multiple of 2 · ribs so every rib tip and valley is a vertex. */
export function ribSegments(ribs: number, circleSegments: number): number {
  return 2 * ribs * Math.ceil(Math.max(circleSegments, 8 * ribs) / (2 * ribs))
}

/** Tips at odd multiples of π/n, never on the cell axes or diagonals (where the release slot and bridging strip run). */
export function ribPoints(
  outerDiameter: number,
  tipDiameter: number,
  ribs: number,
  circleSegments: number
): Vec2[] {
  const ro = outerDiameter / 2
  const ri = tipDiameter / 2
  const mid = (ro + ri) / 2
  const amp = (ro - ri) / 2
  const n = ribSegments(ribs, circleSegments)
  const pts: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    const r = mid - amp * Math.cos(ribs * (a - Math.PI / ribs))
    pts.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return pts
}

export interface MagnetHoleShape {
  style: MagnetStyle
  chamfer: number
  ribDiameter: number
  ribCount: number
}

/** Caller owns it. */
export function magnetSection(
  wasm: ManifoldToplevel,
  shape: MagnetHoleShape,
  seg: number
): CrossSection {
  if (shape.style === "ribs")
    return new wasm.CrossSection([
      ribPoints(MAGNET_HOLE_DIAMETER, shape.ribDiameter, shape.ribCount, seg),
    ])
  return wasm.CrossSection.circle(MAGNET_HOLE_DIAMETER / 2, seg)
}

/** Carried on 1 mm below z = 0 so the cutter overlaps the face. Caller owns it. */
export function entryChamfer(
  wasm: ManifoldToplevel,
  r: number,
  c: number,
  seg: number
): Manifold {
  const cone = wasm.Manifold.cylinder(c + 1, r + c + 1, r, seg)
  try {
    return cone.translate([0, 0, -1])
  } finally {
    cone.delete()
  }
}

export interface SidePocket {
  diameter: number
  height: number
  floor: number
  dir: Vec2
}

/** 42/2 − 13 = 8, past the foot's side face. */
export const SIDE_SLOT_LENGTH = PITCH / 2 - HOLE_OFFSET

/** Owned by `s`. */
export function sidePocketCutter(
  wasm: ManifoldToplevel,
  pocket: SidePocket,
  seg: number,
  s: Scope
): Manifold {
  const { Manifold, CrossSection } = wasm
  const r = pocket.diameter / 2
  const z0 = pocket.floor
  const z1 = pocket.floor + pocket.height
  const angle = (Math.atan2(pocket.dir[1], pocket.dir[0]) * 180) / Math.PI
  const disc = s.own(CrossSection.circle(r, seg))
  const slot = s.own(CrossSection.square([SIDE_SLOT_LENGTH + 1, 2 * r]))
  const slotPlaced = s.own(slot.translate([0, -r]))
  const plan = s.own(CrossSection.union([disc, slotPlaced]))
  const body = s.own(s.own(plan.extrude(z1 - z0)).translate([0, 0, z0]))
  const w = SIDE_POKE_WIDTH / 2
  const end = s.own(CrossSection.circle(w, seg))
  const endPlaced = s.own(end.translate([-SIDE_POKE_TO, 0]))
  const bar = s.own(CrossSection.square([SIDE_POKE_TO - SIDE_POKE_FROM, 2 * w]))
  const barPlaced = s.own(bar.translate([-SIDE_POKE_TO, -w]))
  const pokePlan = s.own(CrossSection.union([endPlaced, barPlaced]))
  const poke = s.own(
    s.own(pokePlan.extrude(z0 + pocket.height / 2 + 1)).translate([0, 0, -1])
  )
  const all = s.own(Manifold.union([body, poke]))
  return s.own(all.rotate([0, 0, angle]))
}
