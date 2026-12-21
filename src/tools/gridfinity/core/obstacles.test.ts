import { describe, expect, it } from "vitest"

import { DEFAULT_BASEPLATE_BUILD } from "./baseplate"
import { jointContext, planJoints } from "./joints"
import { cellsNear } from "./obstacles"

// The validation looks cells up instead of scanning: it must find exactly the cells the scan finds.
describe("cell lookup", () => {
  it.each([
    ["10 × 8 Frame", { cellsX: 10, cellsY: 8 }],
    ["5 × 3 Weighted, padded off-centre", { cellsX: 5, cellsY: 3, style: "weighted" as const, fitWidth: 251.3, fitDepth: 140, alignX: "start" as const, alignY: "end" as const }],
    ["1 × 1", { cellsX: 1, cellsY: 1 }],
  ])("%s: the same cells as a scan", (_, patch) => {
    const m = jointContext({ ...DEFAULT_BASEPLATE_BUILD, ...patch }).model
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
    for (let i = 0; i < 2000; i++) {
      const onLine = i % 5 === 0
      const x = onLine ? m.cells[0][0] + 21 * Math.round(rand() * 12) : rand() * 260
      const y = rand() * 220
      const rx = Math.abs(rand()) * 84
      const ry = i % 3 === 0 ? rx : Math.abs(rand()) * 84
      const scan = m.cells.filter(([cx, cy]) => Math.abs(cx - x) <= rx && Math.abs(cy - y) <= ry)
      const sort = (cs: [number, number][]) => [...cs].sort((a, b) => a[0] - b[0] || a[1] - b[1])
      expect(sort(cellsNear(m, x, y, rx, ry))).toEqual(sort(scan))
    }
  })

  it("joint plans are memoized but follow the parameters", () => {
    const p = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 4, cellsY: 2, splitMode: "manual" as const, cutsX: [2], joinMethod: "clip" as const }
    expect(planJoints(p)).toBe(planJoints({ ...p }))
    expect(planJoints({ ...p, joinMax: 1 }).joints.length).toBeLessThan(planJoints(p).joints.length)
  })
})
