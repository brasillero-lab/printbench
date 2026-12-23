import { describe, expect, it } from "vitest"

import { DEFAULT_BOARD, type BoardParams, type OpenGridPart } from "./params"
import { messageText } from "@/i18n/testing"
import type { BedArea } from "@/shared/bed/bedArea"
import { checkBedFit, validatePart as validate } from "./validation"

// Issues as the editor shows them, in pt-BR unless told otherwise.
const validatePart = (part: OpenGridPart, bed: BedArea, locale?: "en") =>
  validate(part, bed).map((i) => ({ ...i, message: messageText(i.message, locale) }))

const BED_260 = { bedWidth: 260, bedDepth: 260 }
const board = (over: Partial<BoardParams>): BoardParams => ({ ...DEFAULT_BOARD, ...over })

describe("validatePart", () => {
  it("accepts the default board", () => {
    expect(validatePart(DEFAULT_BOARD, BED_260)).toEqual([])
  })

  it("refuses cell counts that are not whole numbers from 1 to 20", () => {
    for (const columns of [0, -1, 2.5, 21, Number.NaN]) {
      expect(validatePart(board({ columns }), BED_260)).toEqual([{ field: "columns", severity: "error", message: "Colunas: use um número inteiro de 1 a 20." }])
    }
    expect(validatePart(board({ rows: 0 }), BED_260)).toEqual([{ field: "rows", severity: "error", message: "Linhas: use um número inteiro de 1 a 20." }])
    expect(validatePart(board({ columns: 1, rows: 1 }), BED_260)).toEqual([])
    expect(validatePart(board({ columns: 20, rows: 1 }), { bedWidth: 600, bedDepth: 100 })).toEqual([])
  })

  it("refuses screws on a board with no internal intersection", () => {
    expect(validatePart(board({ columns: 1, rows: 3, screws: "cantos" }), BED_260)).toEqual([
      {
        field: "screws",
        severity: "error",
        message: "Parafusos nos cantos pedem pelo menos 2 × 2 células: uma placa de 1 × 3 não tem cruzamento interno na grade.",
      },
    ])
    expect(validatePart(board({ columns: 4, rows: 1, screws: "todos" }), BED_260)[0].message).toBe(
      "Parafusos em todos os cruzamentos pedem pelo menos 2 × 2 células: uma placa de 4 × 1 não tem cruzamento interno na grade."
    )
    expect(validatePart(board({ columns: 1, rows: 1, screws: "nenhum" }), BED_260)).toEqual([])
    expect(validatePart(board({ columns: 2, rows: 2, screws: "cantos" }), BED_260)).toEqual([])
  })

  it("warns concisely on a board larger than the bed", () => {
    // 10 × 28 = 280 > 260.
    expect(validatePart(board({ columns: 10, rows: 4 }), BED_260)).toEqual([
      {
        field: "bed",
        severity: "warning",
        message: "Excede a mesa (280 × 112 mm).",
      },
    ])
    // 168 × 168 on a 300 × 150 bed: the long side fits, the short one does not.
    expect(validatePart(board({ columns: 6, rows: 6 }), { bedWidth: 300, bedDepth: 150 })[0].message).toBe(
      "Excede a mesa (168 × 168 mm)."
    )
  })

  it("accepts the largest default-bed board, 9 × 9 = 252 mm", () => {
    expect(validatePart(board({ columns: 9, rows: 9, screws: "todos" }), BED_260)).toEqual([])
  })

  it("validates excluded cells: accepts L/U/ring, refuses empty, disconnected, pinch and screwless masks", () => {
    expect(validatePart(board({ columns: 3, rows: 2, offCells: [[2, 1]] }), BED_260)).toEqual([])
    expect(validatePart(board({ columns: 3, rows: 3, screws: "nenhum", offCells: [[1, 1]] }), BED_260)).toEqual([])
    // Out-of-bounds cell.
    expect(validatePart(board({ columns: 3, rows: 3, offCells: [[3, 0]] }), BED_260)).toEqual([
      { field: "offCells", severity: "error", message: "Células desligadas fora da grade 3 × 3: (4, 1)." },
    ])
    // Empty board.
    expect(validatePart(board({ columns: 1, rows: 1, offCells: [[0, 0]] }), BED_260)).toEqual([
      { field: "offCells", severity: "error", message: "Ligue pelo menos uma célula da placa." },
    ])
    // Disconnected islands: turning off the middle column splits 3 × 2 into two pieces.
    expect(
      validatePart(
        board({
          columns: 3,
          rows: 2,
          offCells: [
            [1, 0],
            [1, 1],
          ],
        }),
        BED_260
      )
    ).toEqual([
      { field: "offCells", severity: "error", message: "As células ligadas precisam formar uma peça só, vizinhas pelos lados (célula só encostando no canto não liga)." },
    ])
    // 4-connected yet forms a 2 × 2 diagonal pinch at (1, 1).
    expect(
      validatePart(
        board({
          columns: 3,
          rows: 3,
          offCells: [
            [0, 0],
            [1, 1],
          ],
        }),
        BED_260
      )
    ).toEqual([
      { field: "offCells", severity: "error", message: "Duas células ligadas se tocam só pelo canto; ligue uma célula vizinha ou desligue uma delas." },
    ])
    // 3 × 3 ring has no 2 × 2 block of active cells, so screws cannot be placed.
    expect(validatePart(board({ columns: 3, rows: 3, screws: "cantos", offCells: [[1, 1]] }), BED_260)).toEqual([
      {
        field: "screws",
        severity: "error",
        message: "Parafusos nos cantos pedem pelo menos um bloco de 2 × 2 células ligadas para formar um cruzamento interno.",
      },
    ])
    // Turning off the 10th column reduces active footprint from 280 × 112 to 252 × 112, which fits 260 × 260.
    expect(
      validatePart(
        board({
          columns: 10,
          rows: 4,
          offCells: [
            [9, 0],
            [9, 1],
            [9, 2],
            [9, 3],
          ],
        }),
        BED_260
      )
    ).toEqual([])
  })

  it("refuses screws if every internal crossing disappears at cut seams", () => {
    const part = board({ columns: 3, rows: 2, screws: "todos", cutsX: [1, 2] })
    expect(validatePart(part, BED_260)).toMatchObject([{ field: "screws", severity: "error" }])
    expect(validatePart({ ...part, cutsX: [1] }, BED_260)).toEqual([])
  })

  it("validates split boards: autoSplit clears bed warning, bad manual cuts fail, and pegOffset is checked only when seam pegs are included", () => {
    // 12 × 6 (336 × 168 mm) exceeds 260 × 260 unsplit, but fits once auto-split into two 6 × 6 sub-boards.
    expect(validatePart(board({ columns: 12, rows: 6, autoSplit: true }), BED_260)).toEqual([])
    expect(checkBedFit(board({ columns: 12, rows: 6, autoSplit: true }), BED_260)).toEqual({ fits: true, rotated: false })

    // Manual cut leaving one 10 × 4 piece (280 × 112) still warns on bed fit.
    const manualOversized = validatePart(board({ columns: 12, rows: 4, cutsX: [2] }), BED_260)
    expect(manualOversized).toHaveLength(1)
    expect(manualOversized[0]).toMatchObject({ field: "bed", severity: "warning" })
    expect(manualOversized[0].message).toBe("Sub-placa 2/2 passa da mesa (280 × 112 mm).")

    // Out-of-range manual cuts fail with a cuts error.
    expect(validatePart(board({ columns: 4, rows: 4, cutsX: [4] }), BED_260)[0]).toMatchObject({ field: "cuts", severity: "error" })
    expect(validatePart(board({ columns: 4, rows: 4, cutsY: [0] }), BED_260)[0]).toMatchObject({ field: "cuts", severity: "error" })

    // Invalid pegOffset fails when seam pegs are included, and is ignored when includePegs is false or connectorSlots is off.
    expect(validatePart(board({ columns: 6, rows: 4, cutsX: [3], pegOffset: 0.2 }), BED_260)[0]).toMatchObject({ field: "offset", severity: "error" })
    expect(validatePart(board({ columns: 6, rows: 4, cutsX: [3], includePegs: false, pegOffset: 0.2 }), BED_260)).toEqual([])
    expect(validatePart(board({ columns: 6, rows: 4, cutsX: [3], connectorSlots: false, pegOffset: 0.2 }), BED_260)).toEqual([])
  })
})

