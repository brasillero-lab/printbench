import { connectedComponents } from "@/shared/grid/mask"
import { axisIndex, cutCoordinate, retains, type SectionPlane } from "./sectionPlane"

export type Vec2 = readonly [number, number]

export interface CellGrid {
  cellsX: number
  cellsY: number
  xs: readonly number[]
  ys: readonly number[]
  top: number
}

export function uniformCellGrid(columns: number, rows: number, pitch: number, top: number): CellGrid {
  const xs = Array.from({ length: columns + 1 }, (_, i) => (i - columns / 2) * pitch)
  const ys = Array.from({ length: rows + 1 }, (_, j) => (j - rows / 2) * pitch)
  return { cellsX: columns, cellsY: rows, xs, ys, top }
}

export function offCellsOf(on: readonly boolean[], cellsX: number): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) out.push([i % cellsX, Math.floor(i / cellsX)])
  }
  return out
}

export function strokeBrush(on: readonly boolean[], first: number): boolean {
  return !on[first]
}

/** Null when no cell changes, so the caller keeps the same draft. */
export function paintCells(on: readonly boolean[], cells: Iterable<number>, brush: boolean): boolean[] | null {
  let next: boolean[] | null = null
  for (const i of cells) {
    if (!(i >= 0 && i < on.length) || (next ?? on)[i] === brush) continue
    next ??= [...on]
    next[i] = brush
  }
  return next
}

function spanOf(lines: readonly number[], v: number): number | null {
  const n = lines.length - 1
  if (!(n >= 1 && v >= lines[0] && v <= lines[n])) return null
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (lines[mid] <= v) lo = mid
    else hi = mid - 1
  }
  return lo
}

export function cellAt(grid: Pick<CellGrid, "cellsX" | "xs" | "ys">, x: number, y: number): number | null {
  const ix = spanOf(grid.xs, x)
  const iy = spanOf(grid.ys, y)
  return ix === null || iy === null ? null : iy * grid.cellsX + ix
}

export function cellRect(grid: Pick<CellGrid, "cellsX" | "xs" | "ys">, i: number): [number, number, number, number] {
  const ix = i % grid.cellsX
  const iy = Math.floor(i / grid.cellsX)
  return [grid.xs[ix], grid.ys[iy], grid.xs[ix + 1], grid.ys[iy + 1]]
}

/**
 * Split where the segment crosses a grid line or optional section plane, each piece's midpoint naming its cell,
 * so a fast drag paints every cell between two pointer events.
 */
export function cellsAlong(grid: CellGrid, a: Vec2, b: Vec2, section: SectionPlane | null = null): number[] {
  const d = [b[0] - a[0], b[1] - a[1]] as const
  const ts = [0, 1]
  const cross = (lines: readonly number[], k: 0 | 1) => {
    if (d[k] === 0) return
    for (const v of lines) {
      const t = (v - a[k]) / d[k]
      if (t > 0 && t < 1) ts.push(t)
    }
  }
  cross(grid.xs, 0)
  cross(grid.ys, 1)
  if (section && section.axis !== "z") cross([cutCoordinate(section)], axisIndex(section.axis) as 0 | 1)
  ts.sort((p, q) => p - q)
  const out: number[] = []
  const visit = (t: number) => {
    const p: [number, number, number] = [a[0] + d[0] * t, a[1] + d[1] * t, grid.top]
    if (section && !retains(section, p)) return
    const i = cellAt(grid, p[0], p[1])
    if (i !== null && out[out.length - 1] !== i) out.push(i)
  }
  if (d[0] === 0 && d[1] === 0) visit(0)
  for (let k = 1; k < ts.length; k++) if (ts[k] - ts[k - 1] > 1e-12) visit((ts[k] + ts[k - 1]) / 2)
  return out
}

export interface PaintTint {
  add: number[]
  remove: number[]
  off: number[]
  on: number[]
}

export function paintTint(target: readonly boolean[], base: readonly boolean[]): PaintTint {
  const add: number[] = []
  const remove: number[] = []
  const off: number[] = []
  const on: number[] = []
  target.forEach((v, i) => {
    const was = i < base.length ? base[i] : true
    if (v && !was) add.push(i)
    else if (!v && was) remove.push(i)
    else if (!v) off.push(i)
    else on.push(i)
  })
  return { add, remove, off, on }
}

export function gridSegments(grid: CellGrid, z = grid.top): [number, number, number][] {
  const out: [number, number, number][] = []
  const { xs, ys } = grid
  const x0 = xs[0]
  const x1 = xs[xs.length - 1]
  const y0 = ys[0]
  const y1 = ys[ys.length - 1]
  for (const x of xs) out.push([x, y0, z], [x, y1, z])
  for (const y of ys) out.push([x0, y, z], [x1, y, z])
  return out
}

