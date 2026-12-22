import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { scoped } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import type { WallSide } from "./cutouts"
import { compartments, type Layout, type LayoutContext } from "./layout"

// Rounded: a concave quarter circle of radius r; chamfered: 45° with legs r. v runs from the mounting wall face inward.

export type ScoopStyle = "none" | "rounded" | "chamfered"

export const SCOOP_STYLES: readonly ScoopStyle[] = ["none", "rounded", "chamfered"]

export interface ScoopOptions {
  style: ScoopStyle
  overrides: Record<string, ScoopStyle>
  side: WallSide
  sideOverrides: Record<string, WallSide>
  /** mm; 0 = automatic (heightFraction of the compartment height). */
  radius: number
  heightFraction: number
}

export interface ScoopContext {
  layout: Layout
  ctx: LayoutContext
  wall: number
  /** Floor top, or the bottom inside the feet with the lite floor. */
  floorTop: number
  /** Top of the mounting boundary: the stacked-foot cap for an outer wall, the divider top for a divider. */
  zTopOuter: number
  zTopDivider: number
  tabDepth: (compartmentId: string, side: WallSide) => number
}

export interface ScoopPlacement {
  compartmentId: string
  index: number
  style: Exclude<ScoopStyle, "none">
  side: WallSide
  x0: number
  x1: number
  y0: number
  y1: number
  /** y for front/back, x for left/right. */
  wallPos: number
  radius: number
  reduced: boolean
  wallExt: number
  /** Penetration at the low / high ends of the wall span (x0/x1 for front/back, y0/y1 for left/right). */
  ext0: number
  ext1: number
}

const EPS = 1e-6

export function scoopStyleFor(options: Pick<ScoopOptions, "style" | "overrides">, id: string): ScoopStyle {
  return options.overrides[id] ?? options.style
}

export function scoopSideFor(options: Pick<ScoopOptions, "side" | "sideOverrides">, id: string): WallSide {
  return options.sideOverrides[id] ?? options.side
}

/** Shared with the cutout collision checks so validation matches the built chords. */
export function scoopProfile(scoop: Pick<ScoopPlacement, "style" | "radius">, floorTop: number, res: Resolution): Vec2[] {
  const r = scoop.radius
  const pts: Vec2[] = [[0, floorTop + r]]
  if (scoop.style === "rounded") {
    const steps = Math.max(2, Math.ceil(90 / res.arcStepDeg))
    for (let k = steps - 1; k >= 1; k--) {
      const a = ((Math.PI / 2) * k) / steps
      pts.push([r - r * Math.sin(a), floorTop + r - r * Math.cos(a)])
    }
  }
  pts.push([r, floorTop])
  return pts
}

/** Limited below the mounting boundary's top and short of the opposite boundary less its tab; omitted when nothing is left. */
export function scoopPlacements(options: ScoopOptions, sc: ScoopContext): { scoops: ScoopPlacement[]; omitted: number[] } {
  const { ctx, wall } = sc
  const d = ctx.thickness
  const scoops: ScoopPlacement[] = []
  const omitted: number[] = []
  compartments(sc.layout, ctx).forEach((c, i) => {
    const style = scoopStyleFor(options, c.id)
    if (style === "none") return
    const side = scoopSideFor(options, c.id)
    const { x0, x1, y0, y1 } = c.rect
    const horizontal = side === "front" || side === "back"
    const wallPos = side === "front" ? y0 : side === "back" ? y1 : side === "left" ? x0 : x1
    const cavityWall = side === "front" ? ctx.rect.y0 : side === "back" ? ctx.rect.y1 : side === "left" ? ctx.rect.x0 : ctx.rect.x1
    const isOuter = Math.abs(wallPos - cavityWall) < EPS
    const zTop = isOuter ? sc.zTopOuter : sc.zTopDivider
    const height = zTop - sc.floorTop
    const requested = options.radius > 0 ? options.radius : options.heightFraction * height
    const inwardSpan = horizontal ? y1 - y0 : x1 - x0
    const room = Math.min(height, inwardSpan - sc.tabDepth(c.id, side))
    const radius = Math.min(requested, room)
    if (!(radius > EPS)) {
      omitted.push(i + 1)
      return
    }
    const endExt = (edge: number, cavityEdge: number) => (Math.abs(edge - cavityEdge) < EPS ? wall : d / 2)
    const rect =
      side === "front"
        ? { x0, x1, y0, y1: y0 + radius }
        : side === "back"
          ? { x0, x1, y0: y1 - radius, y1 }
          : side === "left"
            ? { x0, x1: x0 + radius, y0, y1 }
            : { x0: x1 - radius, x1, y0, y1 }
    scoops.push({
      compartmentId: c.id,
      index: i + 1,
      style,
      side,
      ...rect,
      wallPos,
      radius,
      reduced: radius < requested - EPS,
      wallExt: isOuter ? wall : d / 2,
      ext0: horizontal ? endExt(x0, ctx.rect.x0) : endExt(y0, ctx.rect.y0),
      ext1: horizontal ? endExt(x1, ctx.rect.x1) : endExt(y1, ctx.rect.y1),
    })
  })
  return { scoops, omitted }
}

