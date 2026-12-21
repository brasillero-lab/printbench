import { GRAZING_DOT, type GeoRay } from "./CutoutOverlay"
import { resizeViewChanged } from "./ResizeOverlay"
import {
  cellAt,
  cellRect,
  cellsAlong,
  gridSegments,
  offCellsOf,
  paintCells,
  paintTint,
  strokeBrush,
  type CellGrid,
} from "@/shared/ui/cellPaintGrid"
import { retains, type SectionPlane } from "@/shared/ui/sectionPlane"
import { baseplateHeight, normalizeOffCells, occupiedMask, plateGrid, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"

export { cellAt, cellRect, cellsAlong, gridSegments, offCellsOf, paintCells, paintTint, strokeBrush }
export type PaintGrid = CellGrid

export function paintGrid(p: BaseplateParams): PaintGrid {
  const g = plateGrid(p)
  return { cellsX: g.cellsX, cellsY: g.cellsY, xs: g.xs, ys: g.ys, top: baseplateHeight(p) }
}

/** Seen from above only: a ray going up or grazing (|cos| under GRAZING_DOT) gives null. */
export function topHit(ray: GeoRay, z: number): [number, number] | null {
  const dz = ray.dir[2]
  if (!(dz <= -GRAZING_DOT)) return null
  const t = (z - ray.origin[2]) / dz
  if (!(Number.isFinite(t) && t >= 0)) return null
  const x = ray.origin[0] + t * ray.dir[0]
  const y = ray.origin[1] + t * ray.dir[1]
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
}

export function pickCell(grid: PaintGrid, ray: GeoRay | null, section: SectionPlane | null): { index: number; point: [number, number] } | null {
  const point = ray ? topHit(ray, grid.top) : null
  if (!point || !retains(section, [point[0], point[1], grid.top])) return null
  const index = cellAt(grid, point[0], point[1])
  return index === null ? null : { index, point }
}

export interface PaintStroke {
  revision: number
  cellsX: number
  brush: boolean
  base: readonly boolean[]
  draft: readonly boolean[]
  last: [number, number] | null
}

export function startStroke(base: readonly boolean[], cellsX: number, index: number, point: [number, number], revision: number): PaintStroke {
  const brush = strokeBrush(base, index)
  return { revision, cellsX, brush, base, draft: paintCells(base, [index], brush) ?? base, last: point }
}

/** After an unusable sample the stroke resumes from the next usable point alone, never painting along an unseen line. */
export function strokeTo(stroke: PaintStroke, grid: PaintGrid, point: [number, number] | null, section: SectionPlane | null): boolean {
  const from = stroke.last
  stroke.last = point
  if (!point) return false
  const next = paintCells(stroke.draft, cellsAlong(grid, from ?? point, point, section), stroke.brush)
  if (!next) return false
  stroke.draft = next
  return true
}

/** Samples the release once more, so a press released elsewhere with no move in between still paints every cell crossed. */
export function releaseStroke(stroke: PaintStroke, grid: PaintGrid, point: [number, number] | null, section: SectionPlane | null, revision: number): [number, number][] | null {
  if (stroke.revision !== revision) return null
  strokeTo(stroke, grid, point, section)
  return strokeRelease(stroke, revision)
}

/** Null when nothing changed or the revision moved under the stroke (an undo, a sidebar edit): no history at all. */
export function strokeRelease(stroke: PaintStroke, revision: number): [number, number][] | null {
  if (stroke.revision !== revision || stroke.draft.length !== stroke.base.length) return null
  if (stroke.draft.every((v, i) => v === stroke.base[i])) return null
  return offCellsOf(stroke.draft, stroke.cellsX)
}

/** Two quick strokes are two steps: a transaction never merges. */
export function commitPaint(
  history: { begin: () => void; commit: () => void },
  set: (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => void,
  offCells: [number, number][]
): void {
  history.begin()
  set((p) => normalizeOffCells({ ...p, offCells }), "offCells")
  history.commit()
}

export interface ShownPlate extends PaintGrid {
  on: readonly boolean[]
}

export function shownPlateOf(p: BaseplateParams): ShownPlate {
  return { ...paintGrid(p), on: occupiedMask(p) }
}

/** Numeric handling: absorbs rounding between two computations of the same lines. */
const GRID_EPS = 1e-9

const sameLines = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= GRID_EPS)

export function sameGrid(a: PaintGrid, b: PaintGrid): boolean {
  return a.cellsX === b.cellsX && a.cellsY === b.cellsY && Math.abs(a.top - b.top) <= GRID_EPS && sameLines(a.xs, b.xs) && sameLines(a.ys, b.ys)
}

/** The shown build's cells when it has the request's grid; null when it is another grid (an invalid resize keeps the last valid mesh). */
export function shownMask(request: PaintGrid, shown: ShownPlate | null): readonly boolean[] | null {
  return shown && sameGrid(request, shown) && shown.on.length === request.cellsX * request.cellsY ? shown.on : null
}

export interface HoverAnchor {
  pointer: readonly [number, number]
  viewKey: readonly number[]
}

/** Non-null when the view moved under a still pointer (wheel zoom, view button, canvas resize). */
export function hoverRepick(anchor: HoverAnchor | null, viewKey: readonly number[]): readonly [number, number] | null {
  return anchor && resizeViewChanged(anchor.viewKey, viewKey) ? anchor.pointer : null
}
