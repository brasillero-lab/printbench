import type { Vec2 } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { packBeds, type PackItem } from "@/shared/grid/pack"
import type { BoardSplitResult } from "./split"
import { KIT_SNAP_CLEARANCES, SNAP_NUB_TIP } from "./dimensions"
import { boardSize, kitItemsOf, type BoardParams, type BoardVariant, type OpenGridPart, type SnapParams } from "./params"
import { pegExtent } from "./peg"
import { snapClearanceLabel } from "./snap"

/** A distinct solid to build once, laid flat for printing, its footprint centred on the origin. */
export type Piece = { kind: "board"; board: BoardParams } | { kind: "snap"; snap: SnapParams } | { kind: "peg"; offset: number }

export interface LayoutItem {
  /** Index into `pieces`. */
  piece: number
  name: string
  /** Footprint centre on the bed, mm. */
  at: Vec2
}

export interface Layout {
  pieces: Piece[]
  items: LayoutItem[]
  /** Footprint of every item together, mm, x × y. */
  size: [number, number]
}

/** Space between objects on the bed, mm: our choice, room for a slicer's skirt and easy removal. */
export const LAYOUT_GAP = 5

/** Pegs per row in a batch. */
export const PEGS_PER_ROW = 6

export const variantLabel = (v: BoardVariant) => (v === "full" ? "Full" : "Lite")

/** The fit-test boards: 2 × 1, joined along their long edges through the one slot each has there. */
export function kitBoard(variant: BoardVariant): BoardParams {
  return { kind: "board", variant, columns: 2, rows: 1, cornerChamfers: true, connectorSlots: true, screws: "nenhum" }
}

export function pieceSize(p: Piece): [number, number] {
  if (p.kind === "board") {
    const [w, d] = boardSize(p.board)
    return [w, d]
  }
  if (p.kind === "snap") return [2 * SNAP_NUB_TIP, 2 * SNAP_NUB_TIP]
  const e = pegExtent(p.offset)
  return [2 * e.s, e.u[1] - e.u[0]]
}

export function splitPrintItems(part: BoardParams, split: BoardSplitResult): PackItem[] {
  const items = split.subBoards.map(({ piece: { width, depth } }) => ({ width, depth }))
  if (part.includePegs !== false && split.seamPegCount) {
    const [width, depth] = pieceSize({ kind: "peg", offset: part.pegOffset ?? 0 })
    for (let i = 0; i < split.seamPegCount; i++) items.push({ width, depth })
  }
  return items
}

export function splitBedLayout(items: readonly PackItem[], bed: BedArea) {
  const placements = packBeds(items, bed.bedWidth, bed.bedDepth, LAYOUT_GAP)
  const count = placements.every((p) => p.fits) ? new Set(placements.map((p) => p.bed)).size : null
  return { placements, count }
}

export function boardLabel(b: BoardParams): string {
  return `Placa openGrid ${variantLabel(b.variant)} ${b.columns}×${b.rows}`
}

