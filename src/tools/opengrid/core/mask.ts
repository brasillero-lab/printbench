import type { Vec2 } from "manifold-3d"

import { connectedComponents, type CellBounds } from "@/shared/grid/mask"
import { PITCH } from "./dimensions"

export { activeCellBounds, connectedComponents, type CellBounds } from "@/shared/grid/mask"

export type CellCoord = readonly [number, number]

export function cellIndex(columns: number, ix: number, iy: number): number {
  return iy * columns + ix
}

export function normalizeOffCells(offCells: readonly CellCoord[] | undefined, columns: number, rows: number): [number, number][] {
  if (!offCells?.length) return []
  const seen = new Set<number>()
  const out: [number, number][] = []
  for (const c of offCells) {
    if (!Array.isArray(c) || c.length !== 2) continue
    const [ix, iy] = c
    if (!Number.isInteger(ix) || !Number.isInteger(iy) || ix < 0 || iy < 0 || ix >= columns || iy >= rows) continue
    const idx = cellIndex(columns, ix, iy)
    if (seen.has(idx)) continue
    seen.add(idx)
    out.push([ix, iy])
  }
  out.sort((a, b) => a[1] - b[1] || a[0] - b[0])
  return out
}

export function occupiedMask(columns: number, rows: number, offCells?: readonly CellCoord[]): boolean[] {
  const on = new Array<boolean>(columns * rows).fill(true)
  if (!offCells?.length) return on
  for (const c of offCells) {
    if (!Array.isArray(c) || c.length !== 2) continue
    const [ix, iy] = c
    if (Number.isInteger(ix) && Number.isInteger(iy) && ix >= 0 && iy >= 0 && ix < columns && iy < rows) {
      on[cellIndex(columns, ix, iy)] = false
    }
  }
  return on
}

export function isCellOn(mask: readonly boolean[], columns: number, rows: number, ix: number, iy: number): boolean {
  return ix >= 0 && iy >= 0 && ix < columns && iy < rows && mask[cellIndex(columns, ix, iy)]
}

export function activeCellCount(mask: readonly boolean[]): number {
  let n = 0
  for (const v of mask) if (v) n++
  return n
}

export function activeCenterOffset(bounds: CellBounds, columns: number, rows: number): Vec2 {
  const cx = ((bounds.minX + bounds.maxX + 1) / 2 - columns / 2) * PITCH
  const cy = ((bounds.minY + bounds.maxY + 1) / 2 - rows / 2) * PITCH
  return [cx, cy]
}

export function countComponents(mask: readonly boolean[], columns: number, rows: number): number {
  return connectedComponents(mask, columns, rows).length
}

/** Cell indices outside the largest 4-connected component (empty when the board is one piece or empty). */
export function detachedCells(mask: readonly boolean[], columns: number, rows: number): number[] {
  const comps = connectedComponents(mask, columns, rows)
  return comps.length > 1 ? comps.slice(1).flat() : []
}

/** Off-cell coordinates that keep only the largest 4-connected component. */
export function largestComponentOffCells(mask: readonly boolean[], columns: number, rows: number): [number, number][] {
  const comps = connectedComponents(mask, columns, rows)
  const keep = new Set(comps[0] ?? [])
  const out: [number, number][] = []
  for (let i = 0; i < mask.length; i++) {
    if (!keep.has(i)) out.push([i % columns, Math.floor(i / columns)])
  }
  return out
}

/** Grid vertices (ix, iy) where two diagonal active cells touch only at a point (non-manifold pinch). */
export function pinchVertices(mask: readonly boolean[], columns: number, rows: number): [number, number][] {
  const out: [number, number][] = []
  for (let iy = 0; iy < rows - 1; iy++) {
    for (let ix = 0; ix < columns - 1; ix++) {
      const a = mask[cellIndex(columns, ix, iy)]
      const b = mask[cellIndex(columns, ix + 1, iy)]
      const c = mask[cellIndex(columns, ix, iy + 1)]
      const d = mask[cellIndex(columns, ix + 1, iy + 1)]
      if ((a && d && !b && !c) || (b && c && !a && !d)) out.push([ix + 1, iy + 1])
    }
  }
  return out
}

export function hasPinchVertex(mask: readonly boolean[], columns: number, rows: number): boolean {
  return pinchVertices(mask, columns, rows).length > 0
}

/** True when at least one 2 × 2 block of active cells forms an internal screw crossing. */
export function hasScrewSite(mask: readonly boolean[], columns: number, rows: number): boolean {
  for (let j = 1; j < rows; j++) {
    for (let i = 1; i < columns; i++) {
      if (
        mask[cellIndex(columns, i - 1, j - 1)] &&
        mask[cellIndex(columns, i, j - 1)] &&
        mask[cellIndex(columns, i - 1, j)] &&
        mask[cellIndex(columns, i, j)]
      ) {
        return true
      }
    }
  }
  return false
}

export interface MaskDiagnosis {
  active: number
  componentCount: number
  detached: number[]
  pinches: [number, number][]
}

export function maskDiagnosis(mask: readonly boolean[], columns: number, rows: number): MaskDiagnosis {
  const comps = connectedComponents(mask, columns, rows)
  let active = 0
  for (const c of comps) active += c.length
  return {
    active,
    componentCount: comps.length,
    detached: comps.length > 1 ? comps.slice(1).flat() : [],
    pinches: pinchVertices(mask, columns, rows),
  }
}

/** Boundary loops (CCW outer, CW holes) in mm for active cells inside [c0, c1) × [r0, r1). */
export function regionLoops(
  mask: readonly boolean[],
  columns: number,
  rows: number,
  c0: number,
  c1: number,
  r0: number,
  r1: number
): Vec2[][] {
  const has = (ix: number, iy: number) => ix >= c0 && ix < c1 && iy >= r0 && iy < r1 && isCellOn(mask, columns, rows, ix, iy)
  interface Edge {
    i0: number
    j0: number
    di: number
    dj: number
    used: boolean
  }
  const edges: Edge[] = []
  const from = new Map<number, Edge[]>()
  const vkey = (i: number, j: number) => i * (rows + 1) + j
  const add = (i0: number, j0: number, di: number, dj: number) => {
    const e: Edge = { i0, j0, di, dj, used: false }
    edges.push(e)
    const k = vkey(i0, j0)
    const list = from.get(k)
    if (list) list.push(e)
    else from.set(k, [e])
  }
  for (let iy = r0; iy < r1; iy++) {
    for (let ix = c0; ix < c1; ix++) {
      if (!has(ix, iy)) continue
      if (!has(ix, iy - 1)) add(ix, iy, 1, 0)
      if (!has(ix + 1, iy)) add(ix + 1, iy, 0, 1)
      if (!has(ix, iy + 1)) add(ix + 1, iy + 1, -1, 0)
      if (!has(ix - 1, iy)) add(ix, iy + 1, 0, -1)
    }
  }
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
      const next = out.length === 1 ? out[0] : out.reduce((best, x) => (turn(e, x) > turn(e, best) ? x : best))
      if (turn(e, next) !== 0) pts.push([(i - columns / 2) * PITCH, (j - rows / 2) * PITCH])
      if (next === start) break
      e = next
    }
    if (pts.length >= 3) loops.push(pts)
  }
  return loops
}
