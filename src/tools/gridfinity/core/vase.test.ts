import { messageText } from "@/i18n/testing"
import { errorMessages } from "./errors"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { certifySurface, exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { toThreeMf } from "@/shared/geometry/threemf"
import { CORE_NS, duplicateVertices, readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate } from "./baseplate"
import { DEFAULT_BIN, binBody, binParamErrors as binParamMessages, buildBin, cavityContext, openSpaceSolids, vaseBars, vaseBodyParams, type BinParams } from "./bin"
import { roundedPrism } from "@/shared/geometry/shapes"
import { applyPatch } from "@/tools/gridfinity/core/project/diagnostics"
import { vaseActivation } from "@/tools/gridfinity/core/project/modes"
import {
  DEFAULT_VASE_BOTTOM_LAYERS,
  DEFAULT_VASE_DIVIDER_GAP,
  DEFAULT_VASE_EXTRUSION_WIDTH,
  DEFAULT_VASE_LAYER_HEIGHT,
  DEFAULT_SLICER_GAP_CLOSING_RADIUS,
  DEFAULT_VASE_SLICE_WIDTH,
  DEFAULT_VASE_VISIBLE_SLIT_WIDTH,
} from "./conventions"
import { LEAF, splitEqual, splitLeaf, walls, withIds } from "./layout"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { buildPart } from "@/tools/gridfinity/worker/build"
import { planJobs } from "@/tools/gridfinity/worker/jobs"
import {
  buildBinParts,
  checkVaseContour,
  vaseContourHeights,
  vaseDividerBars,
  vaseInsertFeet,
  vasePinchZone,
  vaseSectionHeights,
  vaseSlitCutter,
  vertexHeights,
  type BinPart,
} from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

const thrown = (f: () => unknown): string => {
  try {
    f()
  } catch (e) {
    return (errorMessages(e) ?? []).map((m) => messageText(m)).join(" ")
  }
  return ""
}

// 2×1×3 envelope 83.5 × 41.5 × (21 + 3.8), foot 4.75. Vase: extrusion 0.6
// (walls 1.2), floor top 4.75 + 3 × 0.35 = 5.8, magic slice 0.001, divider clearance 0.1.
const VASE: Partial<BinParams> = { vaseMode: true }

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const parts = (patch: Partial<BinParams> = {}): BinPart[] => {
  const ps = buildBinParts(wasm, { ...DEFAULT_BIN, ...VASE, ...patch }, EXPORT_RESOLUTION)
  for (const p of ps) owned.push(p.solid)
  return ps
}
const union = (ps: BinPart[]) => {
  const m = wasm.Manifold.union(ps.map((p) => p.solid))
  owned.push(m)
  return m
}
const regular = (patch: Partial<BinParams> = {}) => {
  const m = buildBin(wasm, { ...DEFAULT_BIN, ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}
function use<T>(cs: CrossSection, f: (c: CrossSection) => T): T {
  const r = f(cs)
  cs.delete()
  return r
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

describe("vase conventions", () => {
  it("spiral vase defaults", () => {
    expect([DEFAULT_VASE_EXTRUSION_WIDTH, DEFAULT_VASE_LAYER_HEIGHT, DEFAULT_VASE_BOTTOM_LAYERS]).toEqual([0.6, 0.35, 3])
    expect([DEFAULT_VASE_SLICE_WIDTH, DEFAULT_VASE_DIVIDER_GAP]).toEqual([0.001, 0.1])
    expect(DEFAULT_BIN.vaseMode).toBe(false)
  })
})

describe("vase bin", () => {
  it("assembled exterior equals the regular bin's (feet, envelope, lip outer surface), with the lip not reinforced", () => {
    const ps = parts({ vasePinch: false })
    expect(ps.map((p) => p.name)).toEqual(["corpo (modo vaso)", "pé 1", "pé 2"])
    const vase = union(ps)
    const plain = regular()
    const a = plain.boundingBox()
    const b = vase.boundingBox()
    for (let i = 0; i < 3; i++) {
      expect(b.min[i]).toBeCloseTo(a.min[i], 6)
      expect(b.max[i]).toBeCloseTo(a.max[i], 6)
    }
    for (const z of [0.01, 0.8, 2.6, 4.7, 6, 12, 20, 22.5, 24.79]) {
      const hv = use(vase.slice(z), (c) => use(c.hull(), (h) => h.area()))
      const hp = use(plain.slice(z), (c) => use(c.hull(), (h) => h.area()))
      expect(hv).toBeCloseTo(hp, 3)
    }
    for (const z of [0.01, 1.5, 4.7]) {
      const av = use(vase.slice(z), (c) => c.area())
      const ap = use(plain.slice(z), (c) => c.area())
      expect(av).toBeCloseTo(ap, 3)
    }
  })

  it("every layer is one region with one outline (single spiral), with and without dividers", () => {
    const ctx = cavityContext({ ...DEFAULT_BIN, ...VASE })
    const layout = splitLeaf(splitLeaf(LEAF, [], "x", 0, ctx), [1], "y", 0, ctx)
    for (const patch of [{}, { layout }]) {
      const [body] = parts(patch)
      expect(body.solid.status()).toBe("NoError")
      for (const z of [6, 10, 15, 19.9, 21.5, 23, 24.7]) {
        const loops = use(body.solid.slice(z), (c) => c.toPolygons())
        expect(loops).toHaveLength(1)
      }
      expect(use(body.solid.slice(5.3), (c) => c.toPolygons().length)).toBe(1)
    }
  })

  it("walls are two passes (1.2) and the magic slice cuts the front wall, 0.001 wide", () => {
    const [body] = parts()
    expect(material(body.solid, 12, 30, -20.75, 31, -20.75 + 1.2 - 0.01)).toBeCloseTo(1.19, 3)
    expect(material(body.solid, 12, 30, -20.75 + 1.21, 31, -15)).toBeCloseTo(0, 6)
    const xs = 0
    expect(material(body.solid, 12, xs - 0.0004, -21, xs + 0.0004, -19)).toBeCloseTo(0, 9)
    expect(material(body.solid, 12, xs - 0.01, -21, xs + 0.01, -19)).toBeGreaterThan(0.02)
    expect(material(body.solid, 5.5, xs - 0.0004, -21, xs + 0.0004, -19)).toBeGreaterThan(0)
  })

  it("dividers follow the layout: 1.2 bars held at the front in even layers and at the back in odd ones, 0.1 clear at the other end", () => {
    const p = { ...DEFAULT_BIN, ...VASE }
    const ctx = cavityContext(p)
    const layout = splitLeaf(LEAF, [], "x", 10, ctx)
    const [body] = parts({ layout })
    const [w] = walls(layout, ctx)
    expect(w.pos).toBeCloseTo(10, 9)
    // Inner faces at y = ±(20.75 − 1.2) = ±19.55; layer k spans 5.8 + 0.35·[k, k + 1].
    const face = 20.75 - 1.2
    const mid = (k: number) => 5.8 + (k + 0.5) * 0.35
    expect(material(body.solid, mid(16), 10 - 0.59, -10, 10 + 0.59, 10)).toBeCloseTo(1.18 * 20, 3)
    expect(material(body.solid, mid(16), 10 + 0.61, -10, 11, 10)).toBeCloseTo(0, 6)
    for (const [k, held, free] of [
      [16, -1, 1],
      [17, 1, -1],
      [0, -1, 1],
      [1, 1, -1],
    ] as const) {
      // Held end: the 1 × 0.1 probe across the inner face is all wall and bar. Free end: 0.1 of air before the wall.
      const heldBand = held < 0 ? [-face - 0.05, -face + 0.05] : [face - 0.05, face + 0.05]
      expect(material(body.solid, mid(k), 9.5, heldBand[0], 10.5, heldBand[1]), `layer ${k} held`).toBeCloseTo(0.1, 6)
      const gap = free > 0 ? [face - 0.1 + 0.001, face - 0.001] : [-face + 0.001, -face + 0.1 - 0.001]
      expect(material(body.solid, mid(k), 9.5, gap[0], 10.5, gap[1]), `layer ${k} free`).toBeCloseTo(0, 6)
    }
    const [bar] = vaseBars({ ...p, layout })
    expect(bar.held.from[1]).toBeCloseTo(face - 0.1 - 1.05, 6)
    expect(bar.held.to[0]).toBeCloseTo(-face + 0.1 + 1.05, 6)
    // At z = 20.6 (layer 42, even: held at the front) the support chamfer puts the inner face at inset
    // 1.2 + (20.6 − 19.6) = 2.2, y = 18.55; the free end stays 0.1 short of it.
    expect(Math.floor((20.6 - 5.8) / 0.35)).toBe(42)
    expect(material(body.solid, 20.6, 9.5, 18.55 - 0.1 + 0.001, 10.5, 18.55 - 0.001)).toBeCloseTo(0, 6)
    // Every layer but the last closes one window at the free end under the next layer: (20.65 − 5.8) / 0.35 → 43 layers.
    expect(body.solid.genus()).toBe(42)
  })

  it("inserts are the spec feet, flush under the body and seated in a baseplate", () => {
    expect(vaseInsertFeet({ ...DEFAULT_BIN, cellsX: 3, cellsY: 3, vaseInserts: "corners" })).toHaveLength(4)
    expect(vaseInsertFeet({ ...DEFAULT_BIN, cellsX: 3, cellsY: 3, vaseInserts: "all" })).toHaveLength(9)
    // edges = first or last column or row; auto = corners plus even 0-based column and row.
    const pick = (cellsX: number, cellsY: number, vaseInserts: BinParams["vaseInserts"], footDivision = 1) =>
      vaseInsertFeet({ ...DEFAULT_BIN, cellsX, cellsY, vaseInserts, footDivision }).map(([x, y]) => `${x / 42 + (cellsX - 1) / 2},${y / 42 + (cellsY - 1) / 2}`)
    expect(pick(4, 4, "edges")).toHaveLength(12)
    expect(pick(4, 4, "edges")).not.toContain("1,1")
    expect(pick(4, 4, "auto").sort()).toEqual(["0,0", "0,2", "0,3", "2,0", "2,2", "3,0", "3,3"])
    expect(pick(4, 2, "auto").sort()).toEqual(["0,0", "0,1", "2,0", "3,0", "3,1"])
    expect(pick(3, 3, "auto").sort()).toEqual(["0,0", "0,2", "2,0", "2,2"])
    // ½ feet: a 4 × 4 grid of 21 mm feet, 12 on its edges.
    expect(pick(2, 2, "edges", 2)).toHaveLength(12)
    const ps = parts({ cellsX: 1, holes: "magnet" })
    const [body, insert] = ps
    // Foot sections 35.6 / 37.2 / 41.5 (spec).
    for (const [z, w] of [
      [0.001, 35.6 + 0.002],
      [1.5, 37.2],
      [4.75 - 0.001, 41.5 - 0.002],
    ] as const) {
      const b = use(insert.solid.slice(z), (c) => c.bounds())
      expect(b.max[0] - b.min[0]).toBeCloseTo(w, 3)
    }
    expect(insert.solid.boundingBox().max[2]).toBeCloseTo(4.75, 6)
    const touching = body.solid.intersect(insert.solid)
    expect(touching.volume()).toBeLessThan(1e-6)
    touching.delete()
    const plate = buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION)
    owned.push(plate)
    const seated = plate.intersect(insert.solid)
    expect(seated.volume()).toBeLessThan(1e-3)
    seated.delete()
    // 1 outline + 4 magnet holes.
    expect(use(insert.solid.slice(1), (c) => c.toPolygons().length)).toBe(5)
  })

  it("exports the body and the inserts as named objects in one 3MF, with valid topology", () => {
    const ps = parts({ cellsX: 2, cellsY: 2, vaseInserts: "corners" })
    const named = ps.map((p) => {
      const { mesh, warning } = exportMesh(p.solid, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(warning).toBeUndefined()
      return { name: p.name, mesh, transform: p.transform }
    })
    const pkg = readThreeMf(toThreeMf(named))
    expect(pkg.objects.map((o) => o.name)).toEqual(["corpo (modo vaso)", "pé 1", "pé 2", "pé 3", "pé 4"])
    expect(pkg.items.map((i) => i.name)).toEqual(["corpo (modo vaso)", "pé 1", "pé 2", "pé 3", "pé 4"])
    for (const o of pkg.objects) expect(duplicateVertices(o.mesh), o.name).toBe(0)
    const items = Array.from(pkg.model.getElementsByTagNameNS(CORE_NS, "item"))
    expect(items).toHaveLength(5)
    // Body on the plate: z − 4.75.
    expect(items[0].getAttribute("transform")).toBe("1 0 0 0 1 0 0 0 1 0 0 -4.75")
    for (const it of items.slice(1)) expect(it.getAttribute("transform")).toMatch(/^1 0 0 0 1 0 0 0 1 /)
  })

  it("validation", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, ...VASE, ...patch })
    expect(errs({})).toEqual([])
    expect(errs({ solid: true })).not.toHaveLength(0)
    expect(errs({ holes: "magnet" })).toEqual([])
    expect(errs({ holes: "screw" })).not.toHaveLength(0) // 6 mm through the 4.75 foot
    expect(errs({ vaseExtrusionWidth: 0 })).not.toHaveLength(0)
    expect(errs({ vaseBottomLayers: 1.5 })).not.toHaveLength(0)
    expect(() => buildBin(wasm, { ...DEFAULT_BIN, ...VASE }, EXPORT_RESOLUTION)).toThrow(/buildBinParts/)
  })
})

describe("vase slit, activation and hole depths", () => {
  it("visible slit: wider than 2 × the slicers' default gap closing (0.049)", () => {
    expect(DEFAULT_SLICER_GAP_CLOSING_RADIUS).toBe(0.049)
    expect(DEFAULT_VASE_VISIBLE_SLIT_WIDTH).toBeGreaterThan(2 * 0.049)
    const [body] = parts({ vaseSlit: "visible" })
    const xs = 0
    expect(material(body.solid, 12, xs - 0.049, -21, xs + 0.049, -19)).toBeCloseTo(0, 9)
    expect(material(body.solid, 12, xs - 0.06, -21, xs + 0.06, -19)).toBeGreaterThan(0)
    expect(use(body.solid.slice(12), (c) => c.toPolygons().length)).toBe(1)
    const errs = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, ...VASE, vaseSlit: "visible", ...patch })
    expect(errs({})).toEqual([])
    expect(errs({ vaseVisibleSlitWidth: 0.098 })).not.toHaveLength(0) // 2 × 0.049
    expect(errs({ vaseVisibleSlitWidth: 0.0981 })).toEqual([])
    expect(errs({ vaseDividerGap: 0.09 })).toEqual([])
    expect(errs({ vaseDividerGap: 0.09, layout: splitLeaf(LEAF, [], "x", 0, cavityContext({ ...DEFAULT_BIN, ...VASE })) })).not.toHaveLength(0)
    expect(errs({ vaseSlit: "huge" as never })).not.toHaveLength(0)
    expect(binParamErrors({ ...DEFAULT_BIN, ...VASE, vaseDividerGap: 0.09 })).toEqual([])
  })

  it("turning vase mode on from solid is one patch (the confirmation lists it: src/tools/gridfinity/core/project/modes.ts)", () => {
    const on = applyPatch({ kind: "bin", params: { ...DEFAULT_BIN, solid: true } }, vaseActivation({ ...DEFAULT_BIN, solid: true }).patch).params as BinParams
    expect(on).toMatchObject({ vaseMode: true, solid: false })
    expect(binParamErrors(on)).toEqual([])
  })

  it("every active hole depth must be finite, > 0 and inside its limit", () => {
    const vase = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, ...VASE, holes: "magnet+screw", ...patch })
    expect(vase({ magnetDepth: 2.4, screwDepth: 4.7 })).toEqual([])
    expect(vase({ magnetDepth: -1, screwDepth: 2 })).not.toHaveLength(0)
    expect(vase({ magnetDepth: 2, screwDepth: -1 })).not.toHaveLength(0)
    expect(vase({ magnetDepth: 2, screwDepth: 4.75 })).not.toHaveLength(0)
    expect(vase({ magnetDepth: Number.NaN, screwDepth: 2 })).not.toHaveLength(0)
    const regular = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, holes: "magnet+screw", ...patch })
    expect(regular({})).toEqual([])
    expect(regular({ magnetDepth: -1, screwDepth: 2 })).not.toHaveLength(0)
    expect(regular({ magnetDepth: 2, screwDepth: -1 })).not.toHaveLength(0)
    expect(regular({ screwDepth: 7 })).not.toHaveLength(0)
  })
})

