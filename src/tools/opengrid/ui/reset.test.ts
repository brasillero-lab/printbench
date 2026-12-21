import { describe, expect, it } from "vitest"

import { DEFAULT_STATE, type OpenGridState } from "../core/params"
import { isDefaultPart, resetPart } from "./reset"

describe("Restaurar", () => {
  it.each(["snap", "kit"] as const)("includes the shared type when restoring the %s", (part) => {
    const lite = { ...DEFAULT_STATE, part, board: { ...DEFAULT_STATE.board, variant: "lite", screws: "cantos", columns: 8 } } as const
    expect(isDefaultPart(lite)).toBe(false)
    expect(resetPart(lite).board).toMatchObject({ variant: "full", screws: "nenhum", columns: 8 })
    expect(resetPart({ ...lite, board: { ...lite.board, screws: "todos" } }).board.screws).toBe("todos")
    expect(isDefaultPart({ ...lite, part: "peg" })).toBe(true)
  })

  it("on the kit resets the kit selection and peg offset, leaving snap clearance and peg count alone", () => {
    const counted: OpenGridState = {
      ...DEFAULT_STATE,
      part: "kit",
      snap: { clearance: 0.04 },
      peg: { count: 24, offset: 0 },
    }
    expect(isDefaultPart(counted)).toBe(true)
    const tuned: OpenGridState = {
      ...counted,
      kit: { boards: false, snaps: true, peg: false },
      peg: { count: 24, offset: -0.012 },
    }
    expect(isDefaultPart(tuned)).toBe(false)
    const reset = resetPart(tuned)
    expect(reset.kit).toEqual({ boards: true, snaps: true, peg: true })
    expect(reset.peg).toEqual({ count: 24, offset: 0 })
    expect(reset.snap).toEqual({ clearance: 0.04 })
  })

  it("on the peg batch resets the count too", () => {
    expect(
      resetPart({
        ...DEFAULT_STATE,
        part: "peg",
        peg: { count: 24, offset: -0.012 },
      }).peg
    ).toEqual({ count: 8, offset: 0 })
  })

  it("detects and clears excluded cells on the board", () => {
    const edited: OpenGridState = {
      ...DEFAULT_STATE,
      part: "board",
      board: { ...DEFAULT_STATE.board, offCells: [[3, 3]] },
    }
    expect(isDefaultPart(edited)).toBe(false)
    expect(resetPart(edited).board.offCells).toBeUndefined()
  })

  it("detects and clears autoSplit, manual cuts, and includePegs on the board", () => {
    const auto: OpenGridState = {
      ...DEFAULT_STATE,
      part: "board",
      board: { ...DEFAULT_STATE.board, autoSplit: true, splitPrefer: "full" },
    }
    expect(isDefaultPart(auto)).toBe(false)
    expect(resetPart(auto).board.autoSplit).toBeUndefined()

    const manual: OpenGridState = {
      ...DEFAULT_STATE,
      part: "board",
      board: { ...DEFAULT_STATE.board, cutsX: [2], includePegs: false },
    }
    expect(isDefaultPart(manual)).toBe(false)
    const after = resetPart(manual).board
    expect(after.cutsX).toBeUndefined()
    expect(after.includePegs).toBeUndefined()
  })
})
