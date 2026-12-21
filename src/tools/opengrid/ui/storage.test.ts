import { describe, expect, it } from "vitest"

import { catalogPartIds } from "@/components/catalog"
import { DEFAULT_STATE, PART_KINDS, type OpenGridState } from "../core/params"
import { decodeOpenGridState, encodeOpenGridState } from "./storage"

const saved: OpenGridState = {
  part: "kit",
  board: { kind: "board", variant: "lite", columns: 6, rows: 3, cornerChamfers: false, connectorSlots: true, screws: "todos" },
  snap: { clearance: 0.15 },
  peg: { count: 12, offset: -0.05 },
  kit: { boards: false, snaps: true, peg: false },
}

describe("openGrid storage", () => {
  it("round-trips the state", () => {
    expect(decodeOpenGridState(encodeOpenGridState(saved))).toEqual(saved)
  })

  it("falls back to the defaults on unreadable data", () => {
    const bad = [
      null,
      "",
      "{",
      "[]",
      JSON.stringify({ v: 1, part: "board", board: saved.board }),
      JSON.stringify({ v: 0, part: "lock", board: saved.board }),
      JSON.stringify({ v: 0, part: "snap" }),
      JSON.stringify({ v: 0, part: "board", board: { ...saved.board, variant: "heavy" } }),
      JSON.stringify({ v: 0, part: "board", board: { ...saved.board, screws: "alguns" } }),
      JSON.stringify({ v: 0, part: "board", board: { ...saved.board, columns: "6" } }),
      JSON.stringify({ v: 0, part: "board", board: { ...saved.board, connectorSlots: 1 } }),
    ]
    for (const raw of bad) expect(decodeOpenGridState(raw)).toEqual(DEFAULT_STATE)
  })

  it("keeps an out-of-range count for validation to refuse rather than clamping it", () => {
    const raw = JSON.stringify({ v: 0, part: "board", board: { ...saved.board, columns: 40 }, snap: { clearance: 0.9 }, peg: { count: 99, offset: 1 } })
    const state = decodeOpenGridState(raw)
    expect([state.board.columns, state.snap.clearance, state.peg.count, state.peg.offset]).toEqual([40, 0.9, 99, 1])
  })

  it("falls back per section when only the snap or peg settings are unreadable", () => {
    const raw = JSON.stringify({ v: 0, part: "peg", board: saved.board, snap: { clearance: "0.1" }, peg: { count: 4 } })
    expect(decodeOpenGridState(raw)).toEqual({ part: "peg", board: saved.board, snap: DEFAULT_STATE.snap, peg: DEFAULT_STATE.peg, kit: DEFAULT_STATE.kit })
  })

  it("round-trips excluded cells, preserves out-of-bounds entries for validation and ignores malformed items", () => {
    const withOff: OpenGridState = {
      ...saved,
      board: {
        ...saved.board,
        offCells: [
          [0, 2],
          [5, 2],
        ],
      },
    }
    expect(decodeOpenGridState(encodeOpenGridState(withOff))).toEqual(withOff)
    const raw = JSON.stringify({ v: 0, part: "board", board: { ...saved.board, offCells: [[5, 2], [5, 2], [99, 0], "bad"] } })
    expect(decodeOpenGridState(raw).board.offCells).toEqual([
      [99, 0],
      [5, 2],
    ])
  })

  it("matches catalog part ids", () => {
    expect(catalogPartIds("opengrid")).toEqual(PART_KINDS)
  })

  it("round-trips board split settings and ignores invalid cut entries", () => {
    const splitState: OpenGridState = {
      ...saved,
      part: "board",
      board: {
        ...saved.board,
        autoSplit: true,
        splitPrefer: "full",
        cutsX: [2, 4],
        cutsY: [1],
        includePegs: false,
      },
    }
    expect(decodeOpenGridState(encodeOpenGridState(splitState))).toEqual(splitState)

    const raw = JSON.stringify({
      v: 0,
      part: "board",
      board: { ...saved.board, cutsX: [4, 2, 2, 1.5, "x"], splitPrefer: "bogus", includePegs: true },
    })
    const decoded = decodeOpenGridState(raw)
    expect(decoded.board.cutsX).toEqual([2, 4])
    expect(decoded.board.splitPrefer).toBeUndefined()
    expect(decoded.board.includePegs).toBeUndefined()
  })
})
