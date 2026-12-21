/**
 * Cells touching the grid edge are stretched to the envelope (the padding belongs to the edge cell). Convex corners are
 * rounded R4 (spec); concave corners stay sharp. A part of the plate is rounded only
 * where the whole plate is; its sides along cuts are straight.
 */
import type { Vec2 } from "manifold-3d"

import type { Resolution } from "@/shared/geometry/shapes"
import { BASEPLATE_OUTER_RADIUS } from "./spec"

export interface PlateGrid {
  cellsX: number
  cellsY: number
  /** xs[0] = −width / 2, xs[k] = gridX0 + 42k for 0 < k < cellsX, xs[cellsX] = width / 2. */
  xs: readonly number[]
  ys: readonly number[]
  on: readonly boolean[]
}

export const cellIndex = (g: Pick<PlateGrid, "cellsX">, ix: number, iy: number) => iy * g.cellsX + ix

export const cellOf = (g: Pick<PlateGrid, "cellsX">, i: number): [number, number] => [i % g.cellsX, Math.floor(i / g.cellsX)]

export function isOn(g: PlateGrid, ix: number, iy: number): boolean {
  return ix >= 0 && iy >= 0 && ix < g.cellsX && iy < g.cellsY && g.on[cellIndex(g, ix, iy)]
}

export function occupiedCells(g: PlateGrid): number[] {
  const out: number[] = []
  g.on.forEach((v, i) => v && out.push(i))
  return out
}

export interface RoundCorner {
  x: number
  y: number
  cx: number
  cy: number
  qx: 1 | -1
  qy: 1 | -1
  cell: number
}

/** (qx, qy) point from the cell's centre to the vertex. */
function convexAt(g: PlateGrid, ix: number, iy: number, qx: number, qy: number): boolean {
  return !isOn(g, ix + qx, iy) && !isOn(g, ix, iy + qy)
}

