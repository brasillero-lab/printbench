/**
 * Heads open at the top, flush with or below their surface.
 * Weighted mounted cells get no weight pocket: it would leave only 2.4 mm under a 2.5 / 3 mm deep head.
 * Open Frame cells have no floor to hold a head, so Frame plates take holes only in the padding.
 */
import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { check, messagesOf, type Check } from "./checks"
import { formatMm } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import type { Resolution } from "@/shared/geometry/shapes"
import {
  DEFAULT_MOUNT_COUNTERBORE_DEPTH,
  DEFAULT_MOUNT_COUNTERBORE_DIAMETER,
  DEFAULT_MOUNT_COUNTERSINK_EXTRA,
  DEFAULT_MOUNT_SCREW_DIAMETER,
} from "./conventions"
import type { Disc } from "./obstacles"
import type { Piece } from "./split"
import { PITCH } from "./spec"

export type MountStyle = "none" | "countersink" | "counterbore"
export const MOUNT_STYLES: readonly MountStyle[] = ["none", "countersink", "counterbore"]

export type MountCells = "none" | "all" | "corners"
export const MOUNT_CELLS: readonly MountCells[] = ["none", "all", "corners"]

export interface MountInput {
  style: "frame" | "weighted"
  mountStyle: MountStyle
  mountCells: MountCells
  mountPadding: boolean
  width: number
  depth: number
  gridX0: number
  gridY0: number
  cellsX: number
  cellsY: number
  floor: number
  height: number
  pieces: readonly Piece[]
}

export interface MountHole {
  x: number
  y: number
  surface: number
  where: "cell" | "padding"
}

export function mountHead(style: MountStyle): { radius: number; depth: number } {
  const r = DEFAULT_MOUNT_SCREW_DIAMETER / 2
  if (style === "countersink") return { radius: r + DEFAULT_MOUNT_COUNTERSINK_EXTRA, depth: DEFAULT_MOUNT_COUNTERSINK_EXTRA }
  if (style === "counterbore") return { radius: DEFAULT_MOUNT_COUNTERBORE_DIAMETER / 2, depth: DEFAULT_MOUNT_COUNTERBORE_DEPTH }
  return { radius: r, depth: 0 }
}

const cellCentre = (m: MountInput, ix: number, iy: number): [number, number] => [
  m.gridX0 + (ix + 0.5) * PITCH,
  m.gridY0 + (iy + 0.5) * PITCH,
]