describe("a full-height divider against the rim (vase sweep seed 73, case 248)", () => {
  // 1 × 2 × 2, no lip, 0.45 extrusion, a bar at x = 0 up to the rim at 14, its cap meeting the front rim.
  const base: BinParams = {
    ...DEFAULT_BIN,
    ...VASE,
    cellsX: 1,
    cellsY: 2,
    heightUnits: 2,
    lip: false,
    vaseExtrusionWidth: 0.45,
    wallCutouts: { ...DEFAULT_BIN.wallCutouts, back: { ...DEFAULT_WALL_CUTOUT, enabled: true } },
  }
  const p: BinParams = { ...base, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(base)) }

  it("is accepted and builds one genus-0 body in the spec envelope, one contour per layer through the cut and the bar", () => {
    expect(analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    const [body] = parts(p)
    expect(body.solid.status()).toBe("NoError")
    expect(body.solid.genus()).toBe(0)
    // Spec: 41.5 × (2 × 42 − 0.5) = 83.5; body from 4.75 to 2 × 7 = 14.
    const box = body.solid.boundingBox()
    for (const [got, want] of [
      [box.min, [-20.75, -41.75, 4.75]],
      [box.max, [20.75, 41.75, 14]],
    ])
      want.forEach((v, i) => expect(got[i]).toBeCloseTo(v, 6))
    // Floor top 4.75 + 3 × 0.35 = 5.8.
    expect(() => checkVaseContour(body.solid, p)).not.toThrow()
    // 13.99: where the bar's cap meets the front rim. Bar 0.9 × 20 mm², front wall 0.9 deep.
    for (const z of [5.803, 10, 13.99]) {
      expect(use(body.solid.slice(z), (c) => c.numContour()), `z=${z}`).toBe(1)
      expect(material(body.solid, z, -1, -10, 1, 10), `z=${z}`).toBeCloseTo(0.9 * 20, 6)
      expect(material(body.solid, z, -10, -41.75, 10, -41.75 + 0.9), `z=${z}`).toBeCloseTo(20 * 0.9, 6)
    }
  })

  it.each(["preview", "export"] as const)("%s: the worker's body mesh is watertight and free of self-intersections", (quality) => {
    // The preview skips the triangle–triangle test, so run it here.
    const built = buildPart(wasm, planJobs({ kind: "bin", params: p }, quality, 1).jobs[0]).parts
    const body = built.find((part) => part.key === "body")!
    expect(isClosedManifold(body.mesh)).toBe(true)
    expect(() => certifySurface(body.mesh, undefined, undefined, true)).not.toThrow()
  })
})

