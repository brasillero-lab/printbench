import type { ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"
import { scoped } from "@/shared/geometry/scope"
import {
  arcSteps,
  loftConvex,
  roundedRectPoints,
  type Resolution,
} from "@/shared/geometry/shapes"
import { DEFAULT_MIN_WALL, RECESS_DEPTH } from "../../core/conventions"
import { HEIGHT, type PlugType } from "./grid"

interface RoundPin {
  kind: "round"
  x: number
  y: number
  radius: number
  length: number
  // Lateral movement from the root to the tip of a flexible pin.
  tipX: number
}
interface Blade {
  kind: "blade"
  x: number
  y: number
  width: number
  slotRadius: number
}
type Pin = RoundPin | Blade
interface Face {
  width: number
  depth: number
  // Distance between the parallel 45° faces at opposite ends.
  across: number
  corner: number
  // Half the largest ± on the outline, added to the recess on each side.
  tolerance: number
}
interface Profile {
  face?: Face
  pins: Pin[]
}

const round = (
  x: number,
  y: number,
  radius: number,
  length = 19,
  tipX = x
): RoundPin => ({ kind: "round", x, y, radius, length, tipX })
function brazil(radius: number): Profile {
  return {
    face: { width: 35.5, depth: 17, across: 26, corner: 5, tolerance: 0.25 },
    pins: [round(-9.5, 0, radius), round(9.5, 0, radius), round(0, -3, radius)],
  }
}
function blades(
  left: number,
  right: number,
  y = 0,
  slotRadius = 0.25
): Blade[] {
  return [
    { kind: "blade", x: -6.35, y, width: left, slotRadius },
    { kind: "blade", x: 6.35, y, width: right, slotRadius },
  ]
}
export const PROFILES: Record<PlugType, Profile> = {
  br10: brazil(2),
  br20: brazil(2.4),
  eu: {
    face: {
      width: 35.3,
      depth: 13.7,
      across: 26.1,
      corner: 5,
      tolerance: 0.35,
    },
    pins: [round(-9.3, 0, 2, 19, -8.75), round(9.3, 0, 2, 19, 8.75)],
  },
  us: { pins: blades(7.94, 6.35) },
  // R0.1 keeps the corners clear of both Japanese blades at minimum clearance.
  jp: { pins: blades(8, 6.3, 0, 0.1) },
  b: { pins: [...blades(6.35, 6.35, 5), round(0, 5 - 11.89, 2.38, 20.2)] },
}
export const seat = (type: PlugType) => HEIGHT - (PROFILES[type].face ? 6 : 0)
export const collarHeight = (type: PlugType) => (PROFILES[type].face ? 18 : 0)
export const CHARGER_HEIGHT = 32

const boreBottom = (type: PlugType, pin: Pin) =>
  seat(type) - (pin.kind === "blade" ? 19 : pin.length > 19 ? 22 : 20)
/** Bores that would leave less than a wall above the foot's recess open into it. */
export const opensIntoRecess = (type: PlugType) =>
  PROFILES[type].pins.some(
    (pin) => boreBottom(type, pin) < RECESS_DEPTH + DEFAULT_MIN_WALL
  )

function sampleArc(
  x: number,
  y: number,
  r: number,
  z: number,
  start: number,
  end: number,
  steps: number
): Vec3[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((start + ((end - start) * i) / steps) * Math.PI) / 180
    return [x + r * Math.cos(a), y + r * Math.sin(a), z]
  })
}

// Flats and 45° faces meet in corner arcs; the width sets the small radius at each tip.
function faceRing(
  face: Face,
  z: number,
  offset: number,
  res: Resolution,
  tipSteps?: number,
  cornerSteps?: number
) {
  const vertex = face.across / Math.SQRT2,
    h = face.depth / 2,
    rc = face.corner
  const rt = (vertex - face.width / 2) / (Math.SQRT2 - 1)
  const tip = face.width / 2 - rt,
    corner = vertex - h - rc * (Math.SQRT2 - 1)
  const sTip = tipSteps ?? arcSteps(90, rt + offset, res)
  const sCor = cornerSteps ?? arcSteps(45, rc + offset, res)
  return [1, -1].flatMap((side) => {
    const base = side > 0 ? 0 : 180,
      x = side * corner
    return [
      ...sampleArc(side * tip, 0, rt + offset, z, base - 45, base + 45, sTip),
      ...sampleArc(
        x,
        side * (h - rc),
        rc + offset,
        z,
        base + 45,
        base + 90,
        sCor
      ),
      ...sampleArc(
        -x,
        side * (h - rc),
        rc + offset,
        z,
        base + 90,
        base + 135,
        sCor
      ),
    ]
  })
}