function pieceCells(m: MountInput, piece: Piece): [number, number][] {
  return piece.cells.map((i): [number, number] => [i % m.cellsX, Math.floor(i / m.cellsX)]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

function runEnds(values: number[]): number[] {
  const out: number[] = []
  const sorted = [...values].sort((a, b) => a - b)
  let start = 0
  for (let k = 1; k <= sorted.length; k++) {
    if (k < sorted.length && sorted[k] === sorted[k - 1] + 1) continue
    out.push(sorted[start])
    if (k - 1 > start) out.push(sorted[k - 1])
    start = k
  }
  return out
}

/** A custom outline can break a strip into runs. */
function paddingHoles(m: MountInput, piece: Piece, headR: number): MountHole[] {
  const holes: MountHole[] = []
  const gx1 = m.gridX0 + m.cellsX * PITCH
  const gy1 = m.gridY0 + m.cellsY * PITCH
  const cells = pieceCells(m, piece)
  const strips: { w: number; fixed: number; axis: "x" | "y"; along: number[] }[] = [
    { w: m.gridX0 + m.width / 2, fixed: (-m.width / 2 + m.gridX0) / 2, axis: "y", along: cells.filter(([ix]) => ix === 0).map(([, iy]) => iy) },
    { w: m.width / 2 - gx1, fixed: (gx1 + m.width / 2) / 2, axis: "y", along: cells.filter(([ix]) => ix === m.cellsX - 1).map(([, iy]) => iy) },
    { w: m.gridY0 + m.depth / 2, fixed: (-m.depth / 2 + m.gridY0) / 2, axis: "x", along: cells.filter(([, iy]) => iy === 0).map(([ix]) => ix) },
    { w: m.depth / 2 - gy1, fixed: (gy1 + m.depth / 2) / 2, axis: "x", along: cells.filter(([, iy]) => iy === m.cellsY - 1).map(([ix]) => ix) },
  ]
  for (const s of strips) {
    if (!s.along.length || !(s.w > 2 * headR)) continue
    if (s.axis === "y") {
      for (const iy of runEnds(s.along)) holes.push({ x: s.fixed, y: cellCentre(m, 0, iy)[1], surface: m.height, where: "padding" })
    } else {
      for (const ix of runEnds(s.along)) holes.push({ x: cellCentre(m, ix, 0)[0], y: s.fixed, surface: m.height, where: "padding" })
    }
  }
  return holes
}

/** A convex corner of the piece's own outline: both cells beside it across that corner are outside the piece. */
function cornerCells(m: MountInput, piece: Piece): [number, number][] {
  const inPiece = new Set(piece.cells)
  const has = (ix: number, iy: number) => ix >= 0 && iy >= 0 && ix < m.cellsX && iy < m.cellsY && inPiece.has(iy * m.cellsX + ix)
  return pieceCells(m, piece).filter(([ix, iy]) =>
    [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ].some(([qx, qy]) => !has(ix + qx, iy) && !has(ix, iy + qy))
  )
}

export function mountHoles(m: MountInput): MountHole[] {
  if (m.mountStyle === "none") return []
  const head = mountHead(m.mountStyle)
  const out = new Map<string, MountHole>()
  const add = (h: MountHole) => out.set(`${h.x.toFixed(4)},${h.y.toFixed(4)}`, h)
  if (m.style === "weighted" && m.mountCells !== "none") {
    for (const piece of m.pieces) {
      const cells = m.mountCells === "all" ? pieceCells(m, piece) : cornerCells(m, piece)
      for (const [ix, iy] of cells) add({ ...xy(cellCentre(m, ix, iy)), surface: m.floor, where: "cell" })
    }
  }
  if (m.mountPadding) for (const piece of m.pieces) for (const h of paddingHoles(m, piece, head.radius)) add(h)
  return [...out.values()]
}

const xy = ([x, y]: [number, number]) => ({ x, y })

export function mountChecks(m: MountInput): Check<"mountStyle" | "mountCells" | "mountPadding" | "style" | "weightedFloor" | "fitWidth" | "fitDepth">[] {
  if (m.mountStyle === "none") return []
  if (!MOUNT_STYLES.includes(m.mountStyle) || !MOUNT_CELLS.includes(m.mountCells)) return [check("choice", ["mountStyle", "mountCells"], message("gridfinity.rules.baseplate.mount.choice"))]
  const out: ReturnType<typeof mountChecks> = []
  if (m.mountCells !== "none" && m.style !== "weighted") {
    out.push(check("frameCells", ["mountCells", "style"], message("gridfinity.rules.mount.frameCells")))
  }
  const head = mountHead(m.mountStyle)
  if (m.mountCells !== "none" && m.style === "weighted" && !(head.depth < m.floor)) {
    out.push(check("head", ["mountCells", "weightedFloor"], message("gridfinity.rules.mount.head", { depth: formatMm(head.depth), floor: formatMm(m.floor) })))
  }
  if (m.mountPadding && !m.pieces.some((p) => paddingHoles(m, p, head.radius).length)) {
    out.push(check("padding", ["mountPadding", "fitWidth", "fitDepth"], message("gridfinity.rules.mount.padding", { min: formatMm(2 * head.radius) })))
  }
  if (m.mountCells === "none" && !m.mountPadding) out.push(check("where", ["mountPadding", "mountCells"], message("gridfinity.rules.mount.where")))
  return out
}

export const mountErrors = (m: MountInput): Message[] => messagesOf(mountChecks(m))

export function mountDiscs(holes: readonly MountHole[], style: MountStyle): Disc[] {
  const head = mountHead(style)
  return holes.flatMap((h) => [
    { cx: h.x, cy: h.y, r: DEFAULT_MOUNT_SCREW_DIAMETER / 2, z0: -1, z1: h.surface + 1 },
    { cx: h.x, cy: h.y, r: head.radius, z0: h.surface - head.depth, z1: h.surface + 1 },
  ])
}

export function circleSegments(res: Resolution): number {
  return 4 * Math.ceil(360 / res.arcStepDeg / 4)
}

/** Runs 1 mm above the surface so nothing is coplanar; polygons inscribed in the nominal diameters. Caller owns the result. */
export function mountCutter(wasm: ManifoldToplevel, h: MountHole, style: MountStyle, res: Resolution): Manifold {
  const { Manifold } = wasm
  const seg = circleSegments(res)
  const r = DEFAULT_MOUNT_SCREW_DIAMETER / 2
  const parts: Manifold[] = []
  const cyl = (z0: number, z1: number, r0: number, r1: number) => {
    const raw = Manifold.cylinder(z1 - z0, r0, r1, seg)
    const placed = raw.translate([h.x, h.y, z0])
    raw.delete()
    return placed
  }
  try {
    parts.push(cyl(-1, h.surface + 1, r, r))
    const head = mountHead(style)
    if (style === "countersink") parts.push(cyl(h.surface - head.depth, h.surface + 1, r, head.radius + 1))
    else if (style === "counterbore") parts.push(cyl(h.surface - head.depth, h.surface + 1, head.radius, head.radius))
    return Manifold.union(parts)
  } finally {
    for (const p of parts) p.delete()
  }
}
