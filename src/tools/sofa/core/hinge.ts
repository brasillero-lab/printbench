import type { Manifold, ManifoldToplevel, Mat4, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import type { ChainDims } from "./params"

/** Exact, unlike a cos(90°) rotation: no microscopic tilt between rotated cylinders and axis-aligned pockets. */
const ROT_X_90: Mat4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]

const POCKET_TOP_OVERSHOOT = 1.0

/** mm; the bore's ends lie strictly inside the relief bands, not coplanar with the knuckle ends. */
const BORE_CUT_OVERSHOOT = 0.1

/** mm; the pin crosses the socket wall with no coplanar step. */
const PIN_COLLAR_EMBED = 0.5

export function stationPositionsY(chainLength: number, stations: number): number[] {
  const step = chainLength / (stations + 1)
  return Array.from({ length: stations }, (_, k) => -chainLength / 2 + (k + 1) * step)
}

/** Starts at angle 0, matching `CrossSection.revolve(n)` vertex phase. */
function circlePoints(r: number, n: number): Vec2[] {
  const pts: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    pts.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return pts
}

/** Exact apothem, so the radial clearance survives facet rotation. */
export function boreCircumradius(apothem: number, segments: number): number {
  return apothem / Math.cos(Math.PI / segments)
}

function prismAlongY(wasm: ManifoldToplevel, contours: Vec2[][], len: number): Manifold {
  return scoped((s) => {
    const cs = s.own(new wasm.CrossSection(contours))
    const ext = s.own(cs.extrude(len))
    const centred = s.own(ext.translate([0, 0, -len / 2]))
    const turned = s.own(centred.transform(ROT_X_90))
    return s.keep(turned)
  })
}

/** United with the chamfered bar before the socket pocket, which then cuts both in one plane. */
export function buildCollarBlankTemplate(wasm: ManifoldToplevel, d: ChainDims, segments: number): Manifold {
  return prismAlongY(wasm, [circlePoints(d.radius, segments)], 2 * d.collarOuterY)
}

export function buildPinTemplate(wasm: ManifoldToplevel, d: ChainDims, segments: number): Manifold {
  return prismAlongY(wasm, [circlePoints(d.pinRadius, segments)], 2 * (d.socketHalfY + PIN_COLLAR_EMBED))
}

/** Reference/test helper: `buildChain` builds the same solid from blank, pocket cut and pin, without coplanar faces at `|u| = socketHalfY`. */
export function buildPinWithCollarsTemplate(wasm: ManifoldToplevel, d: ChainDims, segments: number): Manifold {
  const rPin = d.pinRadius
  const rCollar = d.radius
  const uPin = d.socketHalfY
  const uCollar = d.collarOuterY

  const profile: Vec2[] = [
    [0, -uCollar],
    [rCollar, -uCollar],
    [rCollar, -uPin],
    [rPin, -uPin],
    [rPin, uPin],
    [rCollar, uPin],
    [rCollar, uCollar],
    [0, uCollar],
  ]

  return scoped((s) => {
    const cs = s.own(new wasm.CrossSection([profile]))
    const rev = s.own(cs.revolve(segments))
    const turned = s.own(rev.transform(ROT_X_90))
    return s.keep(turned)
  })
}

export function buildKnuckleTubeTemplate(wasm: ManifoldToplevel, d: ChainDims, segments: number): Manifold {
  const outer = circlePoints(d.radius, segments)
  // Inner contour reversed (CW): a hole.
  const inner = circlePoints(boreCircumradius(d.boreApothem, segments), segments).reverse()
  return prismAlongY(wasm, [outer, inner], d.knuckleLength)
}

export function buildBarBoreCutterTemplate(wasm: ManifoldToplevel, d: ChainDims, segments: number): Manifold {
  const bore = circlePoints(boreCircumradius(d.boreApothem, segments), segments)
  return prismAlongY(wasm, [bore], d.knuckleLength + 2 * BORE_CUT_OVERSHOOT)
}

export function buildOpenTopBox(
  wasm: ManifoldToplevel,
  d: ChainDims,
  xAxis: number,
  yCentre: number,
  halfLenY: number
): Manifold {
  const widthX = 2 * d.pocketHalfX
  const lenY = 2 * halfLenY
  const heightZ = d.thickness + POCKET_TOP_OVERSHOOT - d.pocketBottomZ

  return scoped((s) => {
    const box = s.own(wasm.Manifold.cube([widthX, lenY, heightZ], true))
    const placed = s.own(box.translate([xAxis, yCentre, d.pocketBottomZ + heightZ / 2]))
    return s.keep(placed)
  })
}

/** mm past each pocket end: no coplanar faces. */
const PIN_OVERSHOOT = 0.1

/** The pocket minus the pin, so the bar's stock inside the pin radius stays as the pin (Sofa chain.scad:110-116). The pin is inscribed, so the clearance to the circumscribed bore survives facet rotation. */
export function buildSketchSocketCutterTemplate(wasm: ManifoldToplevel, d: ChainDims, segments: number): Manifold {
  return scoped((s) => {
    const pocket = s.own(buildOpenTopBox(wasm, d, 0, 0, d.socketHalfY))
    const pin = s.own(prismAlongY(wasm, [circlePoints(d.pinRadius, segments)], 2 * (d.socketHalfY + PIN_OVERSHOOT)))
    const pinAtAxis = s.own(pin.translate([0, 0, d.axisZ]))
    const cutter = s.own(pocket.subtract(pinAtAxis))
    return s.keep(cutter)
  })
}

export function buildKnuckleReliefBoxes(
  wasm: ManifoldToplevel,
  d: ChainDims,
  xAxis: number,
  yStation: number
): [Manifold, Manifold] {
  const bandHalf = (d.reliefOuterY - d.reliefInnerY) / 2
  const bandOffset = (d.reliefInnerY + d.reliefOuterY) / 2
  return scoped((s) => {
    const lo = s.own(buildOpenTopBox(wasm, d, xAxis, yStation - bandOffset, bandHalf))
    const hi = s.own(buildOpenTopBox(wasm, d, xAxis, yStation + bandOffset, bandHalf))
    return [s.keep(lo), s.keep(hi)]
  })
}