describe("reinforced lip (vasePinch)", () => {
  // 2 × 1 × 3, wall 1.2. Lip (spec): the inner face leaves the wall at 21 − (2.6 − 1.2) = 19.6, reaches inset 2.6 at
  // 21, 1.9 at 21.7, stays 1.9 to 23.5, and the truncated tip is 0.65 in at the top.
  const front = -20.75
  const sheet = (m: Manifold, z: number) => material(m, z, 9.9, front, 10.1, front + 5) / 0.2

  it("the lip is one sheet of two lines: the outer face follows the inner one at 1.2", () => {
    const [on] = parts()
    const [off] = parts({ vasePinch: false })
    for (const [z, inner] of [
      [20.5, 2.1],
      [21, 2.6],
      [22.5, 1.9],
    ] as const) {
      expect(sheet(off.solid, z), `off ${z}`).toBeCloseTo(inner, 3)
      expect(sheet(on.solid, z), `on ${z}`).toBeCloseTo(1.2, 3)
      // The outer face moves in by inner − 1.2.
      expect(material(on.solid, z, 9.9, front, 10.1, front + inner - 1.2 - 0.001), `outer ${z}`).toBeCloseTo(0, 6)
    }
    // Below the support chamfer and at the tip the wall is ≤ 1.2 already: nothing changes, the rim keeps its full width.
    expect(sheet(on.solid, 15)).toBeCloseTo(1.2, 3)
    expect(material(on.solid, 24.6, 9.9, front, 10.1, front + 0.05)).toBeCloseTo(0.01, 6)
    expect(use(on.solid.slice(24.6), (c) => c.bounds().min[1])).toBeCloseTo(front, 6)
  })

  it("the inner face is the same with and without it", () => {
    const [on] = parts()
    const [off] = parts({ vasePinch: false })
    // Inside inset 1.4 (the deepest pinch) the two bodies agree.
    const inner = roundedPrism(wasm, 83.5 - 2.8, 41.5 - 2.8, 3.75 - 1.4, 4, 26, EXPORT_RESOLUTION)
    owned.push(inner)
    const a = on.solid.intersect(inner)
    const b = off.solid.intersect(inner)
    const x = a.subtract(b)
    const y = b.subtract(a)
    owned.push(a, b, x, y)
    expect(x.volume() + y.volume()).toBeLessThan(1e-6)
  })

  it("a stacked bin seats in it and a 0.3 mm shift collides", () => {
    const [on] = parts()
    const upper = regular({ cellsX: 1, heightUnits: 2 })
    // Seated foot on a 3-unit lip: 21 − 0.35 (bin.test.ts); centre of the right cell x = 21.
    for (const [dx, collides] of [
      [0, false],
      [0.3, true],
    ] as const) {
      const placed = upper.translate([21 + dx, 0, 21 - 0.35])
      const hit = on.solid.intersect(placed)
      owned.push(placed, hit)
      expect(hit.volume() > 1e-3, `dx ${dx}`).toBe(collides)
    }
  })

  it("one outline per layer with every lip style", () => {
    const layout = splitLeaf(LEAF, [], "x", 0, cavityContext({ ...DEFAULT_BIN, ...VASE }))
    for (const patch of [
      {},
      { lipStyle: "minimum" as const },
      { lipStyle: "reduced" as const },
      { lipTop: "rounded" as const },
      { lipNotches: true },
      { lip: false },
      { layout },
    ]) {
      const p: BinParams = { ...DEFAULT_BIN, ...VASE, ...patch }
      expect(binParamErrors(p)).toEqual([])
      const [body] = parts(patch)
      expect(body.solid.status()).toBe("NoError")
      expect(() => checkVaseContour(body.solid, p, body.vaseIds), JSON.stringify(patch)).not.toThrow()
    }
  })

  it("does nothing without a lip", () => {
    expect(vasePinchZone(wasm, { ...DEFAULT_BIN, ...VASE, lip: false }, EXPORT_RESOLUTION)).toBeNull()
  })
})

