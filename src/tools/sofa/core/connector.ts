import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { CHAIN_LIMITS, GROOVE_DEPTH, GROOVE_END_LAND, GROOVE_MOUTH, SOFA_RESOLUTION } from "./conventions"

/** mm; no coplanar faces with the side face. */
const GROOVE_OVERSHOOT = 1.0

/** mm; solid overlap for the union. */
const RAIL_ROOT = 0.5

/** mm; leaves closed end lands. */
export function grooveLength(partLength: number): number {
  return partLength - 2 * GROOVE_END_LAND
}

/** mm. Source: design. */
const RAIL_STOP_OVERLAP = 0.3

/** With rounded corners each groove also stops where the tray still reaches `RAIL_STOP_OVERLAP` into the shallowest allowed rail (depth `1.5 − 0.4`), allowing for preview facets sitting `r·(1 − cos(step/2))` inside the arc. */
export function trayGrooveLength(tray: { length: number; cornerRadius: number }): number {
  const r = tray.cornerRadius
  let half = tray.length / 2 - GROOVE_END_LAND
  const shallowestRail = GROOVE_DEPTH - CHAIN_LIMITS.railClearance[1]
  const facetSag = r * (1 - Math.cos(((SOFA_RESOLUTION.preview.corner.arcStepDeg / 2) * Math.PI) / 180))
  const curve = shallowestRail - RAIL_STOP_OVERLAP - facetSag
  if (r > curve) {
    half = Math.min(half, tray.length / 2 - r + Math.sqrt(r * r - (r - curve) ** 2))
  }
  return 2 * half
}

export function railLength(partLength: number, clearance: number): number {
  return grooveLength(partLength) - 2 * clearance
}

/** Clearance per face, mm: mouth `4 − 2t`, depth `1.5 − t`. */
export function railProfile(clearance: number): { mouth: number; depth: number } {
  return { mouth: GROOVE_MOUTH - 2 * clearance, depth: GROOVE_DEPTH - clearance }
}

export function connectorZ(thickness: number): number {
  return thickness / 2
}

/** CCW (x, z) relative to `(xFace, connectorZ)`, with a rectangular tail to `+tail`. */
function vProfilePointingMinusX(depth: number, mouth: number, tail: number): Vec2[] {
  const hm = mouth / 2
  return [
    [-depth, 0],
    [0, -hm],
    [tail, -hm],
    [tail, hm],
    [0, hm],
  ]
}

/** CCW (x, z) relative to `(xFace, connectorZ)`, with a rectangular tail to `-tail`. */
function vProfilePointingPlusX(depth: number, mouth: number, tail: number): Vec2[] {
  const hm = mouth / 2
  return [
    [depth, 0],
    [0, hm],
    [-tail, hm],
    [-tail, -hm],
    [0, -hm],
  ]
}

function extrudeAlongY(
  wasm: ManifoldToplevel,
  profileXZ: Vec2[],
  len: number,
  xFace: number,
  zAxis: number
): Manifold {
  return scoped((s) => {
    const cs = s.own(new wasm.CrossSection([profileXZ]))
    const raw = s.own(cs.extrude(len))
    const centred = s.own(raw.translate([0, 0, -len / 2]))
    // rotate([90, 0, 0]) maps (x, y_2d, z_extr) -> (x, -z_extr, y_2d), so y_2d becomes Z.
    const turned = s.own(centred.rotate([90, 0, 0]))
    const placed = s.own(turned.translate([xFace, 0, zAxis]))
    return s.keep(placed)
  })
}

/** `side = +1`: right face, apex toward `-X`; `side = -1`: left face, apex toward `+X`. */
export function buildVGrooveCutter(
  wasm: ManifoldToplevel,
  len: number,
  xFace: number,
  side: 1 | -1,
  thickness: number
): Manifold {
  const profile =
    side === 1
      ? vProfilePointingMinusX(GROOVE_DEPTH, GROOVE_MOUTH, GROOVE_OVERSHOOT)
      : vProfilePointingPlusX(GROOVE_DEPTH, GROOVE_MOUTH, GROOVE_OVERSHOOT)
  return extrudeAlongY(wasm, profile, len, xFace, connectorZ(thickness))
}

/** `side = -1`: left face, protrudes toward `-X` and roots into `+X`; `side = +1` the mirror. */
export function buildVRailSolid(
  wasm: ManifoldToplevel,
  partLength: number,
  xFace: number,
  side: 1 | -1,
  thickness: number,
  clearance: number
): Manifold {
  const len = railLength(partLength, clearance)
  const { mouth, depth } = railProfile(clearance)
  const profile =
    side === -1
      ? vProfilePointingMinusX(depth, mouth, RAIL_ROOT)
      : vProfilePointingPlusX(depth, mouth, RAIL_ROOT)
  return extrudeAlongY(wasm, profile, len, xFace, connectorZ(thickness))
}

/** For mating tests: seats a part's `-X` rail at `x = railFaceX` into the groove at `x = grooveFaceX`, turned 180° about Z for the `-X` side; `(dy, dz)` shifts it for collision probes. */
export function seatRailInGroove(
  railPart: Manifold,
  grooveFaceX: number,
  railFaceX: number,
  grooveSide: 1 | -1,
  shift: { dy?: number; dz?: number } = {}
): Manifold {
  const dy = shift.dy ?? 0
  const dz = shift.dz ?? 0
  return scoped((s) => {
    if (grooveSide === 1) {
      const seated = s.own(railPart.translate([grooveFaceX - railFaceX, dy, dz]))
      return s.keep(seated)
    }
    const turned = s.own(railPart.rotate([0, 0, 180]))
    const seated = s.own(turned.translate([grooveFaceX - -railFaceX, dy, dz]))
    return s.keep(seated)
  })
}
