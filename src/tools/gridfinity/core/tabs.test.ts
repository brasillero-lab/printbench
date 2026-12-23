import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binNotes,
  binParamErrors,
  binTabs,
  buildBin,
  cavityContext,
  pruneCompartmentOverrides,
  seatedFootZOnBin,
  type BinParams,
} from "./bin"
import {
  DEFAULT_TAB_DEPTH,
  DEFAULT_TAB_EDGE,
  DEFAULT_TAB_SUPPORT_ANGLE,
  DEFAULT_TAB_WIDTH,
} from "./conventions"
import { LEAF, compartments, removeWall, splitLeaf, withIds } from "./layout"
import { tabNotes } from "./tabs"

// 2×1×3 bin (spec): cavity 83.5 − 1.9 = 81.6 by 41.5 − 1.9 = 39.6, back face y = 19.8, floor 7, cap
// 21 − 0.35 = 20.65. Tab: depth 15.85, support 36°, edge 1.2, width 42.
const H_CAP = 20.65
const BACK = 19.8
const TAN36 = Math.tan((36 * Math.PI) / 180)

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const make = (patch: Partial<BinParams>) => {
  const m = buildBin(wasm, { ...DEFAULT_BIN, ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}

function material(m: Manifold, z: number, x0: number, y0: number, x1: number, y1: number): number {
  const { CrossSection } = wasm
  const slice = m.slice(z)
  const square = CrossSection.square([x1 - x0, y1 - y0])
  const probe = square.translate([x0, y0])
  const both = slice.intersect(probe)
  const a = both.area()
  for (const c of [slice, square, probe, both]) c.delete()
  return a
}

function frontY(m: Manifold, z: number, x: number, lo = -15): number {
  const { CrossSection } = wasm
  const slice = m.slice(z)
  const square = CrossSection.square([1, BACK - lo])
  const probe = square.translate([x - 0.5, lo])
  const both = slice.intersect(probe)
  const y = both.isEmpty() ? Infinity : both.bounds().min[1]
  for (const c of [slice, square, probe, both]) c.delete()
  return y
}

describe("tab conventions", () => {
  it("defaults from the decisions table", () => {
    expect([DEFAULT_TAB_WIDTH, DEFAULT_TAB_DEPTH, DEFAULT_TAB_SUPPORT_ANGLE, DEFAULT_TAB_EDGE]).toEqual([42, 15.85, 36, 1.2])
    expect(DEFAULT_BIN.tabStyle).toBe("none")
  })

})

describe("tab geometry", () => {
  it("full tab: flat top 15.85 deep at the cap, 1.2 edge, 36° support", () => {
    const m = make({ tabStyle: "full" })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const front = BACK - 15.85
    expect(frontY(m, H_CAP - 0.01, 0)).toBeCloseTo(front, 3)
    expect(frontY(m, H_CAP + 0.01, 0, 0)).toBeGreaterThan(BACK - 3)
    expect(frontY(m, H_CAP - 1.15, 0)).toBeCloseTo(front, 3)
    // Δy = Δz / tan(36°).
    const y1 = frontY(m, H_CAP - 3, 0)
    const y2 = frontY(m, H_CAP - 6, 0)
    expect(y2 - y1).toBeCloseTo(3 / TAN36, 3)
    expect(y1).toBeCloseTo(front + (3 - 1.2) / TAN36, 3)
    // 15.85 · tan 36° + 1.2 = 12.716: the support meets the back wall at 7.93, above the floor (7).
    expect(frontY(m, 7.5, 0, 0)).toBeGreaterThan(BACK - 0.01)
    expect(material(m, 18, -39, 10, -35, 12)).toBeCloseTo(4 * 2, 3)
    expect(material(m, 18, 35, 10, 39, 12)).toBeCloseTo(4 * 2, 3)
  })

  it("left / center / right: 42 mm wide tabs", () => {
    const at = (style: "left" | "center" | "right") => {
      const m = make({ tabStyle: style })
      const has = (x: number) => material(m, 19.5, x - 0.5, 6, x + 0.5, 12) > 5.9
      return { has }
    }
    const left = at("left")
    expect(left.has(-40)).toBe(true)
    expect(left.has(-40.8 + 42 - 1)).toBe(true)
    expect(left.has(-40.8 + 42 + 1)).toBe(false)
    const center = at("center")
    expect(center.has(0)).toBe(true)
    expect(center.has(20)).toBe(true)
    expect(center.has(22)).toBe(false)
    expect(center.has(-22)).toBe(false)
    const right = at("right")
    expect(right.has(40)).toBe(true)
    expect(right.has(40.8 - 42 - 1)).toBe(false)
  })

  it("a stacked bin doesn't touch the tab (top at the seated-foot cap)", () => {
    const lower = make({ tabStyle: "full", cellsX: 1 })
    const upper = make({ cellsX: 1 })
    const seat = seatedFootZOnBin({ ...DEFAULT_BIN, cellsX: 1 })
    expect(seat).toBeCloseTo(H_CAP, 6)
    for (const t of binTabs({ ...DEFAULT_BIN, tabStyle: "full" }).tabs) expect(t.zTop).toBeLessThanOrEqual(seat + 1e-9)
    const placed = upper.translate([0, 0, seat])
    const both = lower.intersect(placed)
    expect(both.volume()).toBeLessThan(1e-3)
    placed.delete()
    both.delete()
  })

  it("per compartment, by stable id, against the outer back (+Y) wall or a divider", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    let layout = withIds(splitLeaf(LEAF, [], "x", 0, ctx)) // left | right
    layout = splitLeaf(layout, [1], "y", 0, ctx) // right column: front / back
    const [left, rightFront, rightBack] = compartments(layout, ctx)
    const params = { ...DEFAULT_BIN, layout, tabStyle: "none" as const, tabOverrides: { [left.id]: "full" as const, [rightFront.id]: "full" as const } }
    const placed = binTabs(params).tabs
    expect(placed.find((t) => t.compartmentId === left.id)?.wallPos).toBeCloseTo(BACK, 6)
    expect(placed.find((t) => t.compartmentId === rightFront.id)?.wallPos).toBeCloseTo(-0.6, 6)
    expect(placed.find((t) => t.compartmentId === rightBack.id)).toBeUndefined()

    const m = make(params)
    expect(m.status()).toBe("NoError")
    expect(frontY(m, H_CAP - 0.5, -20)).toBeCloseTo(BACK - 15.85, 3)
    // Front face of the y divider at −0.6.
    expect(frontY(m, H_CAP - 0.5, 20, -19)).toBeCloseTo(-0.6 - 15.85, 3)
    expect(material(m, 18, 10, 5, 30, 15)).toBeCloseTo(0, 6)
  })

  it("the flat top reachable from above is at least 12 mm for the tape (spec), measured", () => {
    const m = make({ tabStyle: "full" })
    const front = frontY(m, H_CAP - 0.01, 0) // tab front at its top
    let obstruction = Infinity
    for (let z = H_CAP + 0.01; z < 24.8; z += 0.05) obstruction = Math.min(obstruction, frontY(m, z, 0, 0))
    const reachable = obstruction - front
    expect(reachable).toBeGreaterThanOrEqual(12)
    expect(reachable).toBeCloseTo(14.2, 1) // lip edge (inset 2.6) to tab front (inset 0.95 + 15.85)
  })

  it("omits a tab that would seal a shallow compartment (no enclosed void)", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const shallow = withIds(splitLeaf(LEAF, [], "y", BACK - 10 - 0.6, ctx))
    const [frontComp] = compartments(shallow, ctx)
    const p = { ...DEFAULT_BIN, layout: shallow, tabStyle: "full" as const }
    const { tabs, noRoom } = binTabs(p)
    expect(noRoom).toEqual([2])
    expect(tabs.map((t) => t.compartmentId)).toEqual([frontComp.id])
    expect(binNotes(p).map((m) => messageText(m)).join(" ")).toMatch(/sem espaço/)
    const m = make(p)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(material(m, 18, -30, BACK - 9, 30, BACK - 1)).toBeCloseTo(0, 6)

    // The support chamfer moves the front wall 1.3 in at the tab top: 16.5 − 1.3 = 15.2 < 15.85.
    const nearFront = splitLeaf(LEAF, [], "y", -19.8 + 16.5 + 0.6, ctx)
    const q = { ...DEFAULT_BIN, layout: nearFront, tabStyle: "none" as const }
    const frontId = compartments(withIds(nearFront), ctx)[0].id
    const r = { ...q, layout: withIds(nearFront), tabOverrides: { [frontId]: "full" as const } }
    expect(binTabs(r).noRoom).toEqual([1])
    const n = make(r)
    expect(n.genus()).toBe(0)

    // 1.15 mm left open, so the space under the tab still reaches the opening.
    const fits = splitLeaf(LEAF, [], "y", BACK - 17 - 0.6, ctx)
    const f = make({ layout: fits, tabStyle: "full" })
    expect(binTabs({ ...DEFAULT_BIN, layout: fits, tabStyle: "full" }).noRoom).toEqual([])
    expect(f.genus()).toBe(0)
    const divider = BACK - 17
    expect(frontY(f, H_CAP - 0.01, 0, divider + 0.2)).toBeCloseTo(BACK - 15.85, 3)
    expect(material(f, H_CAP - 0.01, -1, divider + 0.05, 1, BACK - 15.85 - 0.05)).toBeCloseTo(0, 6)
    expect(binNotes({ ...DEFAULT_BIN, tabStyle: "full", heightUnits: 2 }).map((m) => messageText(m)).join(" ")).toMatch(/etiqueta invade o interior/)
    expect(binNotes({ ...DEFAULT_BIN, tabStyle: "full" })).toEqual([])
    expect(binParamErrors({ ...DEFAULT_BIN, tabStyle: "full", heightUnits: 2 })).toEqual([])
    const short = make({ tabStyle: "full", heightUnits: 2 })
    expect(short.status()).toBe("NoError")
  })

  it("validates styles and dimensions", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, tabStyle: "full", ...patch })
    expect(errs({})).toEqual([])
    expect(errs({ tabStyle: "diagonal" as never })).not.toHaveLength(0)
    expect(errs({ tabOverrides: { c1: "huge" as never } })).not.toHaveLength(0)
    expect(errs({ tabAngle: 90 })).not.toHaveLength(0)
    expect(errs({ tabDepth: 0 })).not.toHaveLength(0)
    expect(errs({ tabWidth: Number.NaN })).not.toHaveLength(0)
    expect(JSON.parse(JSON.stringify(DEFAULT_BIN))).toEqual(DEFAULT_BIN)
  })
})