export function roundCorners(g: PlateGrid): RoundCorner[] {
  const R = BASEPLATE_OUTER_RADIUS
  const out: RoundCorner[] = []
  for (let iy = 0; iy < g.cellsY; iy++) {
    for (let ix = 0; ix < g.cellsX; ix++) {
      if (!isOn(g, ix, iy)) continue
      for (const [qx, qy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        if (!convexAt(g, ix, iy, qx, qy)) continue
        const x = g.xs[ix + (qx > 0 ? 1 : 0)]
        const y = g.ys[iy + (qy > 0 ? 1 : 0)]
        out.push({ x, y, cx: x - qx * R, cy: y - qy * R, qx: -qx as 1 | -1, qy: -qy as 1 | -1, cell: cellIndex(g, ix, iy) })
      }
    }
  }
  return out
}

/**
 * CCW around material, CW around holes. Uses the same arc points as roundedRectPoints, so a full rectangle gives exactly
 * the rounded envelope. Cells touching only at a corner keep separate loops.
 */
export function outlineLoops(g: PlateGrid, cells: readonly number[] | null, res: Resolution): Vec2[][] {
  const inSet = new Uint8Array(g.cellsX * g.cellsY)
  for (const i of cells ?? occupiedCells(g)) if (g.on[i]) inSet[i] = 1
  const has = (ix: number, iy: number) => ix >= 0 && iy >= 0 && ix < g.cellsX && iy < g.cellsY && inSet[cellIndex(g, ix, iy)] === 1
  interface Edge {
    i0: number
    j0: number
    di: number
    dj: number
    used: boolean
  }
  const edges: Edge[] = []
  const from = new Map<number, Edge[]>()
  const vkey = (i: number, j: number) => i * (g.cellsY + 1) + j
  const add = (i0: number, j0: number, di: number, dj: number) => {
    const e = { i0, j0, di, dj, used: false }
    edges.push(e)
    const k = vkey(i0, j0)
    const list = from.get(k)
    if (list) list.push(e)
    else from.set(k, [e])
  }
  for (let iy = 0; iy < g.cellsY; iy++) {
    for (let ix = 0; ix < g.cellsX; ix++) {
      if (!has(ix, iy)) continue
      if (!has(ix, iy - 1)) add(ix, iy, 1, 0)
      if (!has(ix + 1, iy)) add(ix + 1, iy, 0, 1)
      if (!has(ix, iy + 1)) add(ix + 1, iy + 1, -1, 0)
      if (!has(ix - 1, iy)) add(ix, iy + 1, 0, -1)
    }
  }
  const R = BASEPLATE_OUTER_RADIUS
  const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
  const turn = (a: Edge, b: Edge) => a.di * b.dj - a.dj * b.di
  const loops: Vec2[][] = []
  for (const start of edges) {
    if (start.used) continue
    const pts: Vec2[] = []
    let e = start
    for (;;) {
      e.used = true
      const i = e.i0 + e.di
      const j = e.j0 + e.dj
      const out = from.get(vkey(i, j))!.filter((x) => !x.used || x === start)
      // At a corner-only contact two edges leave the vertex: the left turn keeps the loops apart.
      const next = out.length === 1 ? out[0] : out.reduce((best, x) => (turn(e, x) > turn(e, best) ? x : best))
      const t = turn(e, next)
      if (t !== 0) {
        const x = g.xs[i]
        const y = g.ys[j]
        const qx = next.di - e.di
        const qy = next.dj - e.dj
        const cx = i + (qx > 0 ? 0 : -1)
        const cy = j + (qy > 0 ? 0 : -1)
        if (t > 0 && convexAt(g, cx, cy, -qx, -qy)) {
          const ccx = x + qx * R
          const ccy = y + qy * R
          const start = e.di === 1 ? -90 : e.dj === 1 ? 0 : e.di === -1 ? 90 : 180
          for (let s = 0; s <= steps; s++) {
            const a = ((start + (90 * s) / steps) * Math.PI) / 180
            pts.push([ccx + R * Math.cos(a), ccy + R * Math.sin(a)])
          }
        } else pts.push([x, y])
      }
      if (next === start) break
      e = next
    }
    loops.push(pts)
  }
  return loops
}

function intervalOf(lines: readonly number[], v: number): number {
  if (!(v >= lines[0] && v <= lines[lines.length - 1])) return -1
  let lo = 0
  let hi = lines.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (lines[mid] <= v) lo = mid
    else hi = mid - 1
  }
  return lo
}

function intervalsOver(lines: readonly number[], a: number, b: number, eps: number): [number, number] | null {
  const n = lines.length - 1
  if (b < lines[0] + eps || a > lines[n] - eps) return null
  let i0 = intervalOf(lines, Math.max(a + eps, lines[0]))
  let i1 = intervalOf(lines, Math.min(b - eps, lines[n]))
  if (i0 < 0) i0 = 0
  if (i1 < 0) i1 = n - 1
  return i0 <= i1 ? [i0, i1] : null
}

function inCornerZone(c: RoundCorner, x: number, y: number, eps: number): boolean {
  const R = BASEPLATE_OUTER_RADIUS
  const ux = (x - c.x) * c.qx
  const uy = (y - c.y) * c.qy
  if (!(ux >= 0 && ux < R && uy >= 0 && uy < R)) return false
  return Math.hypot(x - c.cx, y - c.cy) > R + eps
}

export interface OutlineModel extends PlateGrid {
  corners: readonly RoundCorner[]
}

export function outlineModel(g: PlateGrid): OutlineModel {
  return { ...g, corners: roundCorners(g) }
}

