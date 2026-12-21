import type { SplitPrefer } from "@/shared/grid/split"
import { FULL_THICKNESS, LITE_THICKNESS, PITCH } from "./dimensions"
import { activeCellBounds, occupiedMask, type CellCoord } from "./mask"

export const OPENGRID_TOOL_NAME = "openGrid"

export type BoardVariant = "full" | "lite"

/** Grid intersections that get a countersunk screw hole. */
export type ScrewPattern = "cantos" | "todos" | "nenhum"

export interface BoardParams {
  kind: "board"
  variant: BoardVariant
  /** Cells along X. */
  columns: number
  /** Cells along Y. */
  rows: number
  cornerChamfers: boolean
  connectorSlots: boolean
  screws: ScrewPattern
  offCells?: readonly CellCoord[]
  /** When true, cuts are solved automatically to fit the bed (replacing manual cuts). */
  autoSplit?: boolean
  splitPrefer?: SplitPrefer
  /** Manual cut indices (1..columns-1 / 1..rows-1), used when autoSplit is off. */
  cutsX?: readonly number[]
  cutsY?: readonly number[]
  /** When split and connectorSlots is on, include the required edge pegs in exports (default true). */
  includePegs?: boolean
  /** Calibrated edge peg offset (mm) used when exporting seam pegs with a split board. */
  pegOffset?: number
}

/** The official normal snap, standalone (or with an engraved clearance label in the fit-test kit). */
export interface SnapParams {
  kind: "snap"
  variant: BoardVariant
  /** Per side, mm: the body is 25.0 − 2·clearance across flats; the nub tips stay 25.6 across. */
  clearance: number
  /** Optional text debossed on the top print face (insertion end). */
  label?: string
}

/** A batch of edge pegs; one peg fits both variants (the slots are 2.4 tall on Full and Lite). */
export interface PegParams {
  kind: "peg"
  count: number
  /** mm, grows (+) or shrinks (−) the outline in its plane. */
  offset: number
}

export interface KitItems {
  boards: boolean
  snaps: boolean
  peg: boolean
}

/** What to print first: two 2 × 1 boards, four labeled calibration snaps, and/or one peg. */
export interface KitParams {
  kind: "kit"
  variant: BoardVariant
  pegOffset: number
  /** Included groups; omitted defaults to all true. */
  boards?: boolean
  snaps?: boolean
  peg?: boolean
}

export function kitItemsOf(p: Pick<KitParams, "boards" | "snaps" | "peg">): KitItems {
  return {
    boards: p.boards ?? true,
    snaps: p.snaps ?? true,
    peg: p.peg ?? true,
  }
}

export type OpenGridPart = BoardParams | SnapParams | PegParams | KitParams

export type PartKind = OpenGridPart["kind"]

export const PART_KINDS: readonly PartKind[] = ["board", "snap", "peg", "kit"]

/** The variant is the board's (`board.variant`) and applies to the snap and the kit too. */
export interface OpenGridState {
  part: PartKind
  board: BoardParams
  snap: { clearance: number }
  peg: { count: number; offset: number }
  kit: KitItems
}

/** Official Full boards mount with separate mounting snaps; Lite boards screw straight to the wall. */
export const DEFAULT_SCREWS: Record<BoardVariant, ScrewPattern> = { full: "nenhum", lite: "cantos" }

export const DEFAULT_BOARD: BoardParams = {
  kind: "board",
  variant: "full",
  columns: 4,
  rows: 4,
  cornerChamfers: true,
  connectorSlots: true,
  screws: DEFAULT_SCREWS.full,
}

/** 0.1 per side on the straight contact faces (24.8 body in the 25.0 land, original CAD). */
export const DEFAULT_SNAP_CLEARANCE = 0.1

export const DEFAULT_PEG_COUNT = 8

export const DEFAULT_KIT: KitItems = { boards: true, snaps: true, peg: true }

export const DEFAULT_STATE: OpenGridState = {
  part: "board",
  board: DEFAULT_BOARD,
  snap: { clearance: DEFAULT_SNAP_CLEARANCE },
  peg: { count: DEFAULT_PEG_COUNT, offset: 0 },
  kit: DEFAULT_KIT,
}

/** Cells per side. */
export const CELL_LIMITS = [1, 20] as const

/** Snap clearance per side, mm. */
export const SNAP_CLEARANCE_LIMITS = [0, 0.3] as const

/** Peg outline offset, mm; "print at 99.5 %" is about −0.0125 on the lobes. */
export const PEG_OFFSET_LIMITS = [-0.15, 0.05] as const

/** Peg offsets are whole multiples of this, mm: a sub-micron Clipper offset leaves a self-crossing outline. */
export const PEG_OFFSET_STEP = 0.001

export const PEG_COUNT_LIMITS = [1, 24] as const

/** The part the editor shows and exports. */
export function currentPart(state: OpenGridState): OpenGridPart {
  const { variant } = state.board
  switch (state.part) {
    case "board":
      return { ...state.board, pegOffset: state.peg.offset }
    case "snap":
      return { kind: "snap", variant, clearance: state.snap.clearance }
    case "peg":
      return { kind: "peg", count: state.peg.count, offset: state.peg.offset }
    case "kit":
      return { kind: "kit", variant, pegOffset: state.peg.offset, ...state.kit }
  }
}

export function boardThickness(variant: BoardVariant): number {
  return variant === "full" ? FULL_THICKNESS : LITE_THICKNESS
}

export function validBoardDimensions({ columns, rows }: BoardParams): boolean {
  return [columns, rows].every((v) => Number.isInteger(v) && v >= CELL_LIMITS[0] && v <= CELL_LIMITS[1])
}

/** mm, x × y × z (footprint of active cells when any are turned off). */
export function boardSize(p: BoardParams): [number, number, number] {
  const t = boardThickness(p.variant)
  if (!p.offCells?.length || !validBoardDimensions(p)) {
    return [p.columns * PITCH, p.rows * PITCH, t]
  }
  const bounds = activeCellBounds(occupiedMask(p.columns, p.rows, p.offCells), p.columns, p.rows)
  if (!bounds) return [0, 0, t]
  return [(bounds.maxX - bounds.minX + 1) * PITCH, (bounds.maxY - bounds.minY + 1) * PITCH, t]
}
