import type { Vec2 } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { buildGridSplitPlan, solveAutoCuts, type GridSplitPiece, type GridSplitPlan } from "@/shared/grid/split"
import type { QuarterTurn } from "./board"
import { PITCH } from "./dimensions"
import { isCellOn, occupiedMask, type CellCoord } from "./mask"
import { validBoardDimensions, type BoardParams } from "./params"

export interface ChamferSite {
  at: Vec2
  turn: QuarterTurn
}

export interface SubBoardSpec {
  piece: GridSplitPiece
  /** Local board parameters for this sub-piece (cornerChamfers is false; outer chamfers come from `chamfers`). */
  board: BoardParams
  /** External corner chamfers inherited from the assembled whole board, in local sub-board coordinates. */
  chamfers: ChamferSite[]
  /** World XY centre of this sub-piece in the assembled whole board (mm). */
  assembleAt: Vec2
  /** Local active cell span, cols × rows. */
  cols: number
  rows: number
}

export interface BoardSplitResult {
  plan: GridSplitPlan
  subBoards: SubBoardSpec[]
  /** True when the board has at least one active cut (auto or manual). */
  isSplit: boolean
  /** True when autoSplit is on but no split can fit the bed (bed < one cell). */
  autoImpossible: boolean
  /** Exact number of edge pegs required to join all facing seam slots across the active cuts. */
  seamPegCount: number
}

const CORNERS: readonly { qx: 1 | -1; qy: 1 | -1; turn: QuarterTurn }[] = [
  { qx: 1, qy: 1, turn: 0 },
  { qx: -1, qy: 1, turn: 1 },
  { qx: -1, qy: -1, turn: 2 },
  { qx: 1, qy: -1, turn: 3 },
]

export function hasBoardCuts(b: BoardParams): boolean {
  return Boolean(b.autoSplit || b.cutsX?.length || b.cutsY?.length)
}

/** Counts pairs of facing edge connector slots across every internal cut seam, excluding orthogonal 4-way intersections. */
export function countSeamPegs(
  columns: number,
  rows: number,
  mask: readonly boolean[],
  cutsX: readonly number[],
  cutsY: readonly number[],
  connectorSlots: boolean
): number {
  if (!connectorSlots) return 0
  const on = (i: number, j: number) => isCellOn(mask, columns, rows, i, j)
  const cutXSet = new Set(cutsX)
  const cutYSet = new Set(cutsY)
  let total = 0
  for (const k of cutsX) {
    for (let j = 1; j < rows; j++) {
      if (cutYSet.has(j)) continue
      if (on(k - 1, j - 1) && on(k - 1, j) && on(k, j - 1) && on(k, j)) total++
    }
  }
  for (const k of cutsY) {
    for (let i = 1; i < columns; i++) {
      if (cutXSet.has(i)) continue
      if (on(i - 1, k - 1) && on(i, k - 1) && on(i - 1, k) && on(i, k)) total++
    }
  }
  return total
}

/**
 * Computes the split plan, sub-board specs (with chamfers restricted to outer assembled corners),
 * and exact seam peg count for an openGrid board.
 */