export function pointInOutline(o: OutlineModel, x: number, y: number, eps = 0): boolean {
  const ix = intervalOf(o.xs, Math.min(Math.max(x, o.xs[0]), o.xs[o.cellsX]))
  const iy = intervalOf(o.ys, Math.min(Math.max(y, o.ys[0]), o.ys[o.cellsY]))
  if (x < o.xs[0] - eps || x > o.xs[o.cellsX] + eps || y < o.ys[0] - eps || y > o.ys[o.cellsY] + eps) return false
  const near = (lines: readonly number[], v: number, i: number) => {
    const out = [i]
    if (i > 0 && Math.abs(v - lines[i]) <= eps) out.push(i - 1)
    if (i < lines.length - 2 && Math.abs(v - lines[i + 1]) <= eps) out.push(i + 1)
    return out
  }
  const owner = near(o.xs, x, ix).flatMap((a) => near(o.ys, y, iy).map((b) => [a, b] as const)).find(([a, b]) => isOn(o, a, b))
  if (!owner) return false
  return !o.corners.some((c) => inCornerZone(c, x, y, eps))
}

/** Checked at the corners of its overlap with each corner zone's square: the farthest points from the arc centre. */
export function rectInOutline(o: OutlineModel, x0: number, x1: number, y0: number, y1: number, eps: number): boolean {
  if (x0 < o.xs[0] - eps || x1 > o.xs[o.cellsX] + eps || y0 < o.ys[0] - eps || y1 > o.ys[o.cellsY] + eps) return false
  const cx = intervalsOver(o.xs, x0, x1, eps)
  const cy = intervalsOver(o.ys, y0, y1, eps)
  if (cx && cy) {
    for (let a = cx[0]; a <= cx[1]; a++) for (let b = cy[0]; b <= cy[1]; b++) if (!isOn(o, a, b)) return false
  }
  const R = BASEPLATE_OUTER_RADIUS
  for (const c of o.corners) {
    const sx0 = Math.min(c.x, c.x + c.qx * R)
    const sx1 = Math.max(c.x, c.x + c.qx * R)
    const sy0 = Math.min(c.y, c.y + c.qy * R)
    const sy1 = Math.max(c.y, c.y + c.qy * R)
    const ox0 = Math.max(x0, sx0)
    const ox1 = Math.min(x1, sx1)
    const oy0 = Math.max(y0, sy0)
    const oy1 = Math.min(y1, sy1)
    if (ox0 > ox1 || oy0 > oy1) continue
    for (const px of [ox0, ox1]) for (const py of [oy0, oy1]) if (Math.hypot(px - c.cx, py - c.cy) > R + eps) return false
  }
  return true
}

export function components(g: PlateGrid, cells: readonly number[]): number[][] {
  const inSet = new Set(cells.filter((i) => g.on[i]))
  const seen = new Set<number>()
  const out: number[][] = []
  for (const start of [...inSet].sort((a, b) => a - b)) {
    if (seen.has(start)) continue
    const group: number[] = []
    const stack = [start]
    seen.add(start)
    while (stack.length) {
      const i = stack.pop()!
      group.push(i)
      const [ix, iy] = cellOf(g, i)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = ix + dx
        const ny = iy + dy
        if (nx < 0 || ny < 0 || nx >= g.cellsX || ny >= g.cellsY) continue
        const n = cellIndex(g, nx, ny)
        if (inSet.has(n) && !seen.has(n)) {
          seen.add(n)
          stack.push(n)
        }
      }
    }
    out.push(group.sort((a, b) => a - b))
  }
  return out
}

export function cellsBounds(g: PlateGrid, cells: readonly number[]): { x0: number; x1: number; y0: number; y1: number; cellX: [number, number]; cellY: [number, number] } {
  let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const i of cells) {
    const [ix, iy] = cellOf(g, i)
    a0 = Math.min(a0, ix)
    a1 = Math.max(a1, ix + 1)
    b0 = Math.min(b0, iy)
    b1 = Math.max(b1, iy + 1)
  }
  return { x0: g.xs[a0], x1: g.xs[a1], y0: g.ys[b0], y1: g.ys[b1], cellX: [a0, a1], cellY: [b0, b1] }
}
