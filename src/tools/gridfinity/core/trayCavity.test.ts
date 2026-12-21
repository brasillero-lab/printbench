import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { BENCH_CASES } from "@/tools/gridfinity/bench/cases"
import { loadKernel } from "@/shared/geometry/kernel"
import { cleanPath, exportMesh, isClosedManifold, manifoldRebuilder, toMeshData, zeroAreaCount } from "@/shared/geometry/mesh"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors, binRemovable, binScoops, buildBin, cavityContext, dividerTop, singleCavity, withDividerCutout, withWallMode, type BinParams } from "./bin"
import { LEAF, splitLeaf, walls, withIds } from "./layout"

// One cavity cutter for the rounded floor, walls and corner fillets: built apart, two vertices one Float32 step apart
// left a needle and the export rebuilt.

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: { delete(): void }[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends { delete(): void }>(m: T): T => {
  owned.push(m)
  return m
}

const params = (id: string) => (BENCH_CASES.find((c) => c.id === id)!.part as { params: BinParams }).params
/** 4 × 3 × 6, magnet+screw holes, 12 compartments, full tabs, scoops. */
const HEAVY = params("bin-heavy")
const heavyR2: BinParams = { ...HEAVY, floorFillet: 2, scoopStyle: "none" }
const lowered: BinParams = { ...heavyR2, dividerLowered: true, dividerHeight: 2 }
const roundedLip: BinParams = { ...HEAVY, floorFillet: 2, lipTop: "rounded", lipNotches: true }
const uNotch = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, heightUnits: 4, floorFillet: 4 }
  const layout = withIds(splitLeaf(LEAF, [], "x", 0, cavityContext(p)))
  return withDividerCutout({ ...p, layout }, walls(layout, cavityContext(p))[0].id, { enabled: true, width: 10, widthUnit: "mm", depth: 1, depthUnit: "fraction", radius: 2, offset: 0 })
})()
// Two R5 scoops meeting at the centre plane of an x divider: at x = −15 + 0.0731, start + (end − start) ≠ end leaves a
// slit unless each cap is on its own number.
const scoopsMeet = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 2, scoopStyle: "rounded", scoopRadius: 5, dividerLowered: true, dividerHeight: 2 }
  return { ...p, layout: withIds(splitLeaf(LEAF, [], "x", -15 + 0.0731, cavityContext(p))) }
})()

const FIXTURES: [string, BinParams][] = [
  ["heavy, R2, no scoop", heavyR2],
  ["bin-tray-scoops-near (R5 under R5 scoops)", params("bin-tray-scoops-near")],
  ["bin-tray-scoops (R2 under R5 scoops)", params("bin-tray-scoops")],
  ["heavy, R2, dividers lowered to the fillet's top (9)", lowered],
  ["heavy, rounded lip with notches, R2", roundedLip],
  ["a full-depth divider cutout, R4", uNotch],
  ["two apart scoops meeting over a lowered divider, R2", scoopsMeet],
  ["two apart scoops whose compartment faces round to different end positions", {
    ...scoopsMeet,
    layout: withIds(splitLeaf(LEAF, [], "x", 0.3655, cavityContext(scoopsMeet))),
  }],
]
const QUALITIES = [
  ["preview", PREVIEW_RESOLUTION],
  ["export", EXPORT_RESOLUTION],
] as const

describe("a rounded floor exports on the fast path", () => {
  it("the fixtures take one cavity cutter; the scoops' case really has a far end off its number", () => {
    for (const [, p] of FIXTURES) expect(singleCavity(p)).toBe(true)
    const [left] = binScoops(scoopsMeet).scoops
    const [start, end] = [left.x0 - left.ext0, left.x1 + left.ext1]
    expect(start + (end - start)).not.toBe(end)
  })
  it.each(FIXTURES.flatMap(([n, p]) => QUALITIES.map(([q, res]) => [`${n}, ${q}`, p, res] as const)))("%s", { timeout: 60_000 }, (label, p, res) => {
    expect(binParamErrors(p)).toEqual([])
    const m = own(buildBin(wasm, p, res))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))).toBe("fast")
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect({ label, closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ label, closed: true, zero: 0, warning: undefined })
  })
})

describe("a heavy rounded floor with a removable wall welds directly", () => {
  const cases = ["bin-tray-removable", "bin-tray-removable-scoops"] as const
  it.each(cases.flatMap((id) => QUALITIES.map(([quality, res]) => [id, quality, res] as const)))("%s, %s", { timeout: 60_000 }, (id, _, res) => {
    const p = params(id)
    expect(binParamErrors(p)).toEqual([])
    expect(binRemovable(p).plates).toHaveLength(1)
    const m = own(buildBin(wasm, p, res))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))).toBe("fast")
    // Certify intersections even on the fast path.
    const { mesh, warning } = exportMesh(m, wasm, "mesh")
    expect({ closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ closed: true, zero: 0, warning: undefined })
  })
})