export function partLayout(part: OpenGridPart): Layout {
  switch (part.kind) {
    case "board": {
      const pieces: Piece[] = [{ kind: "board", board: part }]
      return { pieces, items: [{ piece: 0, name: boardLabel(part), at: [0, 0] }], size: pieceSize(pieces[0]) }
    }
    case "snap": {
      const pieces: Piece[] = [{ kind: "snap", snap: part }]
      return { pieces, items: [{ piece: 0, name: `Snap openGrid ${variantLabel(part.variant)}`, at: [0, 0] }], size: pieceSize(pieces[0]) }
    }
    case "peg": {
      const pieces: Piece[] = [{ kind: "peg", offset: part.offset }]
      const [w, d] = pieceSize(pieces[0])
      const n = Math.max(0, Math.floor(part.count))
      const cols = Math.min(n, PEGS_PER_ROW)
      const rows = Math.ceil(n / PEGS_PER_ROW)
      const size: [number, number] = [cols * w + (cols - 1) * LAYOUT_GAP, rows * d + (rows - 1) * LAYOUT_GAP]
      const items = Array.from({ length: n }, (_, i): LayoutItem => {
        const c = i % PEGS_PER_ROW
        const r = Math.floor(i / PEGS_PER_ROW)
        return { piece: 0, name: `Pino de borda openGrid ${i + 1}`, at: [-size[0] / 2 + w / 2 + c * (w + LAYOUT_GAP), size[1] / 2 - d / 2 - r * (d + LAYOUT_GAP)] }
      })
      return { pieces, items, size }
    }
    case "kit": {
      const inc = kitItemsOf(part)
      const pieces: Piece[] = []
      type Block = { width: number; height: number; build: (xCenter: number) => LayoutItem[] }
      const blocks: Block[] = []

      if (inc.boards) {
        const board = kitBoard(part.variant)
        const idx = pieces.push({ kind: "board", board }) - 1
        const [bw, bd] = pieceSize(pieces[idx])
        const label = boardLabel(board)
        blocks.push({
          width: bw,
          height: 2 * bd + LAYOUT_GAP,
          build: (x) => [
            { piece: idx, name: `${label} A`, at: [x, (bd + LAYOUT_GAP) / 2] },
            { piece: idx, name: `${label} B`, at: [x, -(bd + LAYOUT_GAP) / 2] },
          ],
        })
      }

      if (inc.snaps) {
        const firstIdx = pieces.length
        for (const clearance of KIT_SNAP_CLEARANCES) {
          pieces.push({ kind: "snap", snap: { kind: "snap", variant: part.variant, clearance, label: snapClearanceLabel(clearance) } })
        }
        const [sw, sd] = pieceSize(pieces[firstIdx])
        const snapCols = 2
        const snapRows = Math.ceil(KIT_SNAP_CLEARANCES.length / snapCols)
        const gridW = snapCols * sw + (snapCols - 1) * LAYOUT_GAP
        const gridH = snapRows * sd + (snapRows - 1) * LAYOUT_GAP
        const variantName = variantLabel(part.variant)
        blocks.push({
          width: gridW,
          height: gridH,
          build: (x) =>
            KIT_SNAP_CLEARANCES.map((clearance, i) => {
              const col = i % snapCols
              const row = Math.floor(i / snapCols)
              return {
                piece: firstIdx + i,
                name: `Snap openGrid ${variantName} ${snapClearanceLabel(clearance)} mm`,
                at: [x - gridW / 2 + sw / 2 + col * (sw + LAYOUT_GAP), gridH / 2 - sd / 2 - row * (sd + LAYOUT_GAP)],
              }
            }),
        })
      }

      if (inc.peg) {
        const idx = pieces.push({ kind: "peg", offset: part.pegOffset }) - 1
        const [pw, pd] = pieceSize(pieces[idx])
        blocks.push({
          width: pw,
          height: pd,
          build: (x) => [{ piece: idx, name: "Pino de borda openGrid", at: [x, 0] }],
        })
      }

      if (!blocks.length) return { pieces: [], items: [], size: [0, 0] }
      const totalW = blocks.reduce((sum, b) => sum + b.width, 0) + (blocks.length - 1) * LAYOUT_GAP
      const totalH = Math.max(...blocks.map((b) => b.height))
      let cursor = -totalW / 2
      const items: LayoutItem[] = []
      for (const b of blocks) {
        items.push(...b.build(cursor + b.width / 2))
        cursor += b.width + LAYOUT_GAP
      }
      return { pieces, items, size: [totalW, totalH] }
    }
  }
}

export function partFilename(part: OpenGridPart): string {
  switch (part.kind) {
    case "board":
      return `opengrid-${part.variant}-${part.columns}x${part.rows}.3mf`
    case "snap":
      return `opengrid-snap-${part.variant}.3mf`
    case "peg":
      return `opengrid-pinos-${part.count}.3mf`
    case "kit":
      return `opengrid-teste-encaixe-${part.variant}.3mf`
  }
}

/** The 3MF title and the export's name. */
export function partTitle(part: OpenGridPart): string {
  switch (part.kind) {
    case "board":
      return boardLabel(part)
    case "snap":
      return `Snap openGrid ${variantLabel(part.variant)}`
    case "peg":
      return `${part.count} pinos de borda openGrid`
    case "kit":
      return `Teste de encaixe openGrid ${variantLabel(part.variant)}`
  }
}