describe("tab overrides and compartment ids", () => {
  it("a removed compartment's override never reaches a new compartment", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const split = splitLeaf(LEAF, [], "x", 0, ctx)
    const right = compartments(split, ctx)[1].id
    const withTab = { ...DEFAULT_BIN, layout: split, tabOverrides: { [right]: "full" as const } }
    expect(binTabs(withTab).tabs.map((t) => t.compartmentId)).toEqual([right])
    const merged = pruneCompartmentOverrides({ ...withTab, layout: removeWall(split, [], 0, ctx) })
    expect(merged.tabOverrides).toEqual({})
    const again = splitLeaf(merged.layout, [], "y", 0, ctx)
    const ids = compartments(again, ctx).map((c) => c.id)
    expect(ids).not.toContain(right)
    expect(binTabs({ ...withTab, layout: again }).tabs).toEqual([])
    expect(pruneCompartmentOverrides(withTab)).toBe(withTab)
  })
})

describe("tab side selection (front, back, left, right)", () => {
  const FRONT = -19.8
  const LEFT = -40.8
  const RIGHT = 40.8

  it("places tabs on all 4 outer walls with valid closed manifold and physical slice positions", () => {
    expect(DEFAULT_BIN.tabSide).toBe("back")
    expect(DEFAULT_BIN.tabSideOverrides).toEqual({})

    for (const side of ["front", "back", "left", "right"] as const) {
      const m = make({ tabStyle: "full", tabSide: side })
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(warning).toBeUndefined()

      if (side === "back") {
        expect(material(m, H_CAP - 0.5, -5, BACK - 15, 5, BACK - 1)).toBeCloseTo(10 * 14, 2)
        expect(material(m, H_CAP - 0.5, -5, FRONT + 1, 5, BACK - 16.2)).toBeCloseTo(0, 6)
      } else if (side === "front") {
        expect(material(m, H_CAP - 0.5, -5, FRONT + 1, 5, FRONT + 15)).toBeCloseTo(10 * 14, 2)
        expect(material(m, H_CAP - 0.5, -5, FRONT + 16.2, 5, BACK - 1)).toBeCloseTo(0, 6)
      } else if (side === "left") {
        expect(material(m, H_CAP - 0.5, LEFT + 1, -5, LEFT + 15, 5)).toBeCloseTo(14 * 10, 2)
        expect(material(m, H_CAP - 0.5, LEFT + 16.2, -5, RIGHT - 1, 5)).toBeCloseTo(0, 6)
      } else {
        expect(material(m, H_CAP - 0.5, RIGHT - 15, -5, RIGHT - 1, 5)).toBeCloseTo(14 * 10, 2)
        expect(material(m, H_CAP - 0.5, LEFT + 1, -5, RIGHT - 16.2, 5)).toBeCloseTo(0, 6)
      }
    }
  })

  it("supports left / center / right alignment on front, left, and right walls", () => {
    const pLeft = { ...DEFAULT_BIN, cellsY: 2, tabStyle: "left" as const, tabSide: "left" as const, tabWidth: 20 }
    const [tLeft] = binTabs(pLeft).tabs
    expect(tLeft.y0).toBeCloseTo(-40.8, 6)
    expect(tLeft.y1).toBeCloseTo(-20.8, 6)
    expect(tLeft.width).toBeCloseTo(20, 6)

    const [tCenter] = binTabs({ ...pLeft, tabStyle: "center", tabSide: "right" }).tabs
    expect(tCenter.y0).toBeCloseTo(-10, 6)
    expect(tCenter.y1).toBeCloseTo(10, 6)

    const [tRight] = binTabs({ ...pLeft, tabStyle: "right", tabSide: "right" }).tabs
    expect(tRight.y0).toBeCloseTo(20.8, 6)
    expect(tRight.y1).toBeCloseTo(40.8, 6)

    const [tFrontRight] = binTabs({ ...DEFAULT_BIN, tabStyle: "right", tabSide: "front", tabWidth: 30 }).tabs
    expect(tFrontRight.x1).toBeCloseTo(RIGHT, 6)
    expect(tFrontRight.x0).toBeCloseTo(RIGHT - 30, 6)
  })

  it("checks opposite outer wall lip/chamfer clearance (noRoom) on all 4 sides", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    // At zTop the support chamfer narrows the back wall by 1.3: 15.2 < 15.85.
    const nearBack = withIds(splitLeaf(LEAF, [], "y", BACK - 16.5 - 0.6, ctx))
    const backId = compartments(nearBack, ctx)[1].id
    const pFront = { ...DEFAULT_BIN, layout: nearBack, tabStyle: "none" as const, tabSide: "front" as const, tabOverrides: { [backId]: "full" as const } }
    expect(binTabs(pFront).noRoom).toEqual([2])
    expect(make(pFront).genus()).toBe(0)

    const nearRight = withIds(splitLeaf(LEAF, [], "x", RIGHT - 16.5 - 0.6, ctx))
    const rightId = compartments(nearRight, ctx)[1].id
    const pLeft = { ...DEFAULT_BIN, layout: nearRight, tabStyle: "none" as const, tabSide: "left" as const, tabOverrides: { [rightId]: "full" as const } }
    expect(binTabs(pLeft).noRoom).toEqual([2])
    expect(make(pLeft).genus()).toBe(0)

    const nearLeft = withIds(splitLeaf(LEAF, [], "x", LEFT + 16.5 + 0.6, ctx))
    const leftId = compartments(nearLeft, ctx)[0].id
    const pRight = { ...DEFAULT_BIN, layout: nearLeft, tabStyle: "none" as const, tabSide: "right" as const, tabOverrides: { [leftId]: "full" as const } }
    expect(binTabs(pRight).noRoom).toEqual([1])
    expect(make(pRight).genus()).toBe(0)
  })

  it("supports per-compartment mixed sides on internal dividers, removable-divider omission, and pruning", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const split = withIds(splitLeaf(LEAF, [], "x", 0, ctx))
    const [left, right] = compartments(split, ctx)
    const p: BinParams = {
      ...DEFAULT_BIN,
      layout: split,
      tabStyle: "full",
      tabSide: "back",
      tabSideOverrides: { [left.id]: "right", [right.id]: "left" },
    }
    const placed = binTabs(p).tabs
    expect(placed.find((t) => t.compartmentId === left.id)?.wallPos).toBeCloseTo(-0.6, 6)
    expect(placed.find((t) => t.compartmentId === right.id)?.wallPos).toBeCloseTo(0.6, 6)
    const m = make(p)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(isClosedManifold(exportMesh(m, wasm, "operations").mesh)).toBe(true)

    expect(pruneCompartmentOverrides(p)).toBe(p)
    const merged = pruneCompartmentOverrides({ ...p, layout: removeWall(split, [], 0, ctx) })
    expect(merged.tabSideOverrides).toEqual({ [left.id]: "right" })

    const wallId = split.kind === "split" ? split.wallIds![0] : ""
    const withRemovable: BinParams = { ...p, wallModes: { [wallId]: "removable" } }
    expect(binTabs(withRemovable).tabs).toEqual([])
    expect(binTabs(withRemovable).onRemovable).toEqual([1, 2])
    const notes = binNotes(withRemovable).map((m) => messageText(m)).join(" ")
    expect(notes).toMatch(/parede da direita é removível/)
    expect(notes).toMatch(/parede da esquerda é removível/)
  })

  it("unions same-wall tab + scoop cleanly on both tall and short bins, and works with sliding lid on all sides", () => {
    for (const heightUnits of [4, 2]) {
      const m = make({ heightUnits, tabStyle: "full", tabSide: "front", scoopStyle: "rounded", scoopSide: "front" })
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(warning).toBeUndefined()
    }

    for (const side of ["front", "back", "left", "right"] as const) {
      const p: BinParams = { ...DEFAULT_BIN, heightUnits: 4, slidingLid: true, tabStyle: "full", tabSide: side }
      expect(binParamErrors(p)).toEqual([])
      const m = make(p)
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(warning).toBeUndefined()
    }

    expect(binParamErrors({ ...DEFAULT_BIN, tabSide: "top" as never })).not.toHaveLength(0)
    expect(binParamErrors({ ...DEFAULT_BIN, tabSideOverrides: { c1: "bottom" as never } })).not.toHaveLength(0)
  })
})

describe("tab notes", () => {
  it("follow the language", () => {
    const notes = tabNotes(4, { tabs: [], noRoom: [2] })
    expect(notes.map((m) => messageText(m))).toEqual(["Compartimento 2: sem espaço para a etiqueta (omitida)."])
    expect(messageText(notes[0], "en")).toBe("Compartment 2: no room for the label tab (left out).")
  })
})