const scoopMeetCases = [[1, 0.3655], [2, -14.9269]] as const
it.each(scoopMeetCases.flatMap(([cellsY, position]) => QUALITIES.map(([q, res]) => [cellsY, position, q, res] as const)))(
  "scoops across a lowered divider in a 3 × %s box at x = %s, with a removable wall elsewhere (%s)",
  (cellsY, position, _, res) => {
    // A second removable wall takes the floor mould: separate unaligned caps left a slit and failed the weld.
    const p: BinParams = { ...scoopsMeet, cellsX: 3, cellsY }
    const ctx = cavityContext(p)
    const layout = withIds(splitLeaf(splitLeaf(LEAF, [], "x", position, ctx), [1], "x", 31, ctx))
    const removable = withWallMode({ ...p, layout }, walls(layout, ctx)[1].id, true)
    expect(binParamErrors(removable)).toEqual([])
    expect(singleCavity(removable)).toBe(false)
    const m = own(buildBin(wasm, removable, res))
    expect(cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))).toBe("fast")
    const { mesh, warning } = exportMesh(m, wasm, "mesh")
    expect({ closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ closed: true, zero: 0, warning: undefined })
  }
)

it.each(QUALITIES)("scoops meeting at the removable divider leave a certified plate slot (%s)", (_, res) => {
  const p: BinParams = { ...scoopsMeet, layout: withIds(splitLeaf(LEAF, [], "x", 0.3655, cavityContext(scoopsMeet))) }
  const [wall] = walls(p.layout, cavityContext(p))
  const removable = withWallMode(p, wall.id, true)
  expect(binParamErrors(removable)).toEqual([])
  const body = own(buildBin(wasm, removable, res))
  const { mesh, warning } = exportMesh(body, wasm, "mesh")
  expect({ closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ closed: true, zero: 0, warning: undefined })
})

function airAt(m: Manifold, z: number, x: number, y: number): { x0: number; x1: number; y0: number; y1: number } | null {
  const slice = own(m.slice(z))
  const box = own(wasm.CrossSection.square([400, 400], true))
  const air = own(box.subtract(slice))
  const pieces = (air.decompose() as CrossSection[]).map(own)
  const dot = own(own(wasm.CrossSection.square([1e-3, 1e-3], true)).translate([x, y]))
  for (const piece of pieces) {
    if (own(piece.intersect(dot)).area() > 0) {
      const b = piece.bounds()
      return { x0: b.min[0], x1: b.max[0], y0: b.min[1], y1: b.max[1] }
    }
  }
  return null
}
function materialIn(m: Manifold, z: number, x: number, y: number, a: number): number {
  const sq = own(own(wasm.CrossSection.square([a, a], true)).translate([x, y]))
  return own(own(m.slice(z)).intersect(sq)).area()
}

// Spec: 4 × 42 − 0.5 = 167.5 by 3 × 42 − 0.5 = 125.5, wall 0.95: cavity x ±82.8, y ±61.8; dividers 1.2 (x walls
// −41.7, 0, 41.7; y walls ±20.8), c1 x −82.8 to −42.3, y −61.8 to −21.4. Floor 7, divider top 7 × 6 − 0.35 = 41.65,
// lip chamfer from 42 − (2.6 − 0.95) = 40.35 (spec).
describe("the compartments' air at the key heights", () => {
  const R2_INSET_AT_7_1 = 2 - Math.sqrt(4 - 1.9 ** 2)
  it.each(QUALITIES)("heavy R2, compartment c1 across its middle (y −41.6), %s", (q, res: Resolution) => {
    const m = own(buildBin(wasm, heavyR2, res))
    expect(dividerTop(heavyR2)).toBeCloseTo(41.65, 6)
    // Polygonal arc: 10° steps in preview, 3° at export.
    const tol = q === "preview" ? 0.05 : 0.01
    const at71 = airAt(m, 7.1, -62.55, -41.6)!
    expect(Math.abs(at71.x0 - (-82.8 + R2_INSET_AT_7_1))).toBeLessThan(tol)
    expect(Math.abs(at71.x1 - (-42.3 - R2_INSET_AT_7_1))).toBeLessThan(tol)
    // Up to the lip's support chamfer (40.35) the walls are straight: 40.5 × 40.4.
    expect(airAt(m, 41.6, -62.55, -41.6)!.x1).toBeCloseTo(-42.3, 6)
    for (const z of [9, 9.1, 40]) {
      const a = airAt(m, z, -62.55, -41.6)!
      expect(a.x0).toBeCloseTo(-82.8, 6)
      expect(a.x1).toBeCloseTo(-42.3, 6)
      if (z < 20) {
        expect(a.y0).toBeCloseTo(-61.8, 6)
        expect(a.y1).toBeCloseTo(-21.4, 6)
      }
    }
    // Inset 0.95 + 1.35.
    const above = airAt(m, 41.7, -62.55, -41.6)!
    expect(above.x0).toBeCloseTo(-83.75 + 2.3, 6)
    expect(above.x1).toBeCloseTo(83.75 - 2.3, 6)
  })

  it.each(QUALITIES)("dividers lowered to the fillet's top (9): the walls to 9, nothing above at 9.05 (%s)", (_, res: Resolution) => {
    const m = own(buildBin(wasm, lowered, res))
    expect(dividerTop(lowered)).toBeCloseTo(9, 9)
    // A 1 × 1 square inside the 1.2 wall.
    const points: [number, number][] = [
      [-41.7, -50], [0, -50], [41.7, -50], [-41.7, 0], [41.7, 50],
      [-62.55, -20.8], [-20.85, 20.8], [20.85, -20.8], [62.55, 20.8],
    ]
    for (const [x, y] of points) {
      expect(materialIn(m, 8.95, x, y, 1)).toBeCloseTo(1, 6)
      expect(materialIn(m, 9.05, x, y, 1)).toBe(0)
    }
    const a = airAt(m, 9.05, 0, -50)!
    expect(a.x0).toBeCloseTo(-82.8, 6)
    expect(a.x1).toBeCloseTo(82.8, 6)
  })
})