export function cellFramePoints(grid: CellGrid, cells: readonly number[], z: number, inset: number): [number, number, number][] {
  const pts: [number, number, number][] = []
  for (const idx of cells) {
    const [rx0, ry0, rx1, ry1] = cellRect(grid, idx)
    const x0 = rx0 + inset
    const x1 = rx1 - inset
    const y0 = ry0 + inset
    const y1 = ry1 - inset
    if (x1 <= x0 || y1 <= y0) continue
    pts.push([x0, y0, z], [x1, y0, z], [x1, y0, z], [x1, y1, z], [x1, y1, z], [x0, y1, z], [x0, y1, z], [x0, y0, z])
  }
  return pts
}

export function cellCrossPoints(grid: CellGrid, cells: readonly number[], z: number, insetFraction = 0.2): [number, number, number][] {
  const pts: [number, number, number][] = []
  for (const idx of cells) {
    const [rx0, ry0, rx1, ry1] = cellRect(grid, idx)
    const ix = (rx1 - rx0) * insetFraction
    const iy = (ry1 - ry0) * insetFraction
    pts.push([rx0 + ix, ry0 + iy, z], [rx1 - ix, ry1 - iy, z], [rx0 + ix, ry1 - iy, z], [rx1 - ix, ry0 + iy, z])
  }
  return pts
}

export function pinchMarkerPoints(grid: CellGrid, pinches: readonly [number, number][], z: number, radius = 5.5): [number, number, number][] {
  const c = radius * 0.52
  const pts: [number, number, number][] = []
  for (const [ix, iy] of pinches) {
    const vx = grid.xs[ix]
    const vy = grid.ys[iy]
    if (vx === undefined || vy === undefined) continue
    pts.push(
      [vx, vy - radius, z],
      [vx + radius, vy, z],
      [vx + radius, vy, z],
      [vx, vy + radius, z],
      [vx, vy + radius, z],
      [vx - radius, vy, z],
      [vx - radius, vy, z],
      [vx, vy - radius, z],
      [vx - c, vy - c, z],
      [vx + c, vy + c, z],
      [vx - c, vy + c, z],
      [vx + c, vy - c, z]
    )
  }
  return pts
}

/** Cell indices outside the largest 4-connected component (empty when the mask is one piece or empty). */
export function detachedCellIndices(mask: readonly boolean[], columns: number, rows: number): number[] {
  return connectedComponents(mask, columns, rows).slice(1).flat()
}

/** A loose cell shows only its alert: a +/− there would sit under the badge. */
export function withoutLoose(tint: PaintTint, detached: readonly number[]): PaintTint {
  if (!detached.length) return tint
  const loose = new Set(detached)
  return { ...tint, add: tint.add.filter((i) => !loose.has(i)), remove: tint.remove.filter((i) => !loose.has(i)) }
}

export function paintSigns(grid: CellGrid, tint: PaintTint, z: number): [number, number, number][] {
  const points: [number, number, number][] = []
  const mark = (i: number, add: boolean) => {
    const [x0, y0, x1, y1] = cellRect(grid, i)
    const x = (x0 + x1) / 2
    const y = (y0 + y1) / 2
    const radius = Math.min(x1 - x0, y1 - y0) * 0.14
    points.push([x - radius, y, z], [x + radius, y, z])
    if (add) points.push([x, y - radius, z], [x, y + radius, z])
  }
  for (const i of tint.remove) mark(i, false)
  for (const i of tint.add) mark(i, true)
  return points
}

// Keep each badge on an actual cell even when the centre of an island falls inside a hole.
export function islandMarkers(grid: CellGrid, detached: readonly number[]): [number, number, number][] {
  if (!detached.length) return []
  const mask = Array<boolean>(grid.cellsX * grid.cellsY).fill(false)
  for (const i of detached) mask[i] = true
  return connectedComponents(mask, grid.cellsX, grid.cellsY).map((cells) => {
    const centers = cells.map((i) => {
      const [x0, y0, x1, y1] = cellRect(grid, i)
      return [(x0 + x1) / 2, (y0 + y1) / 2]
    })
    const cx = centers.reduce((s, [x]) => s + x, 0) / cells.length
    const cy = centers.reduce((s, [, y]) => s + y, 0) / cells.length
    const distance = ([x, y]: number[]) => (x - cx) ** 2 + (y - cy) ** 2
    const [x, y] = centers.reduce((a, b) => (distance(a) <= distance(b) ? a : b))
    return [x, y, grid.top]
  })
}