describe("checkBedFit", () => {
  it("accepts a board that only fits turned 90°", () => {
    // 224 × 84 on a 100 × 250 bed: 224 > 100 as drawn, 84 ≤ 100 and 224 ≤ 250 turned.
    const p = board({ columns: 8, rows: 3 })
    expect(checkBedFit(p, { bedWidth: 100, bedDepth: 250 })).toEqual({ fits: true, rotated: true })
    expect(validatePart(p, { bedWidth: 100, bedDepth: 250 })).toEqual([])
    expect(checkBedFit(p, { bedWidth: 250, bedDepth: 100 })).toEqual({ fits: true, rotated: false })
    // Exactly the bed size fits.
    expect(checkBedFit(board({ columns: 5, rows: 5 }), { bedWidth: 140, bedDepth: 140 })).toEqual({ fits: true, rotated: false })
  })
})

describe("snap, peg and kit settings", () => {
  const snap = (clearance: number): OpenGridPart => ({ kind: "snap", variant: "full", clearance })
  const pegs = (count: number, offset = 0): OpenGridPart => ({ kind: "peg", count, offset })
  const kit = (pegOffset: number): OpenGridPart => ({ kind: "kit", variant: "full", pegOffset })

  it("accepts the defaults and both ends of every range", () => {
    for (const p of [snap(0), snap(0.1), snap(0.3), pegs(1, -0.15), pegs(24, 0.05), kit(0), kit(-0.15)]) expect(validatePart(p, BED_260)).toEqual([])
  })

  it("refuses values out of range with pt-BR messages", () => {
    for (const c of [-0.01, 0.31, Number.NaN]) {
      expect(validatePart(snap(c), BED_260)).toEqual([{ field: "clearance", severity: "error", message: "Folga do snap: use de 0 mm a 0,3 mm por lado." }])
    }
    for (const n of [0, 25, 2.5, Number.NaN]) {
      expect(validatePart(pegs(n), BED_260)).toEqual([{ field: "count", severity: "error", message: "Quantidade: use um número inteiro de 1 a 24." }])
    }
    // Off the 0.001 grid: a sub-micron offset made a self-crossing peg outline, in preview (+) or export (−).
    for (const o of [-0.16, 0.06, 0.0000001, -0.0000001, -0.0125]) {
      expect(validatePart(pegs(8, o), BED_260)).toEqual([{ field: "offset", severity: "error", message: "Ajuste do pino: use de −0,15 mm a +0,05 mm, em passos de 0,001 mm." }])
    }
    for (const o of [-0.15, -0.012, 0.001, 0.05]) expect(validatePart(pegs(8, o), BED_260)).toEqual([])
    expect(validatePart(kit(0.1), BED_260).map((i) => i.field)).toEqual(["offset"])
    expect(validatePart({ kind: "kit", variant: "full", pegOffset: 0, boards: false, snaps: false, peg: false }, BED_260)).toEqual([
      { field: "kitItems", severity: "error", message: "Ligue pelo menos um item para montar o kit de teste." },
    ])
    // An invalid pegOffset is ignored when the peg is excluded from the kit.
    expect(validatePart({ kind: "kit", variant: "full", pegOffset: 0.1, boards: false, snaps: true, peg: false }, BED_260)).toEqual([])
  })

  it("follows the language", () => {
    expect(validatePart(pegs(0), BED_260, "en")[0].message).toBe("Quantity: use a whole number from 1 to 24.")
    expect(validatePart(pegs(8, 0.06), BED_260, "en")[0].message).toBe("Peg adjustment: use −0,15 mm to +0,05 mm, in steps of 0,001 mm.")
    expect(validatePart(board({ columns: 1, rows: 3, screws: "todos" }), BED_260, "en")[0].message).toBe(
      "Screws at every crossing need at least 2 × 2 cells: a 1 × 3 board has no inner grid crossing."
    )
    expect(validatePart(board({ columns: 12, rows: 4, cutsX: [2] }), BED_260, "en")[0].message).toBe("Sub-board 2/2 is larger than the bed (280 × 112 mm).")
  })

  it("warns on a peg batch or a kit larger than the bed", () => {
    // 24 pegs: 6 · 5 + 5 · 5 = 55 wide, 4 · 9.922715 + 3 · 5 = 54.69 deep.
    expect(validatePart(pegs(24), { bedWidth: 50, bedDepth: 50 })).toEqual([
      {
        field: "bed",
        severity: "warning",
        message: "Excede a mesa (55 × 54,69 mm).",
      },
    ])
    expect(validatePart(pegs(1), { bedWidth: 8, bedDepth: 8 })[0].message).toBe("Excede a mesa (5 × 9,92 mm).")
    // 56 + 5 + 56.2 + 5 + 5 = 127.2 × 61: turned on 70 × 140, warning on 120 × 60.
    expect(checkBedFit(kit(0), { bedWidth: 70, bedDepth: 140 })).toEqual({ fits: true, rotated: true })
    expect(validatePart(kit(0), { bedWidth: 120, bedDepth: 60 })).toEqual([
      {
        field: "bed",
        severity: "warning",
        message: "Excede a mesa (127,2 × 61 mm).",
      },
    ])
  })
})