function materialInRect(m: Manifold, z: number, x0: number, x1: number, y0: number, y1: number): number {
  const r = own(own(wasm.CrossSection.square([x1 - x0, y1 - y0])).translate([x0, y0]))
  return own(own(m.slice(z)).intersect(r)).area()
}

describe("a divider cutout down to the floor keeps its depth under the fillet's top", () => {
  // 2 × 1 × 4, floor 7, R4 tray, divider lowered to 4 (top 11), cutout 10 wide down to the floor. At z 9 the R4 arc
  // stands 4 − √(16 − 4) = 0.536 off the divider's face: material from x 0.6 to 1.136.
  const cut = (h: number) => {
    const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, heightUnits: 4, floorTop: 7, floorFillet: 4, dividerLowered: true, dividerHeight: h }
    const layout = withIds(splitLeaf(LEAF, [], "x", 0, cavityContext(p)))
    return withDividerCutout({ ...p, layout }, walls(layout, cavityContext(p))[0].id, { enabled: true, width: 10, widthUnit: "mm", depth: 1, depthUnit: "fraction", radius: 2, offset: 0 })
  }
  it.each(QUALITIES.flatMap(([q, res]) => [4, 4.001, 6].map((h) => [`divider ${h} high, ${q}`, h, res] as const)))("%s", { timeout: 60_000 }, (_, h, res) => {
    const p = cut(h)
    expect(binParamErrors(p)).toEqual([])
    const m = own(buildBin(wasm, p, res))
    for (const z of [7.5, 9, 10.5, 10.9]) expect(materialInRect(m, z, -0.1, 0.1, -0.5, 0.5), `z ${z}`).toBe(0)
    expect(materialInRect(m, 9, -0.59, 0.59, -0.5, 0.5)).toBe(0)
    for (const sx of [-1, 1]) expect(materialInRect(m, 9, sx > 0 ? 0.65 : -1.05, sx > 0 ? 1.05 : -0.65, -0.5, 0.5)).toBeCloseTo(0.4, 6)
  })
})

describe("a fixed divider ending on a removable plate stops at the plate's slot at every height", () => {
  // Slot 1.2 + 2 × 0.15 (default width clearance) across: up to y 0.75.
  it.each(QUALITIES)("%s", (_, res: Resolution) => {
    const p0: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, floorFillet: 2, railFilletMode: "off" }
    const ctx = cavityContext(p0)
    const layout = withIds(splitLeaf(splitLeaf(LEAF, [], "y", 0, ctx), [1], "x", 12, ctx))
    const p = withWallMode({ ...p0, layout }, walls(layout, ctx).find((w) => w.axis === "y")!.id, true)
    expect(binParamErrors(p)).toEqual([])
    const m = own(buildBin(wasm, p, res))
    for (const z of [8, 9.005, 12, 20]) {
      expect(materialInRect(m, z, 11.5, 12.5, 0.62, 0.74), `z ${z}`).toBe(0)
      if (z > 9.1) expect(materialInRect(m, z, 11.5, 12.5, 0.76, 1.5)).toBeCloseTo(0.74, 6)
    }
  })
})