function pinRing(
  pin: Pin,
  gap: number,
  z: number,
  res: Resolution,
  steps?: number
): Vec3[] {
  if (pin.kind === "blade") {
    return roundedRectPoints(
      1.5 + 2 * gap,
      pin.width + 2 * gap,
      pin.slotRadius,
      res
    ).map(([x, y]) => [x + pin.x, y + pin.y, z])
  }
  const r = pin.radius + gap
  if (pin.x !== pin.tipX) {
    // Cover the full range of centre distances at both ends (17 to 19.2 mm).
    const side = Math.sign(pin.x)
    const xLo = side > 0 ? 8.5 : -9.6
    const xHi = side > 0 ? 9.6 : -8.5
    const half = steps ?? arcSteps(180, r, res)
    return [
      ...sampleArc(xHi, 0, r, z, -90, 90, half),
      ...sampleArc(xLo, 0, r, z, 90, 270, half),
    ]
  }
  const n = steps ?? arcSteps(360, r, res)
  return Array.from({ length: n }, (_, i): Vec3 => {
    const a = (2 * Math.PI * i) / n
    return [pin.x + r * Math.cos(a), pin.y + r * Math.sin(a), z]
  })
}

/** Outlines of the bores, centred on the cell. */
export const boreOutlines = (type: PlugType, gap: number, res: Resolution) =>
  PROFILES[type].pins.map((pin) =>
    pinRing(pin, gap, 0, res).map(([x, y]): Vec2 => [x, y])
  )

export function plugCutter(
  wasm: ManifoldToplevel,
  type: PlugType,
  gap: number,
  res: Resolution,
  recessed = false
) {
  const { face, pins } = PROFILES[type],
    top = seat(type)
  // Down past the bed, so no sliver stays between a bore and the recess's slope.
  const through = recessed && opensIntoRecess(type)
  return scoped((s) => {
    const pinSolids = pins.map((pin) => {
      const steps =
        pin.kind === "round"
          ? pin.x !== pin.tipX
            ? arcSteps(180, pin.radius + gap, res)
            : arcSteps(360, pin.radius + gap, res)
          : undefined
      // Ring at z = top aligns the chamfer vertices with the face/holder plane without adding split quads.
      return s.own(
        loftConvex(wasm, [
          pinRing(pin, gap, through ? -1 : boreBottom(type, pin), res, steps),
          pinRing(pin, gap, top - 0.8, res, steps),
          pinRing(pin, gap + 0.8, top, res, steps),
          pinRing(pin, gap + 1.1, top + 0.3, res, steps),
        ])
      )
    })
    // Every plug's pins stay pairwise disjoint even at maximum clearance and chamfer width.
    const combined =
      pinSolids.length === 1
        ? pinSolids[0]
        : s.own(wasm.Manifold.compose(pinSolids))
    if (!face) return s.keep(combined)
    const off = face.tolerance + gap
    const vertex = face.across / Math.SQRT2
    const rt = (vertex - face.width / 2) / (Math.SQRT2 - 1)
    const sTip = arcSteps(90, rt + off, res)
    const sCor = arcSteps(45, face.corner + off, res)
    const faceSolid = s.own(
      loftConvex(wasm, [
        faceRing(face, top, off, res, sTip, sCor),
        faceRing(face, HEIGHT - 0.85, off, res, sTip, sCor),
        faceRing(face, HEIGHT, off + 0.85, res, sTip, sCor),
        faceRing(face, HEIGHT + 0.3, off + 1.15, res, sTip, sCor),
      ])
    )
    return faceSolid.add(combined)
  })
}

export function samplePlug(
  wasm: ManifoldToplevel,
  type: PlugType,
  res: Resolution
) {
  const { face, pins } = PROFILES[type]
  return scoped((s) => {
    const metal = pins.map((pin) => {
      if (pin.kind === "blade") {
        const ring = (z: number, inset = 0) =>
          roundedRectPoints(1.5 - inset, pin.width - 2 * inset, 0.15, res).map(
            ([x, y]): Vec3 => [x + pin.x, y + pin.y, z]
          )
        const blade = s.own(
          loftConvex(wasm, [ring(-17, 0.5), ring(-16.4), ring(0)])
        )
        const bore = s.own(wasm.Manifold.cylinder(4, 1.5, 1.5, 20, true))
        return s.own(
          blade.subtract(
            s.own(
              s.own(bore.rotate([0, 90, 0])).translate([pin.x, pin.y, -11.7])
            )
          )
        )
      }
      const { x, y, radius, length, tipX } = pin
      const steps = arcSteps(360, radius, res)
      const ring = (z: number, r: number): Vec3[] => {
        const cx = x + (tipX - x) * (-z / length)
        return Array.from({ length: steps }, (_, i): Vec3 => {
          const a = (2 * Math.PI * i) / steps
          return [cx + r * Math.cos(a), y + r * Math.sin(a), z]
        })
      }
      const end = Array.from({ length: 5 }, (_, i) => {
        const a = ((4 - i) * Math.PI) / 8
        return ring(
          -length + radius * (1 - Math.sin(a)),
          // Exact 0 at the tip (cos(π/2) leaves ~6e-17) so all tip vertices collapse to one point.
          i === 0 ? 0 : radius * Math.cos(a)
        )
      })
      return s.own(loftConvex(wasm, [...end, ring(0, radius)]))
    })
    const collar = face
      ? s.own(
          loftConvex(wasm, [
            faceRing(face, 0, 0, res),
            faceRing(face, collarHeight(type), 0, res),
          ])
        )
      : null
    return {
      metal:
        metal.length === 1 ? s.keep(metal[0]) : wasm.Manifold.compose(metal),
      collar: collar ? s.keep(collar) : null,
    }
  })
}
