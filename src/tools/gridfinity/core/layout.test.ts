import { describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import {
  LEAF,
  MIN_COMPARTMENT,
  compartments,
  getNode,
  halfCellLines,
  layoutErrors,
  boundingWalls,
  minSize,
  moveWall,
  normalize,
  nodeRect,
  removeWall,
  removeWallLoss,
  setCompartmentSize,
  setWallPosition,
  snapWall,
  splitEqual,
  splitLeaf,
  wallCount,
  walls,
  withIds,
  type Layout,
  type LayoutContext,
  type Rect,
} from "./layout"

const ctx: LayoutContext = { rect: { x0: -40, y0: -20, x1: 40, y1: 20 }, thickness: 1 }
const sizes = (l: Layout, c = ctx) =>
  compartments(l, c).map(({ rect }) => [+(rect.x1 - rect.x0).toFixed(9), +(rect.y1 - rect.y0).toFixed(9)])
const close = (r: Rect, e: Rect) => {
  expect(r.x0).toBeCloseTo(e.x0, 9)
  expect(r.y0).toBeCloseTo(e.y0, 9)
  expect(r.x1).toBeCloseTo(e.x1, 9)
  expect(r.y1).toBeCloseTo(e.y1, 9)
}

describe("layout geometry", () => {
  it("a leaf is the whole cavity", () => {
    expect(compartments(LEAF, ctx)).toEqual([{ id: "", path: [], rect: ctx.rect }])
    expect(walls(LEAF, ctx)).toEqual([])
  })

  it("splits in the middle by default, subtracting the wall thickness", () => {
    const l = splitLeaf(LEAF, [], "x", undefined, ctx)
    const [a, b] = compartments(l, ctx)
    close(a.rect, { x0: -40, y0: -20, x1: -0.5, y1: 20 })
    close(b.rect, { x0: 0.5, y0: -20, x1: 40, y1: 20 })
    const [w] = walls(l, ctx)
    expect(w).toMatchObject({ path: [], index: 0, axis: "x", from: -20, to: 20, lo: -40, hi: 40, id: "c4" })
    expect(w.pos).toBeCloseTo(0, 9)
  })

  it("splits at a given position and clamps to the minimum compartment", () => {
    expect(sizes(splitLeaf(LEAF, [], "x", 10, ctx))).toEqual([[49.5, 40], [29.5, 40]])
    const clamped = splitLeaf(LEAF, [], "x", -39, ctx)
    expect(sizes(clamped)[0][0]).toBeCloseTo(MIN_COMPARTMENT, 9)
    const tiny: LayoutContext = { rect: { x0: 0, y0: 0, x1: 10, y1: 10 }, thickness: 1 }
    expect(splitLeaf(LEAF, [], "x", 5, tiny)).toBe(LEAF)
  })

  it("splitting along the parent's axis adds a sibling (flat tree)", () => {
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    l = splitLeaf(l, [0], "x", -20, ctx)
    expect(l.kind === "split" && l.children.length).toBe(3)
    expect(sizes(l)).toEqual([[19.5, 40], [19, 40], [39.5, 40]])
    expect(wallCount(l)).toBe(2)
  })

  it("splitting across nests a perpendicular split; its walls span the child only", () => {
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    l = splitLeaf(l, [1], "y", 0, ctx)
    expect(getNode(l, [1])).toMatchObject({ kind: "split", axis: "y" })
    const ws = walls(l, ctx)
    expect(ws).toHaveLength(2)
    const t = ws.find((w) => w.axis === "y")!
    expect(t.from).toBeCloseTo(0.5, 9)
    expect(t.to).toBeCloseTo(40, 9)
    expect(t.pos).toBeCloseTo(0, 9)
    expect(sizes(l)).toEqual([[39.5, 40], [39.5, 19.5], [39.5, 19.5]])
  })

  it("splitEqual divides a compartment into n equal parts", () => {
    const l = splitEqual(LEAF, [], "x", 3, ctx)
    expect(sizes(l)).toEqual([[26, 40], [26, 40], [26, 40]])
    const nested = splitEqual(splitLeaf(LEAF, [], "x", 0, ctx), [1], "x", 2, ctx)
    expect(sizes(nested).map((s) => s[0])).toEqual([39.5, 19.25, 19.25])
    expect(splitEqual(LEAF, [], "y", 10, ctx)).toBe(LEAF) // 3.1 mm parts < minimum
  })

  it("scales with the cavity (weights are relative)", () => {
    const l = splitLeaf(LEAF, [], "x", 10, ctx)
    const big: LayoutContext = { rect: { x0: -80, y0: -20, x1: 80, y1: 20 }, thickness: 1 }
    const [a, b] = sizes(l, big)
    expect(a[0] / b[0]).toBeCloseTo(49.5 / 29.5, 9)
    expect(a[0] + b[0] + 1).toBeCloseTo(160, 9)
  })
})

describe("layout editing", () => {
  const tee = () => splitLeaf(splitLeaf(LEAF, [], "x", 0, ctx), [1], "y", 0, ctx)

  it("moveWall shifts a wall; walls inside the neighbours follow", () => {
    const l = moveWall(tee(), [], 0, 10, ctx)
    const ws = walls(l, ctx)
    expect(ws[0].pos).toBeCloseTo(10, 9)
    const t = ws.find((w) => w.axis === "y")!
    expect(t.from).toBeCloseTo(10.5, 9)
    expect(sizes(l)[0][0]).toBeCloseTo(49.5, 9)
  })

  it("moveWall clamps to the minimum size of each side", () => {
    const l = moveWall(tee(), [], 0, 1000, ctx)
    expect(sizes(l)[1][0]).toBeCloseTo(MIN_COMPARTMENT, 9)
    // Right side: a y-split of two 5 mm minimums.
    expect(minSize(getNode(l, [1])!, "x", 1)).toBe(MIN_COMPARTMENT)
    expect(minSize(getNode(l, [1])!, "y", 1)).toBe(2 * MIN_COMPARTMENT + 1)
    const left = moveWall(tee(), [], 0, -1000, ctx)
    expect(sizes(left)[0][0]).toBeCloseTo(MIN_COMPARTMENT, 9)
  })

  it("setWallPosition puts the wall centre at an exact coordinate", () => {
    const l = setWallPosition(tee(), [], 0, -12.5, ctx)
    expect(walls(l, ctx)[0].pos).toBeCloseTo(-12.5, 9)
  })

  it("removeWall merges two compartments", () => {
    const l = removeWall(splitEqual(LEAF, [], "x", 3, ctx), [], 1, ctx)
    expect(sizes(l)).toEqual([[26, 40], [53, 40]])
    expect(removeWall(splitLeaf(LEAF, [], "x", 0, ctx), [], 0, ctx)).toEqual({ kind: "leaf", id: "c1", nextId: 5 })
  })

  it("removeWall keeps the walls of the side that has them, now spanning the merged space", () => {
    const l = removeWall(tee(), [], 0, ctx)
    expect(l).toMatchObject({ kind: "split", axis: "y" })
    const [w] = walls(l, ctx)
    expect(w.from).toBeCloseTo(-40, 9)
    expect(w.to).toBeCloseTo(40, 9)
    expect(sizes(l)).toEqual([[80, 19.5], [80, 19.5]])
  })

  it("removeWall with walls on both sides keeps the larger side's", () => {
    let l = splitLeaf(LEAF, [], "x", 10, ctx) // left 49.5, right 29.5
    l = splitLeaf(l, [0], "y", 0, ctx)
    l = splitEqual(l, [1], "y", 3, ctx)
    const merged = removeWall(l, [], 0, ctx)
    expect(merged).toMatchObject({ kind: "split", axis: "y" })
    expect(compartments(merged, ctx)).toHaveLength(2)
  })

  it("setCompartmentSize resizes along the enclosing split, taking from the others", () => {
    const l = splitEqual(LEAF, [], "x", 3, ctx)
    const r = setCompartmentSize(l, [0], "x", 40, ctx)
    const s = sizes(r).map((v) => v[0])
    expect(s[0]).toBeCloseTo(40, 9)
    expect(s[1]).toBeCloseTo(19, 9)
    expect(s[2]).toBeCloseTo(19, 9)
    const max = sizes(setCompartmentSize(l, [0], "x", 1000, ctx)).map((v) => v[0])
    expect(max[1]).toBeCloseTo(MIN_COMPARTMENT, 9)
    const small = sizes(setCompartmentSize(l, [0], "x", 10, ctx)).map((v) => v[0])
    expect(small).toEqual([10, 34, 34])
    expect(setCompartmentSize(l, [0], "y", 10, ctx)).toBe(l)
  })

  it("setCompartmentSize uses the nearest enclosing split along the axis", () => {
    const l = tee()
    const r = setCompartmentSize(l, [1, 0], "x", 30, ctx)
    expect(sizes(r)[1][0]).toBeCloseTo(30, 9)
    expect(sizes(r)[2][0]).toBeCloseTo(30, 9)
    const ry = setCompartmentSize(l, [1, 0], "y", 10, ctx)
    expect(sizes(ry)[1][1]).toBeCloseTo(10, 9)
    expect(sizes(ry)[2][1]).toBeCloseTo(29, 9)
  })

  it("normalize collapses single-child splits and flattens same-axis nesting", () => {
    const single: Layout = { kind: "split", axis: "x", weights: [1], children: [LEAF] }
    expect(normalize(single, ctx.rect, 1)).toEqual(LEAF)
    const nested: Layout = {
      kind: "split",
      axis: "x",
      weights: [1, 1],
      children: [LEAF, { kind: "split", axis: "x", weights: [1, 1], children: [LEAF, LEAF] }],
    }
    const n = normalize(nested, ctx.rect, 1)
    expect(n.kind === "split" && n.children.length).toBe(3)
    expect(sizes(n)).toEqual(sizes(nested))
  })

  it("validates hand-edited layouts", () => {
    expect(layoutErrors(LEAF)).toEqual([])
    expect(layoutErrors(tee())).toEqual([])
    expect(layoutErrors({ kind: "split", axis: "x", weights: [1], children: [LEAF] })).toHaveLength(1)
    expect(layoutErrors({ kind: "split", axis: "z", weights: [1, 1], children: [LEAF, LEAF] })).toHaveLength(1)
    expect(layoutErrors({ kind: "split", axis: "x", weights: [1, -1], children: [LEAF, LEAF] })).toHaveLength(1)
    expect(layoutErrors(null)).toHaveLength(1)
  })
})

describe("snapping", () => {
  const grid = halfCellLines(2) // −42, −21, 0, 21, 42

  it("half-cell lines", () => {
    expect(grid).toEqual([-42, -21, 0, 21, 42])
  })

  it("snaps to equal halves, thirds and grid lines within tolerance", () => {
    expect(snapWall(1.5, -40, 40, 1, [], 2)).toEqual({ pos: 0, kind: "equal" })
    expect(snapWall(-12, -40, 40, 1, [], 2).kind).toBe("third")
    expect(snapWall(-20, -40, 40, 1, grid, 2)).toEqual({ pos: -21, kind: "grid" })
  })

  it("a third snap, then halving the rest, gives three equal compartments", () => {
    // (80 − 2) / 3 = 26 each
    const third = snapWall(-13, -40, 40, 1, [], 2)
    expect(third.kind).toBe("third")
    let l = splitLeaf(LEAF, [], "x", third.pos, ctx)
    const rest = compartments(l, ctx)[1].rect
    const half = snapWall((rest.x0 + rest.x1) / 2 + 0.3, rest.x0, rest.x1, 1, [], 2)
    expect(half.kind).toBe("equal")
    l = splitLeaf(l, [1], "x", half.pos, ctx)
    for (const [w] of sizes(l)) expect(w).toBeCloseTo(26, 9)
    expect(sizes(l)).toEqual(sizes(splitEqual(LEAF, [], "x", 3, ctx)))
  })

  it("otherwise rounds the first compartment to whole mm", () => {
    const s = snapWall(7.3, -40, 40, 1, [], 1)
    expect(s.kind).toBe("mm")
    expect(s.pos - 1 / 2 - -40).toBeCloseTo(47, 9)
  })

  it("free mode only clamps", () => {
    expect(snapWall(7.3, -40, 40, 1, grid, 5, true)).toEqual({ pos: 7.3, kind: "free" })
    expect(snapWall(-39.9, -40, 40, 1, grid, 5, true).pos).toBeCloseTo(-40 + MIN_COMPARTMENT + 0.5, 9)
  })
})

describe("nested drags, weights, ids and wall queries", () => {
  it("an ancestor drag never takes a nested compartment below the minimum (X→Y→X)", () => {
    // A | B; B is a y-split whose first child is an x-split of 5 and 13 mm compartments.
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    l = splitLeaf(l, [1], "y", 0, ctx)
    l = setWallPosition(l, [], 0, 40 - 19 - 0.5, ctx) // B 19 mm wide
    const b0 = nodeRect(l, [1], ctx)!.x0
    l = splitLeaf(l, [1, 0], "x", b0 + 5 + 0.5, ctx)
    const widths = () => compartments(l, ctx).map((c) => c.rect.x1 - c.rect.x0)
    expect(widths().map((w) => +w.toFixed(9))).toEqual([60, 5, 13, 19])
    // 1 + 5 · 18 / 5 = 19, driven by the 5 mm share
    expect(minSize(getNode(l, [1])!, "x", 1)).toBeCloseTo(19, 9)
    l = moveWall(l, [], 0, 1000, ctx)
    for (const w of widths()) expect(w).toBeGreaterThanOrEqual(MIN_COMPARTMENT - 1e-9)
    let m = setWallPosition(l, [], 0, 0, ctx)
    m = setCompartmentSize(m, [0], "x", 1000, ctx)
    for (const c of compartments(m, ctx)) expect(c.rect.x1 - c.rect.x0).toBeGreaterThanOrEqual(MIN_COMPARTMENT - 1e-9)
  })

  it("huge weights don't overflow; validation rejects non-finite ones", () => {
    const huge: Layout = { kind: "split", axis: "x", weights: [1e308, 1e308], children: [LEAF, LEAF] }
    expect(sizes(huge)).toEqual([[39.5, 40], [39.5, 40]])
    expect(minSize(huge, "x", 1)).toBeCloseTo(11, 9)
    for (const w of [Infinity, Number.NaN, 0, -1]) {
      expect(layoutErrors({ kind: "split", axis: "x", weights: [1, w], children: [LEAF, LEAF] })).toHaveLength(1)
    }
  })

  it("stable ids: walls and compartments keep theirs across edits elsewhere", () => {
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    const wall = walls(l, ctx)[0].id
    const left = compartments(l, ctx)[0].id
    l = splitLeaf(l, [1], "x", 20, ctx)
    l = splitLeaf(l, [0], "x", -20, ctx)
    expect(walls(l, ctx).map((w) => w.id)).toContain(wall)
    expect(compartments(l, ctx)[0].id).toBe(left)
    expect(new Set(compartments(l, ctx).map((c) => c.id)).size).toBe(4)
    expect(layoutErrors(l)).toEqual([])
    expect(layoutErrors({ kind: "split", axis: "x", weights: [1, 1], children: [{ kind: "leaf", id: "a" }, { kind: "leaf", id: "a" }] })).toHaveLength(1)
    expect(withIds({ kind: "split", axis: "x", weights: [1, 1], children: [LEAF, LEAF] })).toMatchObject({
      id: "c1",
      children: [{ id: "c2" }, { id: "c3" }],
    })
  })

  it("removeWallLoss reports the walls a merge would drop", () => {
    let l = splitLeaf(LEAF, [], "x", 10, ctx)
    expect(removeWallLoss(l, [], 0, ctx)).toBe(0)
    l = splitLeaf(l, [1], "y", 0, ctx)
    expect(removeWallLoss(l, [], 0, ctx)).toBe(0)
    l = splitEqual(l, [0], "y", 3, ctx)
    expect(removeWallLoss(l, [], 0, ctx)).toBe(1) // larger left side kept, right's 1 wall lost
    expect(wallCount(removeWall(l, [], 0, ctx))).toBe(2)
  })

  it("boundingWalls finds the walls around a compartment", () => {
    let l = splitEqual(LEAF, [], "x", 3, ctx)
    l = splitLeaf(l, [1], "y", 0, ctx)
    const ws = walls(l, ctx)
    const middleTop = compartments(l, ctx)[1]
    const around = boundingWalls(ws, middleTop.rect, 1)
    expect(around).toHaveLength(3) // left, right, and the y wall
    expect(boundingWalls(ws, compartments(l, ctx)[0].rect, 1)).toHaveLength(1)
  })
})

describe("persistent wall ids", () => {
  it("a wall keeps its id when a neighbour is split on the other axis", () => {
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    const id = walls(l, ctx)[0].id
    l = splitLeaf(l, [1], "y", 0, ctx)
    expect(walls(l, ctx).find((w) => w.axis === "x")!.id).toBe(id)
    l = splitLeaf(l, [0], "y", 0, ctx)
    expect(walls(l, ctx).find((w) => w.axis === "x")!.id).toBe(id)
  })

  it("flattening and removing keep the other walls' ids", () => {
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    const middle = walls(l, ctx)[0].id
    l = splitLeaf(l, [0], "x", -20, ctx)
    l = splitLeaf(l, [2], "x", 20, ctx)
    const ids = walls(l, ctx).map((w) => w.id)
    expect(ids).toHaveLength(3)
    expect(ids[1]).toBe(middle)
    const removed = removeWall(l, [], 0, ctx)
    expect(walls(removed, ctx).map((w) => w.id)).toEqual([ids[1], ids[2]])
    expect(new Set([...ids, ...compartments(l, ctx).map((c) => c.id)]).size).toBe(7)
  })

  it("validates wall ids", () => {
    const base = { kind: "split" as const, axis: "x" as const, weights: [1, 1], children: [LEAF, LEAF] }
    expect(layoutErrors({ ...base, wallIds: ["w"] })).toEqual([])
    expect(layoutErrors({ ...base, wallIds: [] })).toHaveLength(1)
    expect(layoutErrors({ ...base, id: "w", wallIds: ["w"] })).toHaveLength(1)
  })
})

describe("layout messages", () => {
  it("explain an invalid layout in both languages", () => {
    const [m] = layoutErrors({ kind: "split", axis: "x", weights: [1, -1], children: [LEAF, LEAF] })
    expect(messageText(m)).toBe("Layout de divisórias inválido.")
    expect(messageText(m, "en")).toBe("Invalid divider layout.")
    expect(messageText(layoutErrors({ kind: "split", axis: "x", weights: [1, 1], children: [{ kind: "leaf", id: "a" }, { kind: "leaf", id: "a" }] })[0])).toBe("Layout de divisórias inválido (ids repetidos).")
  })
})
