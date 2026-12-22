import type { Manifold, ManifoldToplevel, Vec3 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { message, type Message } from "@/shared/message"
import { oppositeSide, type WallSide } from "./cutouts"
import { compartments, type Layout, type LayoutContext } from "./layout"

/**
 * Label tabs (spec: optional, dimensions undocumented). Cross-section, u from the mounting face inward:
 *
 *      mounting face
 *            |____________  top (z = zTop)
 *            |            | edge
 *            |         __/
 *            |      __/   support at `angle`
 *            |   __/
 *            |__/         zTop − (depth · tan(angle) + edge)
 *
 * Alignment along left / right walls: "left" = −Y (front) end, "right" = +Y (back) end.
 */

export type TabStyle = "none" | "full" | "left" | "center" | "right"

export const TAB_STYLES: readonly TabStyle[] = ["none", "full", "left", "center", "right"]

export interface TabOptions {
  style: TabStyle
  /** By stable compartment (leaf) id. */
  overrides: Record<string, TabStyle>
  side: WallSide
  /** By stable compartment (leaf) id. */
  sideOverrides: Record<string, WallSide>
  width: number
  depth: number
  /** Degrees from horizontal. */
  angle: number
  edge: number
}

export interface TabPlacement {
  compartmentId: string
  /** 1-based, tree order. */
  index: number
  style: Exclude<TabStyle, "none">
  side: WallSide
  x0: number
  x1: number
  y0: number
  y1: number
  /** y1 for back, y0 for front, x0 for left, x1 for right. */
  wallPos: number
  width: number
  zTop: number
  depth: number
  /** depth · tan(angle) + edge. */
  height: number
  wallExt: number
  ext0: number
  ext1: number
}

export interface TabContext {
  layout: Layout
  ctx: LayoutContext
  wall: number
  /** The stacked-foot cap. */
  zTopOuter: number
  zTopDivider: number
  floorTop: number
  /** The cavity narrows near the top (support chamfer, lip, sliding-lid rails). y for "front"/"back", x for "left"/"right". */
  outerInnerFace: (side: WallSide, z: number) => number
}

export function tabStyleFor(options: Pick<TabOptions, "style" | "overrides">, compartmentId: string): TabStyle {
  return options.overrides[compartmentId] ?? options.style
}

export function tabSideFor(options: Pick<TabOptions, "side" | "sideOverrides">, compartmentId: string): WallSide {
  return options.sideOverrides[compartmentId] ?? options.side
}

const EPS = 1e-6

/**
 * A tab needs a strictly positive opening in front of it at its top: one reaching the opposite wall would seal the
 * space under it into an unreachable void.
 */
export function tabPlacements(options: TabOptions, tc: TabContext): { tabs: TabPlacement[]; noRoom: number[] } {
  const { ctx, wall } = tc
  const d = ctx.thickness
  const tan = Math.tan((options.angle * Math.PI) / 180)
  const tabs: TabPlacement[] = []
  const noRoom: number[] = []
  compartments(tc.layout, ctx).forEach((c, i) => {
    const style = tabStyleFor(options, c.id)
    if (style === "none") return
    const side = tabSideFor(options, c.id)
    const { x0: cx0, x1: cx1, y0: cy0, y1: cy1 } = c.rect
    const horizontal = side === "front" || side === "back"
    const [span0, span1] = horizontal ? [cx0, cx1] : [cy0, cy1]
    const [cavSpan0, cavSpan1] = horizontal ? [ctx.rect.x0, ctx.rect.x1] : [ctx.rect.y0, ctx.rect.y1]
    const w = span1 - span0
    const width = style === "full" ? w : Math.min(options.width, w)
    const u0 = style === "left" || style === "full" ? span0 : style === "right" ? span1 - width : (span0 + span1) / 2 - width / 2
    const u1 = u0 + width

    const wallPos = side === "back" ? cy1 : side === "front" ? cy0 : side === "left" ? cx0 : cx1
    const cavityWall = side === "back" ? ctx.rect.y1 : side === "front" ? ctx.rect.y0 : side === "left" ? ctx.rect.x0 : ctx.rect.x1
    const wallIsOuter = Math.abs(wallPos - cavityWall) < EPS
    const zTop = wallIsOuter ? tc.zTopOuter : tc.zTopDivider
    if (zTop - tc.floorTop <= options.edge + EPS) {
      noRoom.push(i + 1)
      return
    }

    const depth = options.depth
    const oppSide = oppositeSide(side)
    const oppCoord = side === "back" ? cy0 : side === "front" ? cy1 : side === "left" ? cx1 : cx0
    const cavityOpp = side === "back" ? ctx.rect.y0 : side === "front" ? ctx.rect.y1 : side === "left" ? ctx.rect.x1 : ctx.rect.x0
    const oppIsOuter = Math.abs(oppCoord - cavityOpp) < EPS
    const oppFace = oppIsOuter ? tc.outerInnerFace(oppSide, zTop) : oppCoord
    const opening =
      side === "back"
        ? cy1 - depth - oppFace
        : side === "front"
          ? oppFace - (cy0 + depth)
          : side === "left"
            ? oppFace - (cx0 + depth)
            : cx1 - depth - oppFace
    if (opening <= EPS) {
      noRoom.push(i + 1)
      return
    }

    const endExt = (u: number, edge: number, cavityEdge: number) =>
      Math.abs(u - edge) < EPS ? (Math.abs(edge - cavityEdge) < EPS ? wall : d / 2) : 0
    const rect =
      side === "back"
        ? { x0: u0, x1: u1, y0: cy1 - depth, y1: cy1 }
        : side === "front"
          ? { x0: u0, x1: u1, y0: cy0, y1: cy0 + depth }
          : side === "left"
            ? { x0: cx0, x1: cx0 + depth, y0: u0, y1: u1 }
            : { x0: cx1 - depth, x1: cx1, y0: u0, y1: u1 }
    tabs.push({
      compartmentId: c.id,
      index: i + 1,
      style,
      side,
      ...rect,
      wallPos,
      width,
      zTop,
      depth,
      height: depth * tan + options.edge,
      wallExt: wallIsOuter ? wall : d / 2,
      ext0: endExt(u0, span0, cavSpan0),
      ext1: endExt(u1, span1, cavSpan1),
    })
  })
  return { tabs, noRoom }
}

/** Unclipped union; each solid reaches into the walls it meets so the union overlaps material. */
export function tabSolids(
  wasm: ManifoldToplevel,
  tabs: readonly TabPlacement[],
  angle: number,
  caps?: (tab: TabPlacement) => readonly [number, number]
): Manifold | null {
  if (!tabs.length) return null
  const { Manifold } = wasm
  const tan = Math.tan((angle * Math.PI) / 180)
  return scoped((s) => {
    const parts = tabs.map((t) => {
      const zLowWall = t.zTop - t.height - t.wallExt * tan
      const zEdge = t.zTop - (t.height - t.depth * tan)
      const pts: Vec3[] = []
      if (t.side === "back" || t.side === "front") {
        const yw = t.side === "back" ? t.y1 + t.wallExt : t.y0 - t.wallExt
        const yf = t.side === "back" ? t.y0 : t.y1
        for (const x of caps?.(t) ?? [t.x0 - t.ext0, t.x1 + t.ext1]) {
          pts.push([x, yw, zLowWall], [x, yw, t.zTop], [x, yf, t.zTop], [x, yf, zEdge])
        }
      } else {
        const xw = t.side === "left" ? t.x0 - t.wallExt : t.x1 + t.wallExt
        const xf = t.side === "left" ? t.x1 : t.x0
        for (const y of caps?.(t) ?? [t.y0 - t.ext0, t.y1 + t.ext1]) {
          pts.push([xw, y, zLowWall], [xw, y, t.zTop], [xf, y, t.zTop], [xf, y, zEdge])
        }
      }
      return s.own(Manifold.hull(pts))
    })
    return Manifold.union(parts)
  })
}

export function tabNotes(heightUnits: number, placed: { tabs: TabPlacement[]; noRoom: number[] }): Message[] {
  const notes: Message[] = []
  if (placed.tabs.length && heightUnits < 3) {
    notes.push(message("gridfinity.rules.bin.tabNotes.low"))
  }
  for (const n of placed.noRoom) notes.push(message("gridfinity.rules.bin.tabNotes.noRoom", { index: String(n) }))
  return notes
}
