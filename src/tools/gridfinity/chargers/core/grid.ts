import type { BedArea } from "@/shared/bed/bedArea"
import { MessageError } from "@/shared/errors"
import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { binNominalHeight, binOuterSize, PITCH } from "../../core/spec"

export const UNITS = 4
export const HEIGHT = binNominalHeight(UNITS)
export const MAX_SIDE = 10
export const CLEARANCE = { min: 0.25, max: 0.6, step: 0.05, initial: 0.35 }
// Order of the picker; labels and details live under `chargers.plugs.<type>`.
export const TYPES = ["br10", "br20", "eu", "us", "b", "jp", "none"] as const
export type Plug = (typeof TYPES)[number]
export type PlugType = Exclude<Plug, "none">
export interface Cell {
  type: Plug
  // Stored in quarter turns. Half a unit is a 45° step.
  turn: number
}
export interface Grid {
  columns: number
  rows: number
  cells: Cell[]
  clearance: number
}
export const TURN_STEP = 0.5
export const DEFAULT_TURN = 0.5
const FIRST: Cell = { type: "br10", turn: DEFAULT_TURN }
export const DEFAULT_GRID: Grid = {
  columns: 1,
  rows: 1,
  cells: [FIRST],
  clearance: CLEARANCE.initial,
}

export function isDefault(grid: Grid) {
  return (
    grid.columns === 1 &&
    grid.rows === 1 &&
    grid.cells[0].type === FIRST.type &&
    grid.cells[0].turn === FIRST.turn &&
    grid.clearance === CLEARANCE.initial
  )
}

export const sideValid = (n: number) =>
  Number.isInteger(n) && n >= 1 && n <= MAX_SIDE
export const hasPlugs = (grid: Grid) =>
  grid.cells.some((c) => c.type !== "none")
export function clearanceError(grid: Grid): Message | undefined {
  if (!hasPlugs(grid)) return
  const mm = grid.clearance
  if (!Number.isFinite(mm) || mm < CLEARANCE.min || mm > CLEARANCE.max)
    return message("chargers.errors.clearance", { min: formatNumber(CLEARANCE.min), max: formatNumber(CLEARANCE.max) })
}

export function isGrid(value: unknown): value is Grid {
  if (!value || typeof value !== "object") return false
  const { columns, rows, clearance, cells } = value as Grid
  return (
    sideValid(columns) &&
    sideValid(rows) &&
    Number.isFinite(clearance) &&
    Array.isArray(cells) &&
    cells.length === columns * rows &&
    cells.every(
      (c) =>
        c &&
        typeof c.type === "string" &&
        (TYPES as readonly string[]).includes(c.type) &&
        typeof c.turn === "number" &&
        Number.isInteger(c.turn / TURN_STEP) &&
        c.turn >= 0 &&
        c.turn < 4 &&
        (c.type !== "none" || c.turn === 0)
    )
  )
}

export function resize(grid: Grid, columns: number, rows: number): Grid {
  if (!sideValid(columns) || !sideValid(rows))
    throw new MessageError(message("chargers.errors.side", { max: formatNumber(MAX_SIDE) }))
  if (grid.columns === columns && grid.rows === rows) return grid
  const cells = Array.from({ length: columns * rows }, (_, i) => {
    const col = i % columns,
      row = Math.floor(i / columns)
    return col < grid.columns && row < grid.rows
      ? grid.cells[row * grid.columns + col]
      : FIRST
  })
  return { ...grid, columns, rows, cells }
}

export type CellAction = Plug | "left" | "right" | "resetRotation"

function editCell(cell: Cell, action: CellAction): Cell {
  if (action === "left" || action === "right" || action === "resetRotation") {
    if (cell.type === "none") return cell
    const step = action === "left" ? TURN_STEP : -TURN_STEP
    return {
      ...cell,
      turn:
        action === "resetRotation" ? DEFAULT_TURN : (cell.turn + step + 4) % 4,
    }
  }
  return {
    type: action,
    turn:
      action === "none" ? 0 : cell.type === "none" ? DEFAULT_TURN : cell.turn,
  }
}

export function changeCells(
  grid: Grid,
  targets: readonly string[],
  action: CellAction
): Grid {
  let changed = false
  const cells = grid.cells.map((cell, i) => {
    if (!targets.includes(address(grid, i))) return cell
    const next = editCell(cell, action)
    if (cell.type === next.type && cell.turn === next.turn) return cell
    changed = true
    return next
  })
  return changed ? { ...grid, cells } : grid
}

export function address(grid: Grid, i: number) {
  return (
    String.fromCharCode(65 + (i % grid.columns)) +
    formatNumber(1 + Math.floor(i / grid.columns))
  )
}

// Row 1 is the back row when viewed from above.
export function center(grid: Grid, i: number): [number, number] {
  return [
    ((i % grid.columns) - (grid.columns - 1) / 2) * PITCH,
    ((grid.rows - 1) / 2 - Math.floor(i / grid.columns)) * PITCH,
  ]
}
export function layout(grid: Grid, bed: BedArea) {
  const width = binOuterSize(grid.columns),
    depth = binOuterSize(grid.rows)
  const fits = width <= bed.bedWidth && depth <= bed.bedDepth
  const turn = !fits && depth <= bed.bedWidth && width <= bed.bedDepth
  return { width, depth, turn, overflows: !fits && !turn }
}
