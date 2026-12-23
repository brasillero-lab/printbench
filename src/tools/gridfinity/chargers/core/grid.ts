import type { BedArea } from "@/shared/bed/bedArea"
import { formatNumber } from "@/shared/format"
import {
  activeCellBounds,
  connectedComponents,
  maskDiagnosis,
} from "@/shared/grid/mask"
import { FOOT_STYLES, type FootStyle } from "../../core/bin"
import { binNominalHeight, binOuterSize, PITCH } from "../../core/spec"

export const UNITS = 4
export const HEIGHT = binNominalHeight(UNITS)
export const MAX_SIDE = 10
export const CLEARANCE = { min: 0.25, max: 0.6, step: 0.05, initial: 0.35 }
/** How far the groove between cells goes down from the top, in mm. A design choice. */
export const GROOVE_DEPTH = 3
export const PLUGS = {
  br10: { label: "Brasil 10 A", detail: "Três pinos de 4 mm" },
  br20: { label: "Brasil 20 A", detail: "Três pinos de 4,8 mm" },
  eu: { label: "Europa", detail: "Tipo C · Dois pinos convergentes" },
  us: {
    label: "EUA/CA · A",
    detail: "Tipo A polarizado · Uma lâmina mais larga",
  },
  b: { label: "EUA/CA · B", detail: "Tipo B · Duas lâminas e terra" },
  jp: { label: "Japão", detail: "Tipo A · Lâminas iguais ou uma mais larga" },
  none: { label: "Sem furo", detail: "Deixa a superfície plana" },
} as const
export type Plug = keyof typeof PLUGS
export type PlugType = Exclude<Plug, "none">
export const TYPES = Object.keys(PLUGS) as Plug[]
export interface Cell {
  type: Plug
  // Stored in quarter turns. Half a unit is a 45° step.
  turn: number
  // A removed cell keeps its plug for when it comes back.
  off?: true
}
export interface Grid {
  columns: number
  rows: number
  cells: Cell[]
  clearance: number
  footStyle: FootStyle
  /** Outlines the top of each cell as a separate bin. */
  grooves: boolean
}
export const TURN_STEP = 0.5
export const DEFAULT_TURN = 0.5
const FIRST: Cell = { type: "br10", turn: DEFAULT_TURN }
export const DEFAULT_GRID: Grid = {
  columns: 1,
  rows: 1,
  cells: [FIRST],
  clearance: CLEARANCE.initial,
  footStyle: "solid",
  grooves: false,
}

export function isDefault(grid: Grid) {
  return (
    grid.columns === 1 &&
    grid.rows === 1 &&
    grid.cells[0].type === FIRST.type &&
    grid.cells[0].turn === FIRST.turn &&
    !grid.cells[0].off &&
    grid.clearance === CLEARANCE.initial &&
    grid.footStyle === DEFAULT_GRID.footStyle &&
    grid.grooves === DEFAULT_GRID.grooves
  )
}

export const sideValid = (n: number) =>
  Number.isInteger(n) && n >= 1 && n <= MAX_SIDE
export const hasPlugs = (grid: Grid) =>
  grid.cells.some((c) => !c.off && c.type !== "none")
export function clearanceError(grid: Grid) {
  if (!hasPlugs(grid)) return
  const mm = grid.clearance
  if (!Number.isFinite(mm) || mm < CLEARANCE.min || mm > CLEARANCE.max)
    return "Use uma folga por lado entre 0,25 e 0,6 mm."
}

/** Cells still in the block. The shared mask helpers count rows from the front, so A1 is on the last row. */
export function activeMask({ columns, rows, cells }: Grid) {
  return cells.map(
    (_, i) =>
      !cells[(rows - 1 - Math.floor(i / columns)) * columns + (i % columns)].off
  )
}

/** Removes exactly the listed cells, given as [column, row from the front]. */
export function setOffCells(
  grid: Grid,
  offCells: readonly (readonly [number, number])[]
): Grid {
  const off = new Set(
    offCells.map(([x, y]) => (grid.rows - 1 - y) * grid.columns + x)
  )
  if (grid.cells.every((c, i) => !!c.off === off.has(i))) return grid
  return {
    ...grid,
    cells: grid.cells.map(({ type, turn }, i) =>
      off.has(i) ? { type, turn, off: true } : { type, turn }
    ),
  }
}

/** Keeps the largest group of cells joined by their sides. */
export function keepLargest(grid: Grid): Grid {
  const mask = activeMask(grid)
  const keep = new Set(connectedComponents(mask, grid.columns, grid.rows)[0])
  return setOffCells(
    grid,
    mask.flatMap((_, i) =>
      keep.has(i)
        ? []
        : [[i % grid.columns, Math.floor(i / grid.columns)] as const]
    )
  )
}

/** Cells that face each other across a corner are fine: their round corners stay 3.8 mm apart. */
export const diagnose = (grid: Grid) => ({
  ...maskDiagnosis(activeMask(grid), grid.columns, grid.rows),
  pinches: [],
})

export function maskError(grid: Grid) {
  const { active, componentCount } = diagnose(grid)
  if (!active) return "Ligue pelo menos uma célula."
  if (componentCount > 1)
    return `Peça dividida em ${formatNumber(componentCount)} partes. Ligue as partes pelos lados ou mantenha só a maior.`
}

export function isGrid(value: unknown): value is Grid {
  if (!value || typeof value !== "object") return false
  const { columns, rows, clearance, cells, footStyle, grooves } =
    value as Grid
  return (
    sideValid(columns) &&
    sideValid(rows) &&
    Number.isFinite(clearance) &&
    FOOT_STYLES.includes(footStyle) &&
    typeof grooves === "boolean" &&
    Array.isArray(cells) &&
    cells.length === columns * rows &&
    cells.every(
      (c) =>
        c &&
        typeof c.type === "string" &&
        TYPES.includes(c.type) &&
        typeof c.turn === "number" &&
        Number.isInteger(c.turn / TURN_STEP) &&
        c.turn >= 0 &&
        c.turn < 4 &&
        (c.off === undefined || c.off === true) &&
        (c.type !== "none" || c.turn === 0)
    )
  )
}

export function resize(grid: Grid, columns: number, rows: number): Grid {
  if (!sideValid(columns) || !sideValid(rows))
    throw new Error(
      `Escolha um número inteiro entre 1 e ${formatNumber(MAX_SIDE)} para cada lado da grade.`
    )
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
    if (cell.off || !targets.includes(address(grid, i))) return cell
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

/** Size in cells of the block that is left, and its centre in grid coordinates. */
export function footprint(grid: Grid) {
  const { columns, rows } = grid
  const box = activeCellBounds(activeMask(grid), columns, rows) ?? {
    minX: 0,
    maxX: columns - 1,
    minY: 0,
    maxY: rows - 1,
  }
  const at: [number, number] = [
    ((box.minX + box.maxX + 1 - columns) / 2) * PITCH,
    ((box.minY + box.maxY + 1 - rows) / 2) * PITCH,
  ]
  return {
    columns: box.maxX - box.minX + 1,
    rows: box.maxY - box.minY + 1,
    at,
  }
}

export function layout(grid: Grid, bed: BedArea) {
  const { columns, rows, at } = footprint(grid)
  const width = binOuterSize(columns),
    depth = binOuterSize(rows)
  const fits = width <= bed.bedWidth && depth <= bed.bedDepth
  const turn = !fits && depth <= bed.bedWidth && width <= bed.bedDepth
  return { width, depth, at, turn, overflows: !fits && !turn }
}
