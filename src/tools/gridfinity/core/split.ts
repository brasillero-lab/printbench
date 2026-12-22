/**
 * Cuts run only along grid lines across the whole plate. The plate is modelled once and cut there: a piece is never
 * a separately padded and rounded plate, and padding stays on the outer pieces.
 */
import { formatMm } from "@/shared/format"
import {
  effectiveAutoBounds,
  fitsBedRect,
  gridAxisLines,
  partitionAxis as partitionGridAxis,
  solveAutoCuts as solveGridAutoCuts,
  SPLIT_PREFERS,
  type SplitPrefer,
} from "@/shared/grid/split"
import { countPlan } from "./planCount"
import { check, messagesOf, type Check } from "./checks"
import { message, type Message } from "@/shared/message"
import { cellIndex, cellsBounds, components, type PlateGrid } from "./outline"
import { PITCH } from "./spec"

export { SPLIT_PREFERS, type SplitPrefer }

export type SplitMode = "off" | "auto" | "manual"
export const SPLIT_MODES: readonly SplitMode[] = ["off", "auto", "manual"]

export interface SplitInput {
  cellsX: number
  cellsY: number
  /** mm, padding included. */
  width: number
  depth: number
  /** −X / front edge of the first cell, in plate coordinates. */
  gridX0: number
  gridY0: number
  bedWidth: number
  bedDepth: number
  mode: SplitMode
  prefer: SplitPrefer
  cutsX: readonly number[]
  cutsY: readonly number[]
  on?: readonly boolean[]
}

export interface Piece {
  col: number
  row: number
  /** 1-based, row-major from the front-left piece. */
  number: number
  /** Plate coordinates, mm, padding included. */
  x0: number
  x1: number
  y0: number
  y1: number
  cellX: [number, number]
  cellY: [number, number]
  cells: number[]
  fits: boolean
}

export interface SplitPlan {
  cutsX: number[]
  cutsY: number[]
  cols: number
  rows: number
  pieces: Piece[]
}

export function fitsBed(w: number, d: number, bedW: number, bedD: number): boolean {
  return fitsBedRect(w, d, bedW, bedD)
}

export function partitionAxis(
  n: number,
  padStart: number,
  padEnd: number,
  bed: number,
  prefer: SplitPrefer
): number[] | null {
  return partitionGridAxis(n, PITCH, padStart, padEnd, bed, prefer)
}

export function splitPaddings(s: Pick<SplitInput, "cellsX" | "cellsY" | "width" | "depth" | "gridX0" | "gridY0">): {
  x: [number, number]
  y: [number, number]
} {
  return {
    x: [s.gridX0 + s.width / 2, s.width / 2 - (s.gridX0 + s.cellsX * PITCH)],
    y: [s.gridY0 + s.depth / 2, s.depth / 2 - (s.gridY0 + s.cellsY * PITCH)],
  }
}

/** As-is bed orientation first on ties. Memoized and shared: callers must not mutate the result. */
export function autoCuts(s: SplitInput): { cutsX: number[]; cutsY: number[] } | null {
  const maskKey = s.on?.includes(false) ? s.on.map((v) => (v ? "1" : "0")).join("") : ""
  const key = JSON.stringify([s.cellsX, s.cellsY, s.width, s.depth, s.gridX0, s.gridY0, s.bedWidth, s.bedDepth, s.prefer, maskKey])
  if (autoCache.has(key)) {
    const hit = autoCache.get(key)!
    autoCache.delete(key)
    autoCache.set(key, hit)
    return hit
  }
  countPlan("autoCuts")
  const { x: padX, y: padY } = splitPaddings(s)
  const out = solveGridAutoCuts({
    cellsX: s.cellsX,
    cellsY: s.cellsY,
    pitch: PITCH,
    padX,
    padY,
    mask: s.on,
    bedWidth: s.bedWidth,
    bedDepth: s.bedDepth,
    prefer: s.prefer,
  })
  autoCache.set(key, out)
  if (autoCache.size > 16) autoCache.delete(autoCache.keys().next().value!)
  return out
}

const autoCache = new Map<string, { cutsX: number[]; cutsY: number[] } | null>()

export function splitChecks(s: SplitInput): Check<"splitMode" | "splitPrefer" | "cutsX" | "cutsY" | "fitWidth" | "fitDepth">[] {
  if (s.mode === "off") return []
  if (!SPLIT_MODES.includes(s.mode) || (s.mode === "auto" && !SPLIT_PREFERS.includes(s.prefer))) return [check("mode", ["splitMode", "splitPrefer"], message("gridfinity.rules.split.mode"))]
  if (!(Number.isFinite(s.bedWidth) && s.bedWidth > 0 && Number.isFinite(s.bedDepth) && s.bedDepth > 0)) {
    return [check("bed", [], message("gridfinity.rules.split.bed"))]
  }
  const out: ReturnType<typeof splitChecks> = []
  if (s.mode === "manual") {
    for (const [name, cuts, n, field] of [
      ["X", s.cutsX, s.cellsX, "cutsX"],
      ["Y", s.cutsY, s.cellsY, "cutsY"],
    ] as const) {
      if (!Array.isArray(cuts) || cuts.some((c) => !Number.isInteger(c) || c < 1 || c > n - 1)) {
        out.push(check(field, [field, "splitMode"], message("gridfinity.rules.split.cutsRange", { axis: name, max: String(n - 1) })))
      } else if (new Set(cuts).size !== cuts.length) {
        out.push(check(field, [field, "splitMode"], message("gridfinity.rules.split.cutsRepeated", { axis: name })))
      }
    }
  } else if (!autoCuts(s)) {
    const why = noSplitCause(s)
    out.push(check("auto", ["splitMode", why.axis === "x" ? "fitWidth" : "fitDepth"], message(`gridfinity.rules.split.auto.${why.reason}`, { bedWidth: formatMm(s.bedWidth), bedDepth: formatMm(s.bedDepth), pad: formatMm(why.pad), size: formatMm(why.size) })))
  }
  return out
}

