import { DEFAULT_BOARD, type BoardParams, type KitParams, type OpenGridPart, type SnapParams } from "../core/params"

export interface OpenGridBenchCase {
  id: string
  label: string
  part: OpenGridPart
  /** A typical edit of the same part, timed as the next preview. */
  edited: OpenGridPart
  /** mm, [width, depth]. */
  bed: [number, number]
}

const FULL_9X9: BoardParams = { ...DEFAULT_BOARD, columns: 9, rows: 9, screws: "todos" }
const FULL_9X9_CUTOUT: BoardParams = {
  ...FULL_9X9,
  offCells: [
    [6, 6],
    [7, 6],
    [8, 6],
    [6, 7],
    [7, 7],
    [8, 7],
    [6, 8],
    [7, 8],
    [8, 8],
  ],
}
const LITE_4X4: BoardParams = { ...DEFAULT_BOARD, variant: "lite", screws: "cantos" }
const FULL_20X20: BoardParams = { ...DEFAULT_BOARD, columns: 20, rows: 20, screws: "todos" }
const SPLIT_20X20: BoardParams = { ...DEFAULT_BOARD, columns: 20, rows: 20, screws: "todos", autoSplit: true }
const SNAP_FULL: SnapParams = { kind: "snap", variant: "full", clearance: 0.1 }
const KIT_FULL: KitParams = { kind: "kit", variant: "full", pegOffset: 0 }

export const OPENGRID_BENCH_CASES: readonly OpenGridBenchCase[] = [
  {
    // The largest board the default 260 mm bed takes (252 mm), with every feature on: the heaviest realistic case.
    id: "opengrid-full-9x9",
    label: "Placa Full 9×9, encaixes, parafusos em todos os cruzamentos",
    part: FULL_9X9,
    edited: { ...FULL_9X9, rows: 8 },
    bed: [260, 260],
  },
  {
    id: "opengrid-full-9x9-cutout",
    label: "Placa Full 9×9 em L (recorte 3×3), encaixes e parafusos em todos os cruzamentos",
    part: FULL_9X9_CUTOUT,
    edited: { ...FULL_9X9_CUTOUT, offCells: [...FULL_9X9_CUTOUT.offCells!, [5, 6]] },
    bed: [260, 260],
  },
  {
    // The cell limit, every feature on, on a custom 560 mm bed: the heaviest board the UI accepts.
    id: "opengrid-full-20x20",
    label: "Placa Full 20×20, encaixes, parafusos em todos os cruzamentos, mesa de 560 mm",
    part: FULL_20X20,
    edited: { ...FULL_20X20, rows: 19 },
    bed: [560, 560],
  },
  {
    id: "opengrid-split-20x20",
    label: "Placa Full 20×20 dividida automaticamente na mesa de 260 mm (9 sub-placas + pinos)",
    part: SPLIT_20X20,
    edited: { ...SPLIT_20X20, rows: 19 },
    bed: [260, 260],
  },
  {
    id: "opengrid-lite-4x4",
    label: "Placa Lite 4×4, encaixes, parafusos nos cantos",
    part: LITE_4X4,
    edited: { ...LITE_4X4, columns: 5 },
    bed: [260, 260],
  },
  {
    id: "opengrid-snap-full",
    label: "Snap normal Full",
    part: SNAP_FULL,
    edited: { ...SNAP_FULL, clearance: 0.15 },
    bed: [260, 260],
  },
  {
    // Two 2 × 1 boards, four labeled calibration snaps and a peg: six distinct pieces, one job each.
    id: "opengrid-kit-full",
    label: "Kit de teste de encaixe Full (4 snaps gravados)",
    part: KIT_FULL,
    edited: { ...KIT_FULL, pegOffset: -0.02 },
    bed: [260, 260],
  },
]