/** Reaches into the boundary and below the floor so the union overlaps material; the caller clips to the cavity. */
export function scoopSolids(
  wasm: ManifoldToplevel,
  scoops: readonly ScoopPlacement[],
  floorTop: number,
  zBottom: number,
  res: Resolution
): Manifold | null {
  if (!scoops.length) return null
  return scoped((scope) => {
    const parts = scoops.map((s) => scope.own(scoopPrism(wasm, s, floorTop, zBottom, res)))
    return wasm.Manifold.union(parts)
  })
}

/** The caller owns it. With `exactEnds` each cap lands exactly on the caller's end number, not an ulp off. */
export function scoopPrism(wasm: ManifoldToplevel, s: ScoopPlacement, floorTop: number, zBottom: number, res: Resolution, exactEnds?: readonly [number, number]): Manifold {
  const r = s.radius
  // Profile in (v, z): v from the mounting wall face inward into the compartment (CCW).
  const upper = scoopProfile(s, floorTop, res)
  const pts: Vec2[] = [
    [-s.wallExt, zBottom],
    [r, zBottom],
    ...upper.slice().reverse(),
    [-s.wallExt, floorTop + r],
  ]
  return scoped((scope) => {
    const profile = scope.own(new wasm.CrossSection([pts]))
    const horizontal = s.side === "front" || s.side === "back"
    const [start, end] = exactEnds ?? (horizontal ? [s.x0 - s.ext0, s.x1 + s.ext1] : [s.y0 - s.ext0, s.y1 + s.ext1])
    const prism = scope.own(profile.extrude(exactEnds ? 1 : end - start))
    // After Rx(90): local (v, z, e) → (v, −e, z). Pure proper rotations Rz(rz) keep positive volume & outward normals:
    //   front (rz= 90): ( e,  v, z) → X ∈ [x0−ext0, x1+ext1], Y ∈ [y0−wallExt, y0+r]
    //   back  (rz=−90): (−e, −v, z) → X ∈ [x0−ext0, x1+ext1], Y ∈ [y1−r, y1+wallExt]
    //   left  (rz=  0): ( v, −e, z) → X ∈ [x0−wallExt, x0+r], Y ∈ [y0−ext0, y1+ext1]
    //   right (rz=180): (−v,  e, z) → X ∈ [x1−r, x1+wallExt], Y ∈ [y0−ext0, y1+ext1]
    const rz = s.side === "front" ? 90 : s.side === "back" ? -90 : s.side === "left" ? 0 : 180
    // Where the cap at local e = 0 goes along the run: the start for front and right, the end for back and left.
    const zeroAt = s.side === "front" || s.side === "right" ? start : end
    const shift: [number, number, number] =
      s.side === "front" ? [zeroAt, s.y0, 0] : s.side === "back" ? [zeroAt, s.y1, 0] : s.side === "left" ? [s.x0, zeroAt, 0] : [s.x1, zeroAt, 0]
    const turned = scope.own(prism.rotate([90, 0, rz]))
    if (!exactEnds) return turned.translate(shift)
    // Across and up by translation; along the run each cap straight onto its number (the cap at 0 onto zeroAt, the
    // other onto the opposite end), so both ends are those numbers exactly.
    const k = horizontal ? 0 : 1
    const otherAt = zeroAt === start ? end : start
    const across: [number, number, number] = horizontal ? [0, shift[1], 0] : [shift[0], 0, 0]
    const moved = scope.own(turned.translate(across))
    return moved.warp((v) => {
      v[k] = v[k] === 0 ? zeroAt : otherAt
    })
  })
}

export function scoopNotes(placed: { scoops: ScoopPlacement[]; omitted: number[] }): Message[] {
  const notes: Message[] = []
  for (const s of placed.scoops) {
    if (s.reduced) notes.push(message("gridfinity.rules.bin.scoopNotes.reduced", { index: String(s.index), radius: formatMm(s.radius) }))
  }
  for (const n of placed.omitted) notes.push(message("gridfinity.rules.bin.scoopNotes.omitted", { index: String(n) }))
  return notes
}
