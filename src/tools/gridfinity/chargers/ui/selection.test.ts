import { expect, it } from "vitest"
import { pickCells } from "./selection"

const cells = ["A1", "B1", "C1", "A2", "B2", "C2"]

it("replaces or toggles individual cells, including the last selection", () => {
  const pair = pickCells(cells, 3, ["A1"], "C2", "toggle")
  expect(pair).toEqual(["C2", "A1"])
  expect(pickCells(cells, 3, pair, "B1", "single")).toEqual(["B1"])
  expect(pickCells(cells, 3, pair, "A1", "toggle")).toEqual(["C2"])
  expect(pickCells(cells, 3, ["A1"], "A1", "toggle")).toEqual([])
})

it("selects rectangles in either direction and keeps the origin when shrinking", () => {
  const start = pickCells(cells, 3, [], "C2", "range")
  const block = pickCells(cells, 3, start, "B1", "range")
  expect(block).toEqual(["C2", "B1", "C1", "B2"])
  expect(pickCells(cells, 3, block, "C1", "range")).toEqual(["C2", "C1"])
  expect(pickCells(cells, 3, ["A1", "C2"], "B2", "extendRange")).toEqual([
    "A1",
    "C2",
    "B1",
    "A2",
    "B2",
  ])
})