export const splitErrors = (s: SplitInput): Message[] => messagesOf(splitChecks(s))

export interface NoSplitCause {
  axis: "x" | "y"
  size: number
  /** Which piece is too big: a single cell, or the outer column or row that carries the printed padding. */
  reason: "cell" | "onlyColumn" | "leftColumn" | "rightColumn" | "onlyRow" | "frontRow" | "backRow"
  /** Printed padding on that piece, mm. */
  pad: number
}

/** The surviving outer edge pieces carry drawer padding on their side, a single occupied column both; the larger axis first. */
export function noSplitCause(s: SplitInput): NoSplitCause {
  const { x: rawPadX, y: rawPadY } = splitPaddings(s)
  const eff = effectiveAutoBounds(s.cellsX, s.cellsY, s.on, rawPadX, rawPadY)
  const spanX = eff?.spanX ?? s.cellsX
  const spanY = eff?.spanY ?? s.cellsY
  const padX = eff?.padX ?? rawPadX
  const padY = eff?.padY ?? rawPadY
  const span = (n: number, pad: [number, number]) => (n === 1 ? PITCH + pad[0] + pad[1] : PITCH + Math.max(pad[0], pad[1]))
  const sx = span(spanX, padX)
  const sy = span(spanY, padY)
  const axis: "x" | "y" = sx >= sy ? "x" : "y"
  const n = axis === "x" ? spanX : spanY
  const pad = axis === "x" ? padX : padY
  const size = axis === "x" ? sx : sy
  if (pad[0] + pad[1] <= 1e-9) return { axis, size: PITCH, reason: "cell", pad: 0 }
  const reason = axis === "x" ? (n === 1 ? "onlyColumn" : pad[0] >= pad[1] ? "leftColumn" : "rightColumn") : n === 1 ? "onlyRow" : pad[0] >= pad[1] ? "frontRow" : "backRow"
  return { axis, size, reason, pad: n === 1 ? pad[0] + pad[1] : Math.max(pad[0], pad[1]) }
}

export function effectiveCuts(s: SplitInput): { cutsX: number[]; cutsY: number[] } {
  if (s.mode === "off" || splitErrors(s).length) return { cutsX: [], cutsY: [] }
  if (s.mode === "auto") return autoCuts(s)!
  const sorted = (c: readonly number[]) => [...c].sort((a, b) => a - b)
  return { cutsX: sorted(s.cutsX), cutsY: sorted(s.cutsY) }
}

/** A piece is a group of occupied, side-sharing cells of one cut rectangle, so a rectangle may hold several or none. */
export function splitPlan(s: SplitInput): SplitPlan {
  const { cutsX, cutsY } = effectiveCuts(s)
  const bx = [0, ...cutsX, s.cellsX]
  const by = [0, ...cutsY, s.cellsY]
  const g = splitGrid(s)
  const cols = bx.length - 1
  const rows = by.length - 1
  const pieces: Piece[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const rect: number[] = []
      for (let iy = by[row]; iy < by[row + 1]; iy++) for (let ix = bx[col]; ix < bx[col + 1]; ix++) rect.push(cellIndex(g, ix, iy))
      for (const cells of components(g, rect)) {
        const b = cellsBounds(g, cells)
        pieces.push({
          col,
          row,
          number: pieces.length + 1,
          ...b,
          cells,
          fits: fitsBed(b.x1 - b.x0, b.y1 - b.y0, s.bedWidth, s.bedDepth),
        })
      }
    }
  }
  return { cutsX, cutsY, cols, rows, pieces }
}

export function splitGrid(s: SplitInput): PlateGrid {
  const { x: padX, y: padY } = splitPaddings(s)
  return {
    cellsX: s.cellsX,
    cellsY: s.cellsY,
    xs: gridAxisLines(s.cellsX, PITCH, padX),
    ys: gridAxisLines(s.cellsY, PITCH, padY),
    on: s.on ?? Array<boolean>(s.cellsX * s.cellsY).fill(true),
  }
}

/** The piece's object name in the exported file (data). */
export function pieceLabel(piece: Piece, total: number): string {
  return `Base ${piece.number}/${total} (col ${piece.col + 1}, lin ${piece.row + 1})`
}

/** The same name, for display. */
export function pieceLabelMessage(piece: Piece, total: number): Message {
  return message("gridfinity.naming.platePiece", { number: String(piece.number), total: String(total), col: String(piece.col + 1), row: String(piece.row + 1) })
}
