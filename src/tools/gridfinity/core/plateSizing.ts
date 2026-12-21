// Sizing a baseplate by drawer: the drawer interior and clearance are written into fitWidth/fitDepth, so the plate
// geometry, alignment, padding, cuts and checks stay those of the per-axis fit.
import {
  FIT_EPS,
  MAX_PLATE_CELLS,
  baseplateEnvelope,
  drawerAutoCells,
  drawerClearanceOf,
  drawerFillOf,
  gridSize,
  isDrawerSized,
  maxCellsFor,
  type Align,
  type BaseplateParams,
  type DrawerFill,
  type PlateSizing,
} from "./baseplate"

/** mm */
export interface PlaneSize {
  width: number
  depth: number
}

export interface PlateSizingSummary {
  sizing: PlateSizing
  fill: DrawerFill
  /** mm per side. */
  clearance: number
  /** Drawer mode only. */
  interior: PlaneSize | null
  /** Outer size of the plate. */
  base: PlaneSize
  /** cells × 42 */
  grid: PlaneSize
  cells: { x: number; y: number }
  /** Most whole cells the base holds, before the editor limit. */
  capacity: { x: number; y: number }
  /** The automatic fill stopped at MAX_PLATE_CELLS. */
  capped: { x: boolean; y: boolean }
  /** base − grid; negative when the cells don't fit. */
  leftover: { x: number; y: number }
  /** The leftover by side, as the alignment puts it (left = −X, front = −Y). */
  sides: { left: number; right: number; front: number; back: number }
  /** The grid fits the base and the base holds at least one cell per axis. */
  fits: boolean
}

export const DEFAULT_PLATE_SIZING = { sizing: "grid", drawerClearance: 0, drawerFill: "auto" } as const satisfies Required<Pick<BaseplateParams, "sizing" | "drawerClearance" | "drawerFill">>

// Keeps a typed 450 with a 0.2 clearance at 449.6 rather than 449.59999999999997.
const round6 = (v: number) => Math.round(v * 1e6) / 1e6

/** What entering the drawer mode would show while in grid mode. */
export function drawerInterior(p: BaseplateParams): PlaneSize {
  const c = drawerClearanceOf(p)
  if (isDrawerSized(p)) return { width: round6(p.fitWidth + 2 * c), depth: round6(p.fitDepth + 2 * c) }
  const env = baseplateEnvelope(p)
  return { width: round6(env.x + 2 * c), depth: round6(env.y + 2 * c) }
}

/** Recomputes the cell counts when the fill is automatic; an axis where no cell fits keeps its count for the checks to report. */
export function applyDrawerFill(p: BaseplateParams): BaseplateParams {
  if (!isDrawerSized(p) || drawerFillOf(p) !== "auto") return p
  const x = drawerAutoCells(p.fitWidth)
  const y = drawerAutoCells(p.fitDepth)
  const cellsX = x >= 1 ? x : p.cellsX
  const cellsY = y >= 1 ? y : p.cellsY
  return cellsX === p.cellsX && cellsY === p.cellsY ? p : { ...p, cellsX, cellsY }
}

/**
 * The plate keeps its outer size, now read as the drawer interior minus the remembered clearance. The fill stays
 * automatic only when the cells already are the automatic ones, so entering changes no cell.
 */
export function enterDrawerSizing(p: BaseplateParams): BaseplateParams {
  if (isDrawerSized(p)) return p
  const env = baseplateEnvelope(p)
  const auto = drawerFillOf(p) === "auto" && p.cellsX === drawerAutoCells(env.x) && p.cellsY === drawerAutoCells(env.y)
  return { ...p, sizing: "drawer", fitWidth: env.x, fitDepth: env.y, drawerFill: auto ? "auto" : "manual" }
}

