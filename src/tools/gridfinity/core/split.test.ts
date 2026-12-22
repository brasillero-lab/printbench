import { describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { DEFAULT_BASEPLATE_BUILD, baseplateParamErrors, baseplateSplit, splitInput, type BaseplateBuild } from "./baseplate"
import { autoCuts, fitsBed, partitionAxis, pieceLabel, pieceLabelMessage } from "./split"

const plate = (patch: Partial<BaseplateBuild>): BaseplateBuild => ({ ...DEFAULT_BASEPLATE_BUILD, splitMode: "auto", ...patch })

describe("partitionAxis", () => {
  it("fewest pieces; equal balances, full fills from the start", () => {
    // 6 · 42 = 252 fits 260, 7 · 42 = 294 does not.
    expect(partitionAxis(10, 0, 0, 260, "equal")).toEqual([5, 5])
    expect(partitionAxis(10, 0, 0, 260, "full")).toEqual([6, 4])
    // 13 · 42 = 546.
    expect(partitionAxis(13, 0, 0, 260, "equal")).toEqual([5, 4, 4])
    expect(partitionAxis(13, 0, 0, 260, "full")).toEqual([6, 6, 1])
    expect(partitionAxis(6, 0, 0, 260, "equal")).toEqual([6])
  })

  it("padding stays on the outer pieces and counts towards their size", () => {
    // 6 · 42 + 5 + 5 = 262 > 260.
    expect(partitionAxis(6, 5, 5, 260, "equal")).toEqual([3, 3])
    // 5 · 42 + 5 = 215, then 42 + 5 = 47.
    expect(partitionAxis(6, 5, 5, 260, "full")).toEqual([5, 1])
    // 42 + 230 = 272 > 260.
    expect(partitionAxis(2, 230, 0, 260, "equal")).toBeNull()
  })

  it("keeps the solved order when the outer pieces carry padding", () => {
    // 104 / 126 / 104 fits 130; 146 / 84 / 104 does not.
    expect(partitionAxis(7, 20, 20, 130, "equal")).toEqual([2, 3, 2])
    const p = plate({ cellsX: 7, cellsY: 1, fitWidth: 334, bedWidth: 130, bedDepth: 130, joinMethod: "none" })
    expect(baseplateSplit(p).pieces.map((x) => [x.x1 - x.x0, x.fits])).toEqual([
      [104, true],
      [126, true],
      [104, true],
    ])
  })

  it("property: whenever a split exists, the chosen one fits and uses the fewest pieces", () => {
    const widths = (counts: number[], a: number, b: number) =>
      counts.map((c, i) => c * 42 + (i === 0 ? a : 0) + (i === counts.length - 1 ? b : 0))
    function compositions(n: number): number[][] {
      if (n === 0) return [[]]
      const out: number[][] = []
      for (let c = 1; c <= n; c++) for (const rest of compositions(n - c)) out.push([c, ...rest])
      return out
    }
    let seed = 7
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let t = 0; t < 400; t++) {
      const n = 1 + Math.floor(rand() * 9)
      const a = Math.floor(rand() * 4) * 10
      const b = Math.floor(rand() * 4) * 10
      const bed = 50 + Math.floor(rand() * 250)
      const feasible = compositions(n).filter((c) => widths(c, a, b).every((w) => w <= bed))
      const fewest = feasible.length ? Math.min(...feasible.map((c) => c.length)) : 0
      for (const prefer of ["equal", "full"] as const) {
        const got = partitionAxis(n, a, b, bed, prefer)
        if (!feasible.length) {
          expect(got).toBeNull()
          continue
        }
        expect(got).not.toBeNull()
        expect(got!.reduce((s, c) => s + c, 0)).toBe(n)
        expect(got!.every((c) => c >= 1)).toBe(true)
        expect(widths(got!, a, b).every((w) => w <= bed + 1e-6)).toBe(true)
        expect(got!.length).toBe(fewest)
        if (prefer === "equal") {
          const sq = (c: number[]) => widths(c, a, b).reduce((s, w) => s + w * w, 0)
          const bestSq = Math.min(...feasible.filter((c) => c.length === fewest).map(sq))
          expect(sq(got!)).toBeCloseTo(bestSq, 6)
        }
      }
    }
  })

  it("fitsBed accepts either orientation, with float slack only", () => {
    expect(fitsBed(300, 100, 100, 300)).toBe(true)
    expect(fitsBed(260, 260, 260, 260)).toBe(true)
    expect(fitsBed(259.99999999, 260, 260, 260)).toBe(true)
    expect(fitsBed(260.01, 100, 260, 260)).toBe(false)
  })
})

