import { describe, expect, it } from "vitest"

import { packBeds, packSingleSheet } from "./pack"
import { buildGridSplitPlan, fitsBedRect, partitionAxis, solveAutoCuts } from "./split"

describe("shared grid split engine", () => {
  it("partitions an axis into minimal pieces under equal and full preferences", () => {
    // 12 × 28 = 336 mm on a 260 mm bed (max 9 cells = 252 mm per piece) → 2 pieces.
    expect(partitionAxis(12, 28, 0, 0, 260, "equal")).toEqual([6, 6])
    expect(partitionAxis(12, 28, 0, 0, 260, "full")).toEqual([9, 3])
    // 20 × 28 = 560 mm on 260 mm → 3 pieces (max 9 per piece): equal 7+7+6, full 9+9+2.
    expect(partitionAxis(20, 28, 0, 0, 260, "equal")).toEqual([7, 7, 6])
    expect(partitionAxis(20, 28, 0, 0, 260, "full")).toEqual([9, 9, 2])
    expect(partitionAxis(4, 28, 0, 0, 20, "equal")).toBeNull()
  })

  it("picks the bed orientation with fewer total pieces", () => {
    // 10 × 6 (280 × 168 mm) on a 180 × 300 bed fits in 1 piece when rotated 90°.
    expect(solveAutoCuts({ cellsX: 10, cellsY: 6, pitch: 28, bedWidth: 180, bedDepth: 300, prefer: "equal" })).toEqual({ cutsX: [], cutsY: [] })
    expect(fitsBedRect(280, 168, 180, 300)).toBe(true)
    expect(fitsBedRect(280, 200, 180, 300)).toBe(false)
  })

  it("partitions only the active extent and returns cuts in global coordinates", () => {
    const mask = Array.from({ length: 12 * 10 }, (_, i) => i % 12 >= 3 && i % 12 < 11 && i >= 24 && i < 96)
    const input = { cellsX: 12, cellsY: 10, pitch: 28, mask, bedWidth: 260, bedDepth: 260, prefer: "equal" } as const
    expect(solveAutoCuts(input)).toEqual({ cutsX: [], cutsY: [] })
    expect(solveAutoCuts({ ...input, bedWidth: 140, bedDepth: 140 })).toEqual({ cutsX: [7], cutsY: [5] })
    expect(solveAutoCuts({ ...input, bedWidth: 140, bedDepth: 140, prefer: "full" })).toEqual({ cutsX: [8], cutsY: [7] })
    expect(solveAutoCuts({ ...input, mask: mask.map(() => false) })).toEqual({ cutsX: [], cutsY: [] })
    expect(buildGridSplitPlan({ ...input, cutsX: [1, 3, 5, 11], cutsY: [2, 8] })).toMatchObject({ cutsX: [5], cutsY: [] })
  })

  it("chooses two connected halves of a U over separating both arms on a rectangular bed", () => {
    const mask = Array.from({ length: 16 }, (_, i) => i < 4 || i % 4 === 0 || i % 4 === 3)
    const input = { cellsX: 4, cellsY: 4, pitch: 28, bedWidth: 112, bedDepth: 56, mask, prefer: "equal" } as const
    expect(solveAutoCuts(input)).toEqual({ cutsX: [2], cutsY: [] })
    expect(buildGridSplitPlan({ ...input, cutsX: [2], cutsY: [] }).pieces).toHaveLength(2)
    expect(buildGridSplitPlan({ ...input, cutsX: [], cutsY: [2] }).pieces).toHaveLength(3)
  })

  it("splits irregular masks into connected sub-pieces with exact active bounds", () => {
    // 4 × 3 U-shape (middle-top cells (1,2) and (2,2) off) cut at y = 2 → bottom 4×2 + two 1×1 arms.
    const mask = [
      true, true, true, true,
      true, true, true, true,
      true, false, false, true,
    ]
    const plan = buildGridSplitPlan({ cellsX: 4, cellsY: 3, pitch: 28, cutsX: [], cutsY: [2], bedWidth: 260, bedDepth: 260, mask })
    expect(plan.pieces).toHaveLength(3)
    expect(plan.pieces.map((p) => [p.width, p.depth, p.cells.length])).toEqual([
      [112, 56, 8],
      [28, 28, 1],
      [28, 28, 1],
    ])
  })
})

describe("shared bed packing", () => {
  it("packs multiple sub-boards and pegs onto beds without overlap and respects bed limits", () => {
    const items = [
      { width: 168, depth: 168 },
      { width: 168, depth: 168 },
      { width: 5, depth: 10 },
      { width: 5, depth: 10 },
    ]
    const packed = packBeds(items, 260, 260, 5)
    expect(packed.every((p) => p.fits)).toBe(true)
    expect(new Set(packed.map((p) => p.bed)).size).toBe(2)
    // Two 168×168 boards cannot fit on one 260×260 bed, so they land on separate beds while pegs share bed 0.
    expect(packed[0].bed).not.toBe(packed[1].bed)
    expect(packed[2].bed).toBe(0)
    expect(packed[3].bed).toBe(0)
  })

  it("packs arbitrary items onto a single centred sheet without overlap", () => {
    const items = [
      { width: 140, depth: 112 },
      { width: 140, depth: 112 },
      { width: 5, depth: 10 },
      { width: 5, depth: 10 },
    ]
    const { placements, size } = packSingleSheet(items, 5)
    expect(placements).toHaveLength(4)
    expect(size[0]).toBeGreaterThanOrEqual(140)
    expect(size[1]).toBeGreaterThanOrEqual(112)
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const dx = Math.abs(placements[i].x - placements[j].x)
        const dy = Math.abs(placements[i].y - placements[j].y)
        const sepX = (items[i].width + items[j].width) / 2 + 5 - 1e-6
        const sepY = (items[i].depth + items[j].depth) / 2 + 5 - 1e-6
        expect(dx >= sepX || dy >= sepY).toBe(true)
      }
    }
  })
})
