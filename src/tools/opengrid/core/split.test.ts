import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { contoursAt, filled } from "../test/slices"
import { buildBoard } from "./board"
import { splitBedLayout, splitPrintItems } from "./layout"
import { DEFAULT_BOARD, type BoardParams } from "./params"
import { buildPeg } from "./peg"
import { deduplicateSubBoards, planBoardSplit } from "./split"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

const BED_260 = { bedWidth: 260, bedDepth: 260 }
const board = (over: Partial<BoardParams>): BoardParams => ({ ...DEFAULT_BOARD, ...over })

describe("planBoardSplit", () => {
  it("auto-splits a 12 × 6 board into two equal 6 × 6 sub-boards with 5 seam pegs", () => {
    const res = planBoardSplit(board({ columns: 12, rows: 6, autoSplit: true }), BED_260)
    expect(res.isSplit).toBe(true)
    expect(res.autoImpossible).toBe(false)
    expect(res.plan.cutsX).toEqual([6])
    expect(res.plan.cutsY).toEqual([])
    expect(res.subBoards).toHaveLength(2)
    expect(res.subBoards.map((s) => [s.cols, s.rows])).toEqual([
      [6, 6],
      [6, 6],
    ])
    expect(res.subBoards.map((s) => s.assembleAt)).toEqual([
      [-84, 0],
      [84, 0],
    ])
    // 6 active rows across 1 vertical seam = 5 internal crossings.
    expect(res.seamPegCount).toBe(5)
  })

  it("keeps a trimmed 12 × 6 whole and splits from its active origin on a smaller bed", () => {
    const offCells = Array.from({ length: 24 }, (_, i): [number, number] => [i % 4, Math.floor(i / 4)])
    const part = board({ columns: 12, rows: 6, autoSplit: true, offCells })
    expect(planBoardSplit(part, BED_260)).toMatchObject({ isSplit: false, seamPegCount: 0 })
    const split = planBoardSplit(part, { bedWidth: 168, bedDepth: 168 })
    expect(split.plan.cutsX).toEqual([8])
    expect(split.subBoards.map((s) => s.assembleAt)).toEqual([[0, 0], [112, 0]])
    expect(split.seamPegCount).toBe(5)
    scoped((s) => {
      const left = split.subBoards[0]
      const solid = s.own(buildBoard(wasm, left.board, "export", left.chamfers))
      expect(solid.status()).toBe("NoError")
      expect(solid.genus()).toBe(24)
      expect(isClosedManifold(exportMesh(solid, wasm, "operations").mesh)).toBe(true)
      const slice = contoursAt(solid, 3.4)
      expect(filled(slice, -55.5, 83.5)).toBe(false)
      expect(filled(slice, 55.5, 83.5)).toBe(true)
    })
  })

  it("counts beds with the selected pegs and returns no count for an impossible layout", () => {
    const part = board({ columns: 4, rows: 2, cutsX: [2] })
    const small = { bedWidth: 56, bedDepth: 56 }
    const split = planBoardSplit(part, small)
    const items = splitPrintItems(part, split)
    expect(splitBedLayout(items, small).count).toBe(3)
    expect(splitBedLayout(splitPrintItems({ ...part, includePegs: false }, split), small).count).toBe(2)
    expect(splitBedLayout(items, BED_260).count).toBe(1)
    expect(splitBedLayout(items, { bedWidth: 55, bedDepth: 55 }).count).toBeNull()
  })

  it("rejects excessive dimensions before allocating the mask or partition table", () => {
    expect(planBoardSplit(board({ columns: 1e10, autoSplit: true }), BED_260).plan.pieces).toEqual([])
  })

  it("reports zero seam pegs when connectorSlots is disabled", () => {
    const res = planBoardSplit(board({ columns: 12, rows: 6, autoSplit: true, connectorSlots: false }), BED_260)
    expect(res.isSplit).toBe(true)
    expect(res.seamPegCount).toBe(0)
  })

  it("counts only crossings with all 4 adjacent cells active on an L-shaped board", () => {
    // 4 × 4 board with top-right 2 × 2 turned off, cut vertically at x = 2:
    // Left half has rows 0..3; right half has rows 0..1 only → only crossing (2, 1) has all 4 cells active.
    const res = planBoardSplit(
      board({
        columns: 4,
        rows: 4,
        cutsX: [2],
        offCells: [
          [2, 2],
          [3, 2],
          [2, 3],
          [3, 3],
        ],
      }),
      BED_260
    )
    expect(res.isSplit).toBe(true)
    expect(res.subBoards).toHaveLength(2)
    expect(res.seamPegCount).toBe(1)
  })

  it("chamfers only the outer assembled corners and leaves internal seam corners square on the real solid", () => {
    // 4 × 2 Full board cut in half at x = 2 → two 2 × 2 sub-boards (56 × 56 mm each).
    const res = planBoardSplit(board({ columns: 4, rows: 2, cutsX: [2], cornerChamfers: true, connectorSlots: true }), BED_260)
    expect(res.subBoards).toHaveLength(2)
    const [left, right] = res.subBoards
    // Left sub-board: outer corners are (−28, ±28), seam corners are (+28, ±28).
    scoped((s) => {
      const mLeft = s.own(buildBoard(wasm, left.board, "export", left.chamfers))
      expect(mLeft.status()).toBe("NoError")
      expect(isClosedManifold(exportMesh(mLeft, wasm, "operations").mesh)).toBe(true)
      const cs = contoursAt(mLeft, 3.4)
      // 4.2 mm outer chamfer removes (−27.5, +27.5) and (−27.5, −27.5).
      expect(filled(cs, -27.5, 27.5)).toBe(false)
      expect(filled(cs, -27.5, -27.5)).toBe(false)
      // Internal seam corners (+27.5, ±27.5) remain square/filled.
      expect(filled(cs, 27.5, 27.5)).toBe(true)
      expect(filled(cs, 27.5, -27.5)).toBe(true)
    })
    // Right sub-board: outer corners are (+28, ±28), seam corners are (−28, ±28).
    scoped((s) => {
      const mRight = s.own(buildBoard(wasm, right.board, "export", right.chamfers))
      expect(mRight.status()).toBe("NoError")
      expect(isClosedManifold(exportMesh(mRight, wasm, "operations").mesh)).toBe(true)
      const cs = contoursAt(mRight, 3.4)
      expect(filled(cs, 27.5, 27.5)).toBe(false)
      expect(filled(cs, 27.5, -27.5)).toBe(false)
      expect(filled(cs, -27.5, 27.5)).toBe(true)
      expect(filled(cs, -27.5, -27.5)).toBe(true)
    })
  })

  it("seats a real edge peg across the seam of two split sub-boards with zero interference and collides when shifted", () => {
    const res = planBoardSplit(board({ columns: 4, rows: 2, cutsX: [2], cornerChamfers: true, connectorSlots: true }), BED_260)
    expect(res.seamPegCount).toBe(1)
    const [left, right] = res.subBoards
    scoped((s) => {
      const mLeft = s.own(s.own(buildBoard(wasm, left.board, "export", left.chamfers)).translate([left.assembleAt[0], left.assembleAt[1], 0]))
      const mRight = s.own(s.own(buildBoard(wasm, right.board, "export", right.chamfers)).translate([right.assembleAt[0], right.assembleAt[1], 0]))
      // Both sub-boards touch cleanly at x = 0 with zero overlap volume.
      const boardTouch = s.own(mLeft.intersect(mRight))
      expect(boardTouch.volume()).toBeLessThan(1e-4)

      // Peg local Y spans across the seam; rotate 90° around Z so it bridges X = 0 across the vertical seam at (0, 0).
      // Full board slot sits at z ∈ [2.2, 4.6]; a 2.2 mm peg at z = 2.3 sits centred in the slot (0.1 mm clearance top & bottom).
      const pegRaw = s.own(buildPeg(wasm, 0, "export"))
      const pegRot = s.own(pegRaw.rotate([0, 0, 90]))
      const seated = s.own(pegRot.translate([0, 0, 2.3]))

      const hitLeft = s.own(mLeft.intersect(seated))
      const hitRight = s.own(mRight.intersect(seated))
      expect(hitLeft.volume()).toBeLessThan(0.05)
      expect(hitRight.volume()).toBeLessThan(0.05)

      // Shifting the peg 1.5 mm along the seam drives it into the solid wall of both sub-boards.
      const shifted = s.own(seated.translate([0, 1.5, 0]))
      expect(s.own(mLeft.intersect(shifted)).volume()).toBeGreaterThan(2)
      expect(s.own(mRight.intersect(shifted)).volume()).toBeGreaterThan(2)
    })
  })

  it("excludes orthogonal 4-way cut intersections from seamPegCount (both regular and irregular masks)", () => {
    // 4 × 4 cut at X=[2], Y=[2] → four 2 × 2 sub-boards with 4 facing slot pairs (none at central 4-way corner).
    const cross4 = planBoardSplit(board({ columns: 4, rows: 4, cutsX: [2], cutsY: [2] }), BED_260)
    expect(cross4.subBoards).toHaveLength(4)
    expect(cross4.seamPegCount).toBe(4)

    // Real Manifold check: all 4 outer seam crossings accept a seated peg with ~0 interference,
    // while the central 4-way corner (0, 0) has no slot and collides solidly.
    scoped((s) => {
      const solids = cross4.subBoards.map((sub) =>
        s.own(s.own(buildBoard(wasm, sub.board, "export", sub.chamfers)).translate([sub.assembleAt[0], sub.assembleAt[1], 0]))
      )
      const pegRaw = s.own(buildPeg(wasm, 0, "export"))
      const pegX = s.own(pegRaw.rotate([0, 0, 90]))
      const seamSites: { pos: [number, number, number]; acrossX: boolean }[] = [
        { pos: [0, -28, 2.3], acrossX: true },
        { pos: [0, 28, 2.3], acrossX: true },
        { pos: [-28, 0, 2.3], acrossX: false },
        { pos: [28, 0, 2.3], acrossX: false },
      ]
      for (const site of seamSites) {
        const peg = s.own((site.acrossX ? pegX : pegRaw).translate(site.pos))
        const hit = solids.reduce((acc, m) => acc + s.own(m.intersect(peg)).volume(), 0)
        expect(hit).toBeLessThan(0.05)
      }
      // At the central 4-way corner (0, 0), there is no slot: placing a peg collides solidly.
      const centerPeg = s.own(pegX.translate([0, 0, 2.3]))
      const centerHit = solids.reduce((acc, m) => acc + s.own(m.intersect(centerPeg)).volume(), 0)
      expect(centerHit).toBeGreaterThan(20)
    })

    // 6 × 6 cut at X=[2, 4], Y=[3]: 2 X-cuts × 4 crossings (skipping j=3) + 1 Y-cut × 3 crossings (skipping i=2,4) = 11.
    expect(planBoardSplit(board({ columns: 6, rows: 6, cutsX: [2, 4], cutsY: [3] }), BED_260).seamPegCount).toBe(11)

    // Irregular L-shape (4 × 4 with top-right 2 × 2 off) cut at X=[2], Y=[2]: only (2,1) and (1,2) face → 2 pegs.
    const lCross = planBoardSplit(
      board({
        columns: 4,
        rows: 4,
        cutsX: [2],
        cutsY: [2],
        offCells: [
          [2, 2],
          [3, 2],
          [2, 3],
          [3, 3],
        ],
      }),
      BED_260
    )
    expect(lCross.subBoards).toHaveLength(3)
    expect(lCross.seamPegCount).toBe(2)
  })

  it("deduplicates geometrically identical sub-boards while keeping distinct chamfers and offCells separate", () => {
    // 20 × 20 auto-split on 260 mm bed produces [7, 7, 6] × [7, 7, 6] = 9 sub-boards:
    // three 7×7 unchamfered sub-boards collapse to one → 7 distinct sub-boards.
    const split20 = planBoardSplit(board({ columns: 20, rows: 20, autoSplit: true, screws: "todos" }), BED_260)
    expect(split20.subBoards).toHaveLength(9)
    const { unique, map } = deduplicateSubBoards(split20.subBoards)
    expect(unique).toHaveLength(7)
    expect(map).toHaveLength(9)
    for (let i = 0; i < split20.subBoards.length; i++) {
      expect(unique[map[i]].cols).toBe(split20.subBoards[i].cols)
      expect(unique[map[i]].rows).toBe(split20.subBoards[i].rows)
      expect(unique[map[i]].chamfers).toEqual(split20.subBoards[i].chamfers)
    }

    // Without chamfers, 14 × 14 cut into 2 × 2 of 7 × 7 collapses all 4 copies to 1.
    const noChamfer = planBoardSplit(board({ columns: 14, rows: 14, cutsX: [7], cutsY: [7], cornerChamfers: false }), BED_260)
    expect(deduplicateSubBoards(noChamfer.subBoards).unique).toHaveLength(1)
  })
})