describe("baseplate split plan", () => {
  it("10 × 8 on the 260 mm bed: 2 × 2 pieces of 5 × 4 cells (210 × 168)", () => {
    const plan = baseplateSplit(plate({ cellsX: 10, cellsY: 8 }))
    expect(plan.cutsX).toEqual([5])
    expect(plan.cutsY).toEqual([4])
    expect(plan.pieces).toHaveLength(4)
    for (const piece of plan.pieces) {
      expect(piece.x1 - piece.x0).toBeCloseTo(210, 9)
      expect(piece.y1 - piece.y0).toBeCloseTo(168, 9)
      expect(piece.fits).toBe(true)
    }
    expect(pieceLabel(plan.pieces[1], 4)).toBe("Base 2/4 (col 2, lin 1)")
    expect(messageText(pieceLabelMessage(plan.pieces[1], 4))).toBe("Base 2/4 (col 2, lin 1)")
    expect(messageText(pieceLabelMessage(plan.pieces[1], 4), "en")).toBe("Baseplate 2/4 (col 2, row 1)")
  })

  it("cuts on the global grid lines, padding on the outer pieces", () => {
    // Grid from −225 to 195, padding 30 at +X.
    const p = plate({ cellsX: 10, cellsY: 1, fitWidth: 450, alignX: "start" })
    const plan = baseplateSplit(p)
    expect(plan.cutsX).toEqual([5])
    const [a, b] = plan.pieces
    expect(a.x0).toBeCloseTo(-225, 9)
    expect(a.x1).toBeCloseTo(-225 + 5 * 42, 9)
    expect(b.x0).toBeCloseTo(-15, 9)
    expect(b.x1).toBeCloseTo(225, 9)
    expect(splitInput(p).gridX0).toBeCloseTo(-225, 9)
  })

  it("picks the bed orientation that gives fewer pieces", () => {
    // 42 × 210 on a 300 × 100 bed: turned.
    const p = plate({ cellsX: 1, cellsY: 5, bedWidth: 300, bedDepth: 100 })
    expect(autoCuts(splitInput(p))).toEqual({ cutsX: [], cutsY: [] })
    expect(baseplateSplit(p).pieces[0].fits).toBe(true)
  })

  it("off and fitting plates: one piece", () => {
    expect(DEFAULT_BASEPLATE_BUILD.splitMode).toBe("off")
    const whole = baseplateSplit(plate({ cellsX: 10, cellsY: 8, splitMode: "off" }))
    expect(whole.pieces).toHaveLength(1)
    expect(whole.pieces[0].fits).toBe(false)
    expect(baseplateSplit(plate({ cellsX: 6, cellsY: 6 })).pieces).toHaveLength(1)
  })

  it("manual cuts: used as given, sorted; a piece too big is flagged, not refused", () => {
    const p = plate({ cellsX: 10, cellsY: 8, splitMode: "manual", cutsX: [7], cutsY: [] })
    expect(baseplateParamErrors(p)).toEqual([])
    const plan = baseplateSplit(p)
    expect(plan.pieces.map((x) => x.fits)).toEqual([false, false]) // 294 × 336 and 126 × 336
    expect(baseplateSplit(plate({ cellsX: 10, splitMode: "manual", cutsX: [8, 2] })).cutsX).toEqual([2, 8])
  })

  it("validation", () => {
    const errs = (patch: Partial<BaseplateBuild>) => baseplateParamErrors(plate(patch)).map((m) => messageText(m))
    expect(errs({ cellsX: 10, splitMode: "manual", cutsX: [10] })[0]).toMatch(/entre as células/)
    expect(errs({ cellsX: 10, splitMode: "manual", cutsX: [0.5] })[0]).toMatch(/entre as células/)
    expect(errs({ cellsX: 10, splitMode: "manual", cutsX: [3, 3] })[0]).toMatch(/repetidos/)
    expect(errs({ bedWidth: 0 })[0]).toMatch(/mesa/)
    expect(errs({ bedWidth: 0, splitMode: "off" })).toEqual([])
    expect(errs({ bedWidth: 40, bedDepth: 40 })[0]).toBe("Nenhuma divisão cabe na mesa de 40 mm × 40 mm: uma célula de 42 mm já passa do tamanho da mesa.")
    expect(messageText(baseplateParamErrors(plate({ bedWidth: 40, bedDepth: 40 }))[0], "en")).toBe("No split fits the 40 mm × 40 mm bed: a single 42 mm cell already exceeds the bed size.")
  })
})
