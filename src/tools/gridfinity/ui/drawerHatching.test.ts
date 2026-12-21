import { describe, expect, it } from "vitest"
import { DEFAULT_BASEPLATE } from "../core/baseplate"
import { drawerHatching } from "./drawerHatching"

describe("drawer margin guides", () => {
  it("leaves the preview clean for an exact fit", () => {
    expect(drawerHatching({ ...DEFAULT_BASEPLATE, cellsX: 3, cellsY: 2, fitWidth: 126, fitDepth: 84 })).toEqual([])
  })
  it("marks both 15 mm side margins and both 1 mm end margins, never the grid", () => {
    const points = drawerHatching({ ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 9, fitWidth: 450, fitDepth: 380 })
    expect(points.some(([x]) => x === -225)).toBe(true)
    expect(points.some(([x]) => x === 225)).toBe(true)
    expect(points.some(([, y]) => y === -190)).toBe(true)
    expect(points.some(([, y]) => y === 190)).toBe(true)
    for (let i = 0; i < points.length; i += 2) {
      const [x, y] = points[i]
      const [u, v] = points[i + 1]
      expect(Math.abs((x + u) / 2) > 210 || Math.abs((y + v) / 2) > 189).toBe(true)
    }
  })
  it("skips the margin of a removed cell and follows the grid alignment", () => {
    const points = drawerHatching({
      ...DEFAULT_BASEPLATE,
      cellsX: 3,
      cellsY: 2,
      fitWidth: 150,
      alignX: "start",
      offCells: [[2, 0]],
    })
    expect(points.length).toBeGreaterThan(0)
    expect(points.every(([x, y]) => x >= 51 && x <= 75 && y >= 0 && y <= 42)).toBe(true)
  })
})
