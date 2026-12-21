import { describe, expect, it } from "vitest"

import { buildPocketHitIndex, hitTestIndex } from "./PocketOverlay"
import { DEFAULT_BIN, binPockets, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { compartments, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_FILL, DEFAULT_POCKET_ITEM, partGap, placedFootprint, shapeOf, type PlacedPocket } from "@/tools/gridfinity/core/pockets"

const shape = shapeOf(DEFAULT_POCKET_ITEM)
const fill = (x: number, index: number): PlacedPocket => ({ shape, x, y: 0, rotation: 0, source: { kind: "fill", compartmentId: "c1", compartment: 1, index } })
const item = (x: number, index: number, s = shape): PlacedPocket => ({ shape: s, x, y: 0, rotation: 0, source: { kind: "item", id: `p${index}`, index } })

function reference(pockets: readonly PlacedPocket[], x: number, y: number): number | null {
  const order = [...pockets.keys()].sort((a, b) => Number(pockets[b].source.kind === "item") - Number(pockets[a].source.kind === "item"))
  for (const i of order) if (placedFootprint(pockets[i]).some((part) => partGap(part, { core: [[x, y]], r: 0 }) === 0)) return i
  return null
}

describe("PocketOverlay hit index", () => {
  it("free pockets first, placement order within each group, and closed outlines", () => {
    const pockets = [fill(0, 0), item(0, 1), fill(3, 2), item(3, 3)]
    const index = buildPocketHitIndex(pockets)
    expect(hitTestIndex(index, 0, 0)).toBe(1)
    expect(hitTestIndex(index, 2, 0)).toBe(1) // both free pockets cover it: the first one wins
    expect(hitTestIndex(index, 7, 0)).toBe(3)
    const fills = buildPocketHitIndex(pockets.filter((pocket) => pocket.source.kind === "fill"))
    expect(hitTestIndex(fills, 2, 0)).toBe(0)
    expect(hitTestIndex(index, 100, 100)).toBeNull()
    for (const loops of index.outlines) for (const loop of loops) expect(loop.at(-1)).toEqual(loop[0])
  })

  it("a point inside the box but outside the round footprint is a miss (the exact test follows the box reject)", () => {
    const circle = shapeOf({ ...DEFAULT_POCKET_ITEM, shape: "circle", width: 10, chamfer: 0, finger: "none" })
    const index = buildPocketHitIndex([item(0, 0, circle)])
    const b = index.boxes[0]!
    expect(hitTestIndex(index, b.x1 - 0.05, b.y1 - 0.05)).toBeNull()
    expect(hitTestIndex(index, 0, 0)).toBe(0)
  })

  it("an invalid draft (a polygon with 2³² sides) is neither drawn nor hit, and does not throw", () => {
    const huge = { ...shape, shape: "polygon" as const, sides: 4294967296 }
    const pockets = [item(0, 0, huge), fill(30, 1)]
    const index = buildPocketHitIndex(pockets)
    expect(index.footprints[0]).toBeNull()
    expect(index.outlines[0]).toEqual([])
    expect(hitTestIndex(index, 0, 0)).toBeNull()
    expect(hitTestIndex(index, 30, 0)).toBe(1)
  })

  it("agrees with the exact test on the 1,935-pocket fill", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 16, cellsY: 16, heightUnits: 4, floorTop: 18, tabStyle: "none", scoopStyle: "none" }
    const layout = withIds(base.layout)
    const [comp] = compartments(layout, cavityContext(base))
    const grid = { ...DEFAULT_POCKET_FILL, shape: "polygon" as const, sides: 12, width: 12, clearance: 0, chamfer: 0, depth: 5, countX: 43, countY: 45, spacing: 1, alignX: "start" as const, alignY: "center" as const }
    const pockets = [...binPockets({ ...base, layout, pocketFills: { [comp.id]: grid } })]
    pockets.push(item(pockets[40].x + 3, 99))
    expect(pockets.length).toBe(1936)
    const index = buildPocketHitIndex(pockets)
    for (let k = 0; k < 400; k++) {
      const x = -340 + ((k * 37) % 680)
      const y = -340 + ((k * 53) % 680)
      expect(hitTestIndex(index, x, y), `${x},${y}`).toBe(reference(pockets, x, y))
    }
    expect(hitTestIndex(index, pockets[40].x + 3, 0)).toBe(1935)
  })
})
