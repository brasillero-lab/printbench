import { describe, expect, it } from "vitest"

import {
  cellAt,
  cellCrossPoints,
  cellFramePoints,
  cellsAlong,
  detachedCellIndices,
  islandMarkers,
  paintSigns,
  paintTint,
  pinchMarkerPoints,
  uniformCellGrid,
  withoutLoose,
} from "./cellPaintGrid"

describe("cellPaintGrid", () => {
  it("builds a uniform grid and resolves cells and diagonal drags exactly", () => {
    const g = uniformCellGrid(3, 2, 28, 6.8)
    expect(g.xs).toEqual([-42, -14, 14, 42])
    expect(g.ys).toEqual([-28, 0, 28])
    expect(cellAt(g, -28, -14)).toBe(0)
    expect(cellAt(g, 28, 14)).toBe(5)
    expect(cellAt(g, 50, 0)).toBeNull()
    expect(cellsAlong(g, [-28, -14], [28, -14])).toEqual([0, 1, 2])
  })

  it("identifies detached components outside the largest 4-connected island", () => {
    // 4 × 1 with cell 1 off: left island [0] (size 1) vs right island [2, 3] (size 2).
    expect(detachedCellIndices([true, false, true, true], 4, 1)).toEqual([0])
    expect(detachedCellIndices([true, true, true, true], 4, 1)).toEqual([])
    expect(detachedCellIndices([false, false, false, false], 4, 1)).toEqual([])
  })

  it("puts one alert on a cell of each detached component, including a hollow island", () => {
    const g = uniformCellGrid(5, 3, 28, 7)
    const markers = islandMarkers(g, [0, 1, 2, 5, 7, 10, 11, 12, 14])
    expect(markers).toEqual([[-28, -28, 7], [56, 28, 7]])
    expect(islandMarkers(g, [])).toEqual([])
  })

  it("draws a minus for removal and a plus for addition, leaving untouched cells clear", () => {
    const grid = uniformCellGrid(3, 1, 50, 7)
    const tint = paintTint([false, true, true], [true, true, false])
    const points = paintSigns(grid, tint, 7)
    expect(points.map((p) => p.map(Math.round))).toEqual([
      [-57, 0, 7], [-43, 0, 7], [43, 0, 7], [57, 0, 7], [50, -7, 7], [50, 7, 7],
    ])
  })

  it("emits valid line segment pairs for frames, crosses and pinch markers", () => {
    const g = uniformCellGrid(3, 3, 28, 6.8)
    expect(cellFramePoints(g, [0, 4], 7, 1)).toHaveLength(16)
    expect(cellCrossPoints(g, [0], 7)).toHaveLength(4)
    expect(pinchMarkerPoints(g, [[1, 1]], 7, 5)).toHaveLength(12)
  })

  it("draws no +/− on a loose cell, so its alert badge stands alone", () => {
    const g = uniformCellGrid(4, 1, 28, 6.8)
    // Cell 0 was just turned back on but stays loose; cell 1 was just turned off.
    const tint = { add: [0], remove: [1], off: [], on: [2, 3] }
    const shown = withoutLoose(tint, [0])
    expect(shown).toEqual({ add: [], remove: [1], off: [], on: [2, 3] })
    // One minus = 2 points; a plus would add 4 more.
    expect(paintSigns(g, shown, 7)).toHaveLength(2)
    expect(withoutLoose(tint, [])).toBe(tint)
  })
})