export function planBoardSplit(b: BoardParams, bedArea: BedArea): BoardSplitResult {
  if (!validBoardDimensions(b)) {
    return {
      plan: { cutsX: [], cutsY: [], cols: 1, rows: 1, pieces: [] },
      subBoards: [],
      isSplit: false,
      autoImpossible: false,
      seamPegCount: 0,
    }
  }
  const mask = occupiedMask(b.columns, b.rows, b.offCells)
  let cutsX: readonly number[] = []
  let cutsY: readonly number[] = []
  let autoImpossible = false

  if (b.autoSplit) {
    const solved = solveAutoCuts({
      cellsX: b.columns,
      cellsY: b.rows,
      pitch: PITCH,
      mask,
      bedWidth: bedArea.bedWidth,
      bedDepth: bedArea.bedDepth,
      prefer: b.splitPrefer ?? "equal",
    })
    if (solved) {
      cutsX = solved.cutsX
      cutsY = solved.cutsY
    } else {
      autoImpossible = true
    }
  } else {
    cutsX = b.cutsX ?? []
    cutsY = b.cutsY ?? []
  }

  const plan = buildGridSplitPlan({
    cellsX: b.columns,
    cellsY: b.rows,
    pitch: PITCH,
    cutsX,
    cutsY,
    bedWidth: bedArea.bedWidth,
    bedDepth: bedArea.bedDepth,
    mask,
  })

  const isSplit = plan.cutsX.length > 0 || plan.cutsY.length > 0
  const globalOn = (i: number, j: number) => isCellOn(mask, b.columns, b.rows, i, j)

  const subBoards: SubBoardSpec[] = plan.pieces.map((piece) => {
    const [cx0, cx1] = piece.cellX
    const [cy0, cy1] = piece.cellY
    const cols = cx1 - cx0
    const rows = cy1 - cy0
    const cellSet = new Set(piece.cells.map(([ix, iy]) => `${ix},${iy}`))
    const localOff: CellCoord[] = []
    for (let ly = 0; ly < rows; ly++) {
      for (let lx = 0; lx < cols; lx++) {
        if (!cellSet.has(`${cx0 + lx},${cy0 + ly}`)) localOff.push([lx, ly])
      }
    }
    const chamfers: ChamferSite[] = []
    if (b.cornerChamfers) {
      for (const [gx, gy] of piece.cells) {
        const lx = gx - cx0
        const ly = gy - cy0
        for (const { qx, qy, turn } of CORNERS) {
          if (!globalOn(gx + qx, gy) && !globalOn(gx, gy + qy)) {
            chamfers.push({
              at: [(lx + (qx > 0 ? 1 : 0) - cols / 2) * PITCH, (ly + (qy > 0 ? 1 : 0) - rows / 2) * PITCH],
              turn,
            })
          }
        }
      }
    }
    const board: BoardParams = {
      kind: "board",
      variant: b.variant,
      columns: cols,
      rows,
      cornerChamfers: false,
      connectorSlots: b.connectorSlots,
      screws: b.screws,
      ...(localOff.length ? { offCells: localOff } : {}),
    }
    return {
      piece,
      board,
      chamfers,
      assembleAt: [(piece.x0 + piece.x1) / 2, (piece.y0 + piece.y1) / 2],
      cols,
      rows,
    }
  })

  const seamPegCount = isSplit ? countSeamPegs(b.columns, b.rows, mask, plan.cutsX, plan.cutsY, b.connectorSlots) : 0
  return { plan, subBoards, isSplit, autoImpossible, seamPegCount }
}

/** Exact geometric identity key for a sub-board in local coordinates (for deduplicating identical copies). */
export function subBoardKey(sub: SubBoardSpec): string {
  const b = sub.board
  const off = b.offCells?.length ? b.offCells.map(([x, y]) => `${x},${y}`).join(";") : ""
  const ch = sub.chamfers.length
    ? [...sub.chamfers]
        .sort((a, c) => a.at[0] - c.at[0] || a.at[1] - c.at[1] || a.turn - c.turn)
        .map((c) => `${Math.round(c.at[0] * 100)},${Math.round(c.at[1] * 100)}:${c.turn}`)
        .join(";")
    : ""
  return `${b.variant}|${b.columns}x${b.rows}|${b.connectorSlots ? 1 : 0}|${b.screws}|${off}|${ch}`
}

/** Deduplicates geometrically identical sub-boards so preview and export build each distinct sub-board once. */
export function deduplicateSubBoards(subBoards: readonly SubBoardSpec[]): { unique: SubBoardSpec[]; map: number[] } {
  const indexByKey = new Map<string, number>()
  const unique: SubBoardSpec[] = []
  const map: number[] = new Array(subBoards.length)
  for (let i = 0; i < subBoards.length; i++) {
    const sub = subBoards[i]
    const key = subBoardKey(sub)
    let idx = indexByKey.get(key)
    if (idx === undefined) {
      idx = unique.length
      indexByKey.set(key, idx)
      unique.push(sub)
    }
    map[i] = idx
  }
  return { unique, map }
}