describe("the contour check with alternating bars", () => {
  const ctx = cavityContext({ ...DEFAULT_BIN, ...VASE })
  const p: BinParams = { ...DEFAULT_BIN, ...VASE, layout: splitLeaf(LEAF, [], "x", 10, ctx) }

  it("checks a few sections per run of identical layers, not every layer", () => {
    const [body] = parts(p)
    const every = vaseSectionHeights(p, vertexHeights(body.solid))
    const few = vaseContourHeights(body.solid, p, body.vaseIds)
    // 43 layers from 5.8 to 20.65, each with its own vertex height.
    expect(every.length).toBeGreaterThan(43)
    expect(few.length).toBeLessThan(43 / 2)
    expect(() => checkVaseContour(body.solid, p, body.vaseIds)).not.toThrow()
  })

  it("catches a bar left loose at both ends in every odd layer", () => {
    const { Manifold } = wasm
    const res = EXPORT_RESOLUTION
    const sc: Manifold[] = []
    const own = <T extends Manifold>(m: T): T => (sc.push(m), m)
    try {
      const shell = own(own(own(binBody(wasm, p, res)).intersect(own(vasePinchZone(wasm, p, res)!))).asOriginal())
      const open = [...openSpaceSolids(wasm, vaseBodyParams(p), res), vaseSlitCutter(wasm, p)].map(own)
      const cut0 = own(Manifold.union(open))
      const bars = own(vaseDividerBars(wasm, p, res)!)
      const [bar] = vaseBars(p)
      // The held (back) end of every odd layer below the support chamfer (19.6, an event), from the free end's stop
      // into the wall: 5.8 + 0.35·[k, k + 1] for k = 1, 3, …, 37. Only the parity samples inside that run see it.
      const cuts = Array.from({ length: 19 }, (_, i) => 2 * i + 1).map((k) =>
        own(own(Manifold.cube([2, bar.held.to[1] - bar.held.from[1], 0.35])).translate([9, bar.held.from[1], 5.8 + k * 0.35]))
      )
      const broken = own(own(bars.subtract(own(Manifold.union(cuts)))).asOriginal())
      const body = own(shell.subtract(own(cut0.subtract(broken))))
      const ids = { shell: shell.originalID(), bars: broken.originalID() }
      // The breaks are bar triangles too, so the check still samples sparsely: 43 layers, fewer sections.
      expect(vaseContourHeights(body, p, ids).length).toBeLessThan(43 / 2)
      expect(thrown(() => checkVaseContour(body, p, ids))).toMatch(/2 contornos/)
    } finally {
      for (const m of sc) m.delete()
    }
  })
})

