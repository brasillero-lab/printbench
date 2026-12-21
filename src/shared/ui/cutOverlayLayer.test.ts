import { describe, expect, it } from "vitest"

import { buildGridSplitPlan } from "@/shared/grid/split"
import { candidatesOf, CUT_COLORS, cutSegments, pickCutInLocal, pieceOutline, snapCutIndex } from "./CutOverlayLayer"

describe("CutOverlayLayer local picking and snapping", () => {
  const cols = 6
  const rows = 4
  const pitch = 28
  const halfW = (cols * pitch) / 2
  const halfD = (rows * pitch) / 2
  const candidates = candidatesOf(cols, rows, pitch)

  it("picks both vertical (X) and horizontal (Y) grid cut lines in local Z-up coordinates", () => {
    // k = 2 along X sits at 2*28 - 84 = -28; avoid y near 0 (k=2 along Y) by probing y = 14.
    expect(pickCutInLocal(candidates, -27.5, 14, halfW, halfD, 5)).toMatchObject({ axis: "x", k: 2, at: -28 })
    // k = 1 along Y sits at 1*28 - 56 = -28; probe x = 14 (mid-cell) so X candidates are 14 mm away.
    expect(pickCutInLocal(candidates, 14, -27.2, halfW, halfD, 5)).toMatchObject({ axis: "y", k: 1, at: -28 })
    // k = 3 along Y sits at 3*28 - 56 = +28.
    expect(pickCutInLocal(candidates, -14, 28.4, halfW, halfD, 5)).toMatchObject({ axis: "y", k: 3, at: 28 })
    // Outside the board bounds returns null even if aligned with an axis line.
    expect(pickCutInLocal(candidates, 0, halfD + 12, halfW, halfD, 5)).toBeNull()
  })

  it("clips drawing and picking to the two arms of a U, leaving the gap clear", () => {
    const mask = [true, true, true, true, true, false, false, true, true, false, false, true]
    const cuts = candidatesOf(4, 3, 28, mask)
    const y = cuts.find((c) => c.axis === "y" && c.k === 2)!
    expect(cutSegments(y, 7)).toEqual([[-56, 14, 7], [-28, 14, 7], [28, 14, 7], [56, 14, 7]])
    expect(pickCutInLocal(cuts, -42, 14, 56, 42, 3)).toBe(y)
    expect(pickCutInLocal(cuts, 42, 14, 56, 42, 3)).toBe(y)
    expect(pickCutInLocal(cuts, 0, 14, 56, 42, 3)).toBeNull()
    expect(cutSegments(cuts.find((c) => c.axis === "x" && c.k === 1)!, 7)).toEqual([[-28, -42, 7], [-28, -14, 7]])
    expect(candidatesOf(2, 1, 28, [false, true])).toEqual([])
  })

  it("follows the concave warning perimeter without outlining the missing corner", () => {
    const plan = buildGridSplitPlan({ cellsX: 2, cellsY: 2, pitch, cutsX: [], cutsY: [], bedWidth: 30, bedDepth: 30, mask: [true, true, true, false] })
    const outline = pieceOutline(plan.pieces[0], pitch, 7)
    expect(outline).toHaveLength(16)
    expect(outline).toContainEqual([0, 0, 7])
    expect(outline).not.toContainEqual([28, 28, 7])
  })

  it("keeps a contrasting stroke or halo against the board, amber and both canvases", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a: string, b: string) => {
      const x = luminance(a) + 0.05
      const y = luminance(b) + 0.05
      return Math.max(x / y, y / x)
    }
    for (const { stroke, halo } of Object.values(CUT_COLORS)) {
      expect(contrast(stroke, halo)).toBeGreaterThan(7)
      for (const bg of ["#8fb3d9", "#f59e0b", "#e9efef", "#172127"]) {
        expect(Math.max(contrast(stroke, bg), contrast(halo, bg))).toBeGreaterThan(3)
      }
    }
  })

  it("snaps drags along both X and Y axes and clamps to interior lines [1, n-1]", () => {
    expect(snapCutIndex("x", -56, 10, halfW, halfD, pitch, cols, rows)).toBe(1)
    expect(snapCutIndex("x", 0, 10, halfW, halfD, pitch, cols, rows)).toBe(3)
    expect(snapCutIndex("x", 200, 10, halfW, halfD, pitch, cols, rows)).toBe(5)
    expect(snapCutIndex("y", 10, -28, halfW, halfD, pitch, cols, rows)).toBe(1)
    expect(snapCutIndex("y", 10, 0, halfW, halfD, pitch, cols, rows)).toBe(2)
    expect(snapCutIndex("y", 10, 28, halfW, halfD, pitch, cols, rows)).toBe(3)
    expect(snapCutIndex("y", 10, -200, halfW, halfD, pitch, cols, rows)).toBe(1)
  })

  it("handles asymmetric drawer padding and section-plane filtering on cut candidates", () => {
    // 4 × 2 Gridfinity plate (pitch 42) with padX = [10, 30] → totalW = 208 (halfW = 104), gridX0 = -94.
    const padX: [number, number] = [10, 30]
    const padY: [number, number] = [6, 6]
    const padded = candidatesOf(4, 2, 42, undefined, padX, padY)
    // k = 2 along X sits at -94 + 2*42 = -10; runs along Y span [-48, 48].
    const x2 = padded.find((c) => c.axis === "x" && c.k === 2)!
    expect(x2.at).toBe(-10)
    expect(x2.runs).toEqual([[-48, 48]])
    expect(snapCutIndex("x", -10, 0, 104, 48, 42, 4, 2, padX[0])).toBe(2)

    // Section plane keeping x <= 0 drops lines on the cut-away side (k=3 at +32) and keeps k=2 at -10.
    const keepLeft = { axis: "x" as const, position: 0, flip: false, min: -104, max: 104 }
    expect(pickCutInLocal(padded, -10, 0, 104, 48, 5, keepLeft, 7)).toBe(x2)
    expect(pickCutInLocal(padded, 32, 0, 104, 48, 5, keepLeft, 7)).toBeNull()

    // Fully clipped cut run along an orthogonal section plane cannot be picked near its clipped endpoint.
    const mask7x3 = Array<boolean>(7 * 3).fill(true)
    for (let y = 0; y < 3; y++) mask7x3[y * 7 + 0] = false
    mask7x3[2 * 7 + 6] = false
    // 7 × 3 (pitch 42) in 324 × 144 drawer, right/front aligned → padX=[30,0], padY=[0,18], halfW=162, halfD=72.
    const irregular = candidatesOf(7, 3, 42, mask7x3, [30, 0], [0, 18])
    const x6 = irregular.find((c) => c.axis === "x" && c.k === 6)!
    expect(x6.at).toBe(120)
    expect(x6.runs).toEqual([[-72, 12]])
    // Section retaining back side (y >= 13): x6 ends at y = 12, completely outside the retained half-space.
    const keepBack = { axis: "y" as const, position: 13, flip: true, min: -72, max: 72 }
    expect(pickCutInLocal(irregular, 120, 14, 162, 72, 3, keepBack, 5)).toBeNull()
    // Adjacent cut x5 (at 78) spans all 3 rows [-72, 72] and stays pickable on the retained side.
    const x5 = irregular.find((c) => c.axis === "x" && c.k === 5)!
    expect(pickCutInLocal(irregular, 78, 14, 162, 72, 3, keepBack, 5)).toBe(x5)
  })
})