/** Back to cell counts with the same plate: an axis without leftover drops its fit. Clearance and fill stay remembered. */
export function exitDrawerSizing(p: BaseplateParams): BaseplateParams {
  if (!isDrawerSized(p)) return p
  const keep = (fit: number, cells: number) => (Number.isFinite(fit) && fit - gridSize(cells) > FIT_EPS ? fit : 0)
  return { ...p, sizing: "grid", fitWidth: keep(p.fitWidth, p.cellsX), fitDepth: keep(p.fitDepth, p.cellsY) }
}

/** mm, the drawer interior; a non-finite value leaves that axis unchanged. */
export function setDrawerInterior(p: BaseplateParams, size: Partial<PlaneSize>): BaseplateParams {
  if (!isDrawerSized(p)) return p
  const c = drawerClearanceOf(p)
  const fit = (v: number | undefined, was: number) => (v !== undefined && Number.isFinite(v) ? round6(v - 2 * c) : was)
  const fitWidth = fit(size.width, p.fitWidth)
  const fitDepth = fit(size.depth, p.fitDepth)
  return fitWidth === p.fitWidth && fitDepth === p.fitDepth ? applyDrawerFill(p) : applyDrawerFill({ ...p, fitWidth, fitDepth })
}

/** mm per side; the interior stays and the plate shrinks or grows by twice the change. Non-finite: unchanged. */
export function setDrawerClearance(p: BaseplateParams, clearance: number): BaseplateParams {
  if (!Number.isFinite(clearance)) return p
  if (!isDrawerSized(p)) return { ...p, drawerClearance: clearance }
  const inner = drawerInterior(p)
  return applyDrawerFill({ ...p, drawerClearance: clearance, fitWidth: round6(inner.width - 2 * clearance), fitDepth: round6(inner.depth - 2 * clearance) })
}

export function setDrawerFill(p: BaseplateParams, fill: DrawerFill): BaseplateParams {
  return applyDrawerFill(p.drawerFill === fill ? p : { ...p, drawerFill: fill })
}

/** A typed count makes the fill manual; a count that doesn't fit stays and the checks report it. */
export function setDrawerCells(p: BaseplateParams, cells: { x?: number; y?: number }): BaseplateParams {
  const next = { ...p, cellsX: cells.x ?? p.cellsX, cellsY: cells.y ?? p.cellsY }
  return isDrawerSized(p) ? { ...next, drawerFill: "manual" } : next
}

function split(leftover: number, align: Align): [number, number] {
  if (align === "start") return [0, leftover]
  if (align === "end") return [leftover, 0]
  return [leftover / 2, leftover / 2]
}

export function plateSizingSummary(p: BaseplateParams): PlateSizingSummary {
  const drawer = isDrawerSized(p)
  const env = baseplateEnvelope(p)
  // In drawer mode the fit is the base even when it can't hold the cells, so the shortfall shows.
  const base = drawer ? { width: p.fitWidth, depth: p.fitDepth } : { width: env.x, depth: env.y }
  const grid = { width: gridSize(p.cellsX), depth: gridSize(p.cellsY) }
  const leftover = { x: round6(base.width - grid.width), y: round6(base.depth - grid.depth) }
  const [left, right] = split(leftover.x, p.alignX)
  const [front, back] = split(leftover.y, p.alignY)
  const capacity = { x: maxCellsFor(base.width), y: maxCellsFor(base.depth) }
  const fill = drawerFillOf(p)
  const auto = drawer && fill === "auto"
  return {
    sizing: drawer ? "drawer" : "grid",
    fill,
    clearance: drawerClearanceOf(p),
    interior: drawer ? drawerInterior(p) : null,
    base: { width: round6(base.width), depth: round6(base.depth) },
    grid,
    cells: { x: p.cellsX, y: p.cellsY },
    capacity,
    capped: { x: auto && capacity.x > MAX_PLATE_CELLS, y: auto && capacity.y > MAX_PLATE_CELLS },
    leftover,
    sides: { left: round6(left), right: round6(right), front: round6(front), back: round6(back) },
    fits: capacity.x >= 1 && capacity.y >= 1 && leftover.x > -FIT_EPS && leftover.y > -FIT_EPS,
  }
}