describe("bar validation with alternating ends", () => {
  const ctx = cavityContext({ ...DEFAULT_BIN, ...VASE })
  const centre: BinParams = { ...DEFAULT_BIN, ...VASE, layout: splitLeaf(LEAF, [], "x", 0, ctx) }

  it("refuses a gap that leaves no stretch shared by the layers", () => {
    // y ±19.55 less the support-chamfer retreat 1.05 at both ends (spec), halved: 18.5.
    expect(binParamErrors({ ...centre, vaseDividerGap: 18.49 })).toEqual([])
    expect(binParamErrors({ ...centre, vaseDividerGap: 18.5 })).toEqual([
      "A folga de 18,5 mm nas duas pontas deixa a divisória 1 sem trecho comum entre as camadas (as pontas se alternam a cada camada). Reduza para menos de 18,5 mm ou desative o modo vaso.",
    ])
  })

  it("refuses more alternating blocks than keep the preview near 500 ms (limit 2300 / (1 + layers / 667))", () => {
    // One divider, 2 × 1 × 3: layers = ceil((20.65 − 4.75 − 3h) / h).
    // h = 0,02: 792 layers, limit floor(2300 / (1 + 792 / 667)) = 1051, accepted.
    expect(binParamErrors({ ...centre, vaseLayerHeight: 0.02 })).toEqual([])
    // h = 0,015: 1057 layers, limit floor(2300 / (1 + 1057 / 667)) = 889.
    expect(binParamErrors({ ...centre, vaseLayerHeight: 0.015 })).toEqual([
      "Divisórias demais para a altura de camada: 1057 blocos alternados (limite 889 com 1057 camadas). Aumente a altura da camada ou use menos divisórias.",
    ])
    // 4 × 4, grid 4 × 4 (15 dividers), h 0,35: 7 units = 123 layers, 1845 blocks, limit 1941 (the bench edit);
    // 8 units = 143 layers, 2145 blocks, limit 1893.
    const grid = (heightUnits: number): BinParams => {
      const p: BinParams = { ...DEFAULT_BIN, ...VASE, cellsX: 4, cellsY: 4, heightUnits }
      const c = cavityContext(p)
      let layout = splitEqual(withIds(LEAF), [], "x", 4, c)
      for (let i = 0; i < 4; i++) layout = splitEqual(layout, [i], "y", 4, c)
      return { ...p, layout }
    }
    expect(binParamErrors(grid(7))).toEqual([])
    expect(binParamErrors(grid(8)).join(" ")).toMatch(/2145 blocos alternados \(limite 1893 com 143 camadas\)/)
    expect(binParamErrors({ ...DEFAULT_BIN, ...VASE, vaseLayerHeight: 0.001 })).toEqual([])
  })
})
