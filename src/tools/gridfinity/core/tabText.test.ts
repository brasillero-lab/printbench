import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { loadAllFonts } from "@/shared/text/fonts"
import {
  DEFAULT_BIN,
  binAdvisories,
  binChecks,
  binParamErrors as binParamMessages,
  binTabText,
  binTabs,
  binTextFonts,
  buildBin,
  buildSlidingLid,
  cavityContext,
  pruneCompartmentOverrides,
  seatedFootZOnBin,
  tabTextFor,
  withWallMode,
  type BinParams,
} from "./bin"
import { LEAF, compartments, removeWall, splitEqual, splitLeaf, walls, withIds } from "./layout"
import { largestFreeRect } from "./tabText"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// 2×1×3 bin (spec): cavity x ∈ ±40.8, y ∈ ±19.8; stacked foot rests at 21 − 0.35 = 20.65, the tab top; lip edge
// y = 20.75 − 2.6 = 18.15. Tab front edge y = 19.8 − 15.85 = 3.95. Minimum wall 0.9,
// engraving 0.3: ink in y ∈ [4.85, 17.25], z ∈ [20.35, 20.65].
const Z_TOP = 20.65
const DEPTH = 0.3
const Y_FRONT = 3.95 + 0.9
const Y_BACK = 20.75 - 2.6 - 0.9

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadAllFonts()
})
const owned: { delete(): void }[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends { delete(): void }>(m: T): T => {
  owned.push(m)
  return m
}

const bin = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, tabStyle: "full", ...patch })
const build = (p: BinParams, res: Resolution = EXPORT_RESOLUTION) => own(buildBin(wasm, p, res))
const blank = (p: BinParams): BinParams => ({ ...p, tabText: "", tabTextOverrides: {} })
const engraved = (p: BinParams, res: Resolution = EXPORT_RESOLUTION): Manifold => own(build(blank(p), res).subtract(build(p, res)))
function areaIn(cs: CrossSection, x0: number, y0: number, x1: number, y1: number): number {
  const sq = own(wasm.CrossSection.square([x1 - x0, y1 - y0]))
  const probe = own(sq.translate([x0, y0]))
  return own(cs.intersect(probe)).area()
}

describe("tab text: model", () => {
  it("off by default; 0.3 deep, automatic size, Atkinson", () => {
    expect(DEFAULT_BIN.tabText).toBe("")
    expect(DEFAULT_BIN.tabTextOverrides).toEqual({})
    expect(DEFAULT_BIN.tabTextDepth).toBe(0.3)
    expect(DEFAULT_BIN.tabTextSize).toBe(0)
    expect(DEFAULT_BIN.tabTextFont).toBe("atkinson")
    expect(binTabText(bin({})).labels).toEqual([])
    expect(binTextFonts(bin({}))).toEqual([])
  })

  it("a missing override inherits the default, an empty one suppresses it; text is trimmed", () => {
    const p = { tabText: " Parafusos ", tabTextOverrides: { a: "", b: "M3" } }
    expect(tabTextFor(p, "x")).toBe("Parafusos")
    expect(tabTextFor(p, "a")).toBe("")
    expect(tabTextFor(p, "b")).toBe("M3")
    const ctx = cavityContext(DEFAULT_BIN)
    const layout = splitEqual(withIds(LEAF), [], "x", 3, ctx)
    const [c1, c2, c3] = compartments(layout, ctx)
    const plan = binTabText(bin({ layout, tabText: "Porcas", tabTextOverrides: { [c2.id]: "", [c3.id]: "Arruelas" } }))
    expect(plan.errors).toEqual([])
    expect(plan.labels.map((l) => [l.compartmentId, l.text])).toEqual([
      [c1.id, "Porcas"],
      [c3.id, "Arruelas"],
    ])
  })

  it("dormant without a tab, on a solid bin and in vase mode: no font, no label, no message", () => {
    for (const p of [bin({ tabStyle: "none", tabText: "M3" }), bin({ solid: true, tabText: "M3" }), bin({ vaseMode: true, tabText: "M3" })]) {
      expect(binTextFonts(p)).toEqual([])
      const t = binTabText(p)
      expect([t.labels, t.errors, t.notes]).toEqual([[], [], []])
    }
    expect(binTextFonts(bin({ tabText: "M3", tabTextFont: "barlow-condensed" }))).toEqual(["barlow-condensed"])
  })

  it("overrides of removed compartments are pruned with the layout, and come back with it", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const split = splitLeaf(withIds(LEAF), [], "x", 0, ctx)
    const [, right] = compartments(split, ctx)
    const before = bin({ layout: split, tabTextOverrides: { [right.id]: "Ímãs" } })
    expect(pruneCompartmentOverrides(before)).toBe(before)
    const merged = pruneCompartmentOverrides({ ...before, layout: removeWall(split, [], 0, ctx) })
    expect(merged.tabTextOverrides).toEqual({})
  })
})

describe("tab text: placement on the real solid", () => {
  it("engraves exactly 0.3 below the tab top (20.65) and nothing else", () => {
    const p = bin({ tabText: "Parafusos" })
    const cut = engraved(p)
    const box = cut.boundingBox()
    expect(box.min[2]).toBeCloseTo(Z_TOP - DEPTH, 6)
    expect(box.max[2]).toBeCloseTo(Z_TOP, 6)
    expect(box.min[1]).toBeGreaterThan(Y_FRONT - 1e-6)
    expect(box.max[1]).toBeLessThan(Y_BACK + 1e-6)
    const labelled = build(p)
    expect(own(labelled.subtract(build(blank(p)))).volume()).toBeLessThan(1e-9)
    const a = own(cut.slice(Z_TOP - 0.15)).area()
    expect(a).toBeGreaterThan(20)
    expect(own(cut.slice(Z_TOP - 0.05)).area()).toBeCloseTo(a, 4)
    expect(cut.volume()).toBeCloseTo(a * DEPTH, 2)
    const plain = build(blank(p))
    const below = (m: Manifold) => own(m.slice(Z_TOP - DEPTH - 0.02))
    expect(own(below(plain).subtract(below(labelled))).area()).toBeLessThan(1e-9)
    expect(own(own(plain.slice(Z_TOP - 0.15)).subtract(own(labelled.slice(Z_TOP - 0.15)))).area()).toBeCloseTo(a, 4)
  })

  it("centred on the usable top: the 14.2 mm seen from above, less the wall each side", () => {
    const p = bin({ tabText: "Parafusos" })
    const [label] = binTabText(p).labels
    expect(label.centre[0]).toBeCloseTo(0, 9)
    expect(label.centre[1]).toBeCloseTo((Y_FRONT + Y_BACK) / 2, 9)
    // 12.4 mm of tab depth for the ink.
    expect(Y_BACK - Y_FRONT).toBeCloseTo(12.4, 9)
    expect(label.auto).toBe(true)
    expect(label.size).toBe(10)
  })

  it("every letter, grown by the minimum wall, lies on tab material with open space above it", () => {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      for (const side of ["back", "front", "left", "right"] as const) {
        const p = bin({ cellsX: 2, cellsY: 2, tabSide: side, tabText: "Ímãs Ø6×2", tabTextSize: 0 })
        expect(binParamErrors(p)).toEqual([])
        const plainBin = build(blank(p), res)
        const letters = own(own(own(plainBin.slice(Z_TOP - 0.15)).subtract(own(build(p, res).slice(Z_TOP - 0.15)))).simplify(1e-9))
        expect(letters.area(), `${side} @${res.arcStepDeg}`).toBeGreaterThan(5)
        const grown = own(letters.offset(0.89, "Round", 2, 32))
        expect(own(grown.subtract(own(plainBin.slice(Z_TOP - 0.15)))).area(), `${side} material`).toBeLessThan(1e-6)
        for (const z of [Z_TOP + 0.01, 21, 22, 23, 25]) {
          expect(own(grown.intersect(own(plainBin.slice(z)))).area(), `${side} open at ${z}`).toBeLessThan(1e-6)
        }
      }
    }
  })

  it("reads from above, unmirrored, with the top of the letters towards the mounting wall", () => {
    // "L": quadrant areas in the reading frame are left > right, bottom > top.
    const expectL = (side: "back" | "front" | "left" | "right", left: [number, number, number, number], right: [number, number, number, number], bottom: [number, number, number, number], top: [number, number, number, number]) => {
      const p = bin({ cellsX: 2, cellsY: 2, tabSide: side, tabText: "L" })
      const [label] = binTabText(p).labels
      const cs = own(engraved(p).slice(Z_TOP - 0.15))
      const [cx, cy] = label.centre
      const at = (r: [number, number, number, number]) => areaIn(cs, cx + r[0], cy + r[1], cx + r[2], cy + r[3])
      expect(at(left), `${side} left`).toBeGreaterThan(1.5 * at(right))
      expect(at(bottom), `${side} bottom`).toBeGreaterThan(1.5 * at(top))
    }
    const B = 20
    expectL("back", [-B, -B, 0, B], [0, -B, B, B], [-B, -B, B, 0], [-B, 0, B, B])
    expectL("front", [0, -B, B, B], [-B, -B, 0, B], [-B, 0, B, B], [-B, -B, B, 0])
    expectL("left", [-B, -B, B, 0], [-B, 0, B, B], [0, -B, B, B], [-B, -B, 0, B])
    expectL("right", [-B, 0, B, B], [-B, -B, B, 0], [-B, -B, 0, B], [0, -B, B, B])
  })

  it("glyph counters stay as islands (O, A, B, 8 with their holes)", () => {
    const p = bin({ tabText: "OAB8" })
    const cs = own(engraved(p).slice(Z_TOP - 0.15))
    // 4 outer outlines and 6 holes (O and A one, B and 8 two).
    const polys = cs.toPolygons()
    expect(polys.length).toBe(4 + 6)
    const [label] = binTabText(p).labels
    const o = label.block.glyphs[0]
    const box = o.glyph.getBoundingBox()
    const ox = label.centre[0] + o.x + ((box.x1 + box.x2) / 2) * o.scale
    const oy = label.centre[1] + o.y + ((box.y1 + box.y2) / 2) * o.scale
    const slice = own(build(p).slice(Z_TOP - 0.15))
    expect(areaIn(slice, ox - 0.2, oy - 0.2, ox + 0.2, oy + 0.2)).toBeCloseTo(0.16, 6)
  })

  it("status, genus and the exported mesh: closed, welded, no zero-area triangles", () => {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const p = bin({ tabText: "Ç ã é 0Oo" })
      const m = build(p, res)
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(build(blank(p), res).genus())
      const { mesh } = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(zeroAreaCount(mesh)).toBe(0)
    }
  })
})

describe("tab text: mating parts", () => {
  it("a stacked bin seats on the labelled bin without touching it; 0.1 lower collides", () => {
    const p = bin({ cellsX: 1, tabText: "M3" })
    const lower = build(p)
    const upper = build({ ...DEFAULT_BIN, cellsX: 1 })
    const seat = seatedFootZOnBin(p)
    expect(seat).toBeCloseTo(Z_TOP, 6)
    expect(own(lower.intersect(own(upper.translate([0, 0, seat])))).volume()).toBeLessThan(1e-3)
    expect(own(lower.intersect(own(upper.translate([0, 0, seat - 0.1])))).volume()).toBeGreaterThan(1e-2)
  })

  it("the sliding lid passes over the labelled tabs; the lid 0.1 lower hits them", () => {
    const p = bin({ slidingLid: true, tabText: "Brocas" })
    expect(binParamErrors(p)).toEqual([])
    const b = build(p)
    const lid = own(buildSlidingLid(wasm, p, EXPORT_RESOLUTION)!)
    expect(binTabText(p).labels.length).toBe(1)
    for (const s of [0, 20]) expect(own(b.intersect(own(lid.translate([0, -s, 0])))).volume()).toBeLessThan(1e-3)
    expect(own(b.intersect(own(lid.translate([0, -20, -0.1])))).volume()).toBeGreaterThan(1e-2)
    expect(binParamErrors({ ...p, tabText: "" })).toEqual([])
    // Rails 1.96 from the outer face. "Ágil" (accent and descender) fills the region's depth before the 10 mm cap.
    for (const q of [{ ...p, tabText: "Ágil" }, { ...p, lip: false, tabText: "Ágil" }]) {
      const m = build(q)
      const [label] = binTabText(q).labels
      const cut = own(own(own(build(blank(q)).slice(label.zTop - 0.15)).subtract(own(m.slice(label.zTop - 0.15)))).simplify(1e-9))
      expect(cut.area()).toBeGreaterThan(5)
      const grown = own(cut.offset(0.89, "Round", 2, 32))
      for (const z of [label.zTop + 0.01, 19, 20]) expect(own(grown.intersect(own(m.slice(z)))).area(), `lip ${q.lip} at ${z}`).toBeLessThan(1e-6)
    }
  })
})

describe("tab text: validation", () => {
  it("a fixed size that overflows is an error in that compartment, with the size that fits", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const layout = splitEqual(withIds(LEAF), [], "x", 3, ctx)
    const comps = compartments(layout, ctx)
    const p = bin({ layout, tabText: "M3", tabTextOverrides: { [comps[2].id]: "Parafusos sextavados" }, tabTextSize: 6 })
    const errors = binParamErrors(p)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^Compartimento 3: o texto não cabe na etiqueta\. Encurte o texto ou use até \d+(,\d)? mm\.$/)
    const max = Number(/até (\d+(?:,\d)?) mm/.exec(errors[0])![1].replace(",", "."))
    expect(binParamErrors({ ...p, tabTextSize: max })).toEqual([])
    expect(binParamErrors({ ...p, tabTextSize: max + 0.1 })).toHaveLength(1)
    const auto = binTabText({ ...p, tabTextSize: 0 })
    expect(auto.errors).toEqual([])
    expect(auto.labels[2].size).toBeCloseTo(auto.labels[2].maxSize, 9)
    expect(auto.labels[2].size).toBeLessThan(auto.labels[0].size)
  })

  it("too deep: under 0.9 of material to the sloped support, measured perpendicular to it, is an error in the compartment", () => {
    // Ink 0.9 from the front face: depth ≤ 1.2 + 0.9 · tan 36° − 0.9 / cos 36° = 1.854 − 1.1125 = 0.741.
    expect(binParamErrors(bin({ tabText: "Ágil", tabTextDepth: 0.74 }))).toEqual([])
    const e = binParamErrors(bin({ tabText: "Ágil", tabTextDepth: 0.95 }))
    expect(e).toEqual(["Compartimento 1: gravação de 0,95 mm na etiqueta deixaria menos de 0,9 mm de material entre as letras e a borda frontal ou o apoio inclinado da etiqueta; use até 0,74 mm."])
    // Edge 0.5: 0.5 + 0.654 − 1.1125 = 0.041.
    expect(binParamErrors(bin({ tabText: "Ágil", tabEdge: 0.5 }))[0]).toContain("use até 0,04 mm")
    expect(binParamErrors(bin({ tabText: "M3", tabTextDepth: 0 }))[0]).toContain("maior que 0")
    const p = bin({ tabText: "Ágil", tabTextDepth: 0.74 })
    const box = engraved(p).boundingBox()
    expect(box.min[1]).toBeCloseTo(3.95 + 0.9, 2)
    const u = box.min[1] - 3.95
    const a = (36 * Math.PI) / 180
    const underside = Z_TOP - 1.2 - u * Math.tan(a)
    expect((box.min[2] - underside) * Math.cos(a)).toBeGreaterThan(0.9 - 1e-3)
  })

  it("the depth bound is the fitted ink's: a short line away from the front face goes deeper", () => {
    // "I" 4 mm centred on y ∈ [4.85, 17.25]: ink y ∈ [9.05, 13.05], 5.1 from the front face; support at
    // 20.65 − 0.5 − 5.1 · tan 36° = 16.4447, so 20.65 − 16.4447 − 0.9 / cos 36° = 3.093.
    const q = (depth: number) => bin({ tabText: "I", tabTextSize: 4, tabEdge: 0.5, tabTextDepth: depth })
    expect(binParamErrors(q(0.3))).toEqual([])
    expect(binParamErrors(q(3.5))).toEqual([
      "Compartimento 1: gravação de 3,5 mm na etiqueta deixaria menos de 0,9 mm de material entre as letras e a borda frontal ou o apoio inclinado da etiqueta; use até 3,09 mm.",
    ])
    expect(binParamErrors(q(3.09))).toEqual([])
    expect(binParamErrors(q(3.1))).toHaveLength(1)
    const p = q(3.09)
    const plain = build(blank(p))
    const m = build(p)
    expect(m.genus()).toBe(plain.genus())
    const box = own(plain.subtract(m)).boundingBox()
    expect(box.min[1]).toBeCloseTo(9.05, 4)
    expect(box.max[1]).toBeCloseTo(13.05, 4)
    expect(box.min[2]).toBeCloseTo(Z_TOP - 3.09, 6)
    const a = (36 * Math.PI) / 180
    const underside = Z_TOP - 0.5 - 5.1 * Math.tan(a)
    expect((box.min[2] - underside) * Math.cos(a)).toBeGreaterThan(0.9)
    expect((box.min[2] - underside) * Math.cos(a)).toBeLessThan(0.91)
  })

  it("the engraving stays inside the tab's sloped body: the floor, the feet and the holes are untouched", () => {
    const atMax = (p: BinParams, max: string) => {
      const e = binParamErrors(p)
      expect(e).toHaveLength(1)
      expect(e[0]).toMatch(new RegExp(`^Compartimento 1: gravação de .* na etiqueta .*; use até ${max} mm\\.$`))
      const q = { ...p, tabTextDepth: Number(max.replace(",", ".")) }
      expect(binParamErrors(q)).toEqual([])
      expect(binParamErrors({ ...q, tabTextDepth: q.tabTextDepth + 0.01 })).toHaveLength(1)
      return { e: e[0], q }
    }
    const below = (q: BinParams, z: number) => {
      const plain = build(blank(q))
      const m = build(q)
      expect(m.genus()).toBe(plain.genus())
      const cut = own(plain.subtract(m))
      expect(cut.volume()).toBeGreaterThan(1)
      return own(cut.trimByPlane([0, 0, -1], -z)).volume()
    }

    // 8.5 − (6.9 + 0.9) = 0.7 over the screw holes.
    const holes = atMax(bin({ heightMode: "external", heightMm: 8.5, lip: false, floorTop: 7, holes: "screw", screwDepth: 6.9, tabAngle: 60, tabText: "M3", tabTextDepth: 1.8 }), "0,7")
    expect(holes.e).toContain("deixaria menos de 0,9 mm sobre um furo do pé (topo em z = 6,9 mm)")
    expect(below(holes.q, 7.8 - 1e-6)).toBeLessThan(1e-9)

    // Ink x ∈ ±1.03, holes at x = ±8 and ±34 (r 1.5): only the floor bounds it, 8.5 − 7 = 1.5.
    const away = atMax(bin({ heightMode: "external", heightMm: 8.5, lip: false, floorTop: 7, holes: "screw", screwDepth: 6.9, tabAngle: 60, tabText: "I", tabTextSize: 4, tabTextDepth: 1.8 }), "1,5")
    expect(away.e).toContain("desceria abaixo do piso (z = 7 mm)")
    expect(below(away.q, 7)).toBeLessThan(1e-9)

    // 2 × 2 × 2, floor 12, 80° support: "Ágil" is limited by the steep support first; "M3" stands further back,
    // where the support has met the floor, so the floor limits it: 13.65 − 12 = 1.65.
    const floor = atMax(bin({ cellsX: 2, cellsY: 2, heightUnits: 2, floorTop: 12, tabAngle: 80, tabText: "Ágil", tabTextDepth: 3 }), "1,14")
    expect(floor.e).toContain("entre as letras e a borda frontal ou o apoio inclinado")
    expect(below(floor.q, 12)).toBeLessThan(1e-9)
    const back = atMax(bin({ cellsX: 2, cellsY: 2, heightUnits: 2, floorTop: 12, tabAngle: 80, tabText: "M3", tabTextDepth: 3 }), "1,65")
    expect(back.e).toContain("desceria abaixo do piso (z = 12 mm)")
    // 1e-9 numeric slack under the floor top.
    expect(below(back.q, 12 - 1e-6)).toBeLessThan(1e-9)

    // 89° support meets the floor 12.45 / tan 89° = 0.22 from the front face: solid down to the floor, 20.65 − 7 = 13.65.
    const steep = atMax(bin({ tabAngle: 89, tabText: "M3", tabTextDepth: 30 }), "13,65")
    expect(steep.e).toContain("desceria abaixo do piso (z = 7 mm)")
    expect(below(steep.q, 7 - 1e-6)).toBeLessThan(1e-9)

    // A lite floor is hollow under its top: 13.65 − (12 + 0.9) = 0.75.
    const lite = atMax(bin({ cellsX: 2, cellsY: 2, heightUnits: 2, floorTop: 12, floorStyle: "lite", tabAngle: 80, tabText: "M3", tabTextDepth: 1 }), "0,75")
    expect(lite.e).toContain("deixaria menos de 0,9 mm sobre o piso leve, oco embaixo (piso em z = 12 mm)")
    expect(below(lite.q, 12.9 - 1e-6)).toBeLessThan(1e-9)
  })

  it("a scoop overhanging a tab on a lowered divider keeps its material: nothing removed above the tab top", () => {
    // Front compartment's back tab tops at 7 + 4 = 11; its left scoop rises to 7 + 6.825 = 13.825 over the tab's left end.
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const p = bin({ cellsX: 2, cellsY: 2, layout, dividerLowered: true, dividerHeight: 4, tabSide: "back", scoopStyle: "chamfered", scoopSide: "left", tabText: "MMMMMMMMMMMM" })
    expect(binParamErrors(p)).toEqual([])
    const low = binTabText(p).labels.find((l) => Math.abs(l.zTop - 11) < 1e-6)!
    expect(low).toBeDefined()
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const cut = engraved(p, res)
      // 20.35: the next tab's band.
      const band = own(own(cut.trimByPlane([0, 0, 1], 11)).trimByPlane([0, 0, -1], -20))
      expect(band.volume(), `@${res.arcStepDeg}`).toBeLessThan(1e-9)
      expect(own(own(cut.trimByPlane([0, 0, -1], -11)).trimByPlane([0, 0, 1], 10.7 - 1e-6)).volume()).toBeGreaterThan(5)
    }
  })

  it("the lite floor's bosses rising through a low tab keep their material: nothing removed above the tab top", () => {
    // Back tab tops at 7 + 1.3 = 8.3 over y ∈ [−16.45, −0.6]. Boss = hole + 2 × liteWall up, liteWall around:
    // - screw 6.9 deep, liteWall 1.5: up to 9.9, r 3, at y = −21 + 13 = −8 (spec), so y ∈ [−11, −5]; free strip
    //   0.9 from tab edge and bosses y ∈ [−15.55, −11.9], centred at −13.725;
    // - thumbscrew 5 deep, liteWall 2: up to 5 + 4 = 9 at y = −21.
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const cases: [string, Partial<BinParams>][] = [
      ["screw", { liteWall: 1.5, holes: "screw", screwDepth: 6.9 }],
      ["thumbscrew", { liteWall: 2, thumbscrew: true, thumbscrewDepth: 5 }],
    ]
    for (const [what, patch] of cases) {
      const p = bin({ cellsX: 2, cellsY: 2, layout, floorStyle: "lite", dividerLowered: true, dividerHeight: 1.3, tabSide: "back", tabAngle: 60, tabText: "MMMMMMMM", ...patch })
      expect(binParamErrors(p), what).toEqual([])
      const low = binTabText(p).labels.find((l) => Math.abs(l.zTop - 8.3) < 1e-6)!
      expect(low, what).toBeDefined()
      if (what === "screw") expect(low.centre[1]).toBeCloseTo(-13.725, 6)
      for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
        const plain = build(blank(p), res)
        const m = build(p, res)
        expect(m.genus(), `${what} @${res.arcStepDeg}`).toBe(plain.genus())
        const cut = own(plain.subtract(m))
        // 20.35: the next tab's band.
        const band = own(own(cut.trimByPlane([0, 0, 1], 8.3)).trimByPlane([0, 0, -1], -20))
        expect(band.volume(), `${what} @${res.arcStepDeg}`).toBeLessThan(1e-9)
        expect(own(own(cut.trimByPlane([0, 0, -1], -8.3)).trimByPlane([0, 0, 1], 8 - 1e-6)).volume(), `${what} @${res.arcStepDeg}`).toBeGreaterThan(1)
      }
    }
  })

  it("a magnet+screw site bounds the letters by each cutter's own top, not the deepest one's", () => {
    // Holes at (±13, ±13) (spec): magnet r 3.25, 2.4 deep; screw r 1.5, 6.9 deep. "M3" comes within 0.9 of the
    // magnet disc only: down to the floor, 8.5 − 7 = 1.5.
    const base = { cellsX: 1, heightMode: "external", heightMm: 8.5, lip: false, floorTop: 7, holes: "magnet+screw", magnetDepth: 2.4, screwDepth: 6.9, tabStyle: "right", tabAngle: 60, tabText: "M3" } as const
    const ok = bin({ ...base, tabTextDepth: 1.5 })
    expect(binParamErrors(ok)).toEqual([])
    expect(binParamErrors({ ...ok, tabTextDepth: 1.51 })[0]).toContain("desceria abaixo do piso (z = 7 mm); use até 1,5 mm")
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const plain = build(blank(ok), res)
      const m = build(ok, res)
      expect(m.genus(), `@${res.arcStepDeg}`).toBe(plain.genus())
      const cut = own(plain.subtract(m))
      expect(cut.volume()).toBeGreaterThan(1)
      expect(own(cut.trimByPlane([0, 0, -1], -7 + 1e-6)).volume(), `@${res.arcStepDeg}`).toBeLessThan(1e-9)
    }
    // 8.5 − 6.9 − 0.9 = 0.7.
    expect(binParamErrors(bin({ ...base, tabText: "Ágil", tabTextDepth: 1.5 }))[0]).toContain("sobre um furo do pé (topo em z = 6,9 mm); use até 0,7 mm")
    // 8.5 − 6.2 − 0.9 = 1.4; bridged (one 0.2 layer over the magnet's 6) the same.
    expect(binParamErrors({ ...ok, magnetDepth: 6.2 })[0]).toContain("sobre um furo do pé (topo em z = 6,2 mm); use até 1,4 mm")
    const bridged = { ...ok, magnetDepth: 6, supportlessHoles: true, holeBridgeLayer: 0.2 }
    expect(binParamErrors(bridged)[0]).toContain("sobre um furo do pé (topo em z = 6,2 mm); use até 1,4 mm")
    expect(binParamErrors({ ...bridged, tabTextDepth: 1.4 })).toEqual([])
  })

  it("the underside follows every parameter but the label's own: no stale hole or bottom text across edits", () => {
    const p = bin({ heightMode: "external", heightMm: 8.5, lip: false, floorTop: 7, holes: "screw", screwDepth: 6.9, tabAngle: 60, tabText: "M3", tabTextDepth: 1.8 })
    expect(binParamErrors(p)[0]).toContain("sobre um furo do pé (topo em z = 6,9 mm); use até 0,7 mm")
    expect(binParamErrors({ ...p, holes: "none" })[0]).toContain("desceria abaixo do piso (z = 7 mm); use até 1,5 mm")
    expect(binParamErrors({ ...p, tabText: "M4" })[0]).toContain("use até 0,7 mm")
    expect(binParamErrors({ ...p, screwDepth: 6.5 })[0]).toContain("sobre um furo do pé (topo em z = 6,5 mm); use até 1,1 mm")
  })

  it("the tab regions follow every parameter but the label's own: typing reuses them, a geometry edit re-plans them", () => {
    // Text region y ∈ [−15.55, −1.5]; screw bosses at y = −8, radius 1.5 + liteWall, up to 6.9 + 2 · liteWall:
    // - liteWall 1.5: strip y ∈ [−15.55, −11.9], centred at −13.725;
    // - liteWall 1.2: strip y ∈ [−15.55, −11.6], centred at −13.575;
    // - divider top 10 over the bosses' 9.9, or screws 5 deep (bosses up to 8): whole region, (−15.55 − 1.5) / 2 = −8.525.
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const p = bin({ cellsX: 2, cellsY: 2, layout, floorStyle: "lite", liteWall: 1.5, holes: "screw", screwDepth: 6.9, dividerLowered: true, dividerHeight: 1.3, tabSide: "back", tabAngle: 60, tabText: "MMMMMMMM" })
    const lowY = (q: BinParams) => binTabText(q).labels.find((l) => l.zTop < 20)?.centre[1]
    expect(lowY(p)).toBeCloseTo(-13.725, 6)
    const typed = { ...p, tabText: "MMMMMMMI", tabTextSize: 3, tabTextDepth: 0.2, tabTextFont: "barlow-condensed" as const }
    expect(binParamErrors(typed)).toEqual([])
    expect(lowY(typed)).toBeCloseTo(-13.725, 6)
    expect(lowY({ ...typed, liteWall: 1.2 })).toBeCloseTo(-13.575, 6)
    expect(lowY({ ...typed, dividerHeight: 3 })).toBeCloseTo(-8.525, 6)
    expect(lowY({ ...typed, screwDepth: 5 })).toBeCloseTo(-8.525, 6)
    expect(lowY({ ...typed, holes: "none" })).toBeCloseTo(-8.525, 6)
    expect(lowY({ ...typed, liteWall: 1.2, tabText: "MMMMMMMM" })).toBeCloseTo(-13.575, 6)
    expect(lowY(typed)).toBeCloseTo(-13.725, 6)
  })

  it("the sliding lid's rails, rounded at the back corners, stay the minimum wall from the letters", () => {
    // Without a lip the rails (1.96 in) overhang the tab, rounded at the back corners (3.75 − 1.96).
    const p = bin({ cellsX: 1, lip: false, slidingLid: true, tabDepth: 10.04, tabText: "HHHHH" })
    expect(binParamErrors(p)).toEqual([])
    const [label] = binTabText(p).labels
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const plain = build(blank(p), res)
      const letters = own(own(own(plain.slice(label.zTop - 0.15)).subtract(own(build(p, res).slice(label.zTop - 0.15)))).simplify(1e-9))
      expect(letters.area()).toBeGreaterThan(5)
      const grown = own(letters.offset(0.89, "Round", 2, 32))
      for (const z of [label.zTop + 0.01, 19, 20, 20.9]) expect(own(grown.intersect(own(plain.slice(z)))).area(), `@${res.arcStepDeg} z ${z}`).toBeLessThan(1e-6)
    }
  })

  it("a geometry error is reported before a label text's", () => {
    const both = binChecks(bin({ tabText: "M3 ✓", floorFillet: 100 }))
    expect(both.length).toBeGreaterThan(0)
    expect(both.map((c) => c.rule)).toEqual(both.map(() => "bin.tray"))
    expect(binChecks(bin({ tabText: "M3 ✓" })).map((c) => [c.rule, c.instance.split(":")[0]])).toEqual([["bin.tabText", "missing"]])
  })

  it("a character the font lacks is an error naming it; a thin stroke warns", () => {
    expect(binParamErrors(bin({ tabText: "M3 ✓" }))[0]).toMatch(/^Compartimento 1: a fonte Atkinson Hyperlegible Bold não tem o caractere “✓”/)
    const p = bin({ tabStyle: "left", tabWidth: 12, tabText: "Parafusos sextavados M3" })
    expect(binParamErrors(p)).toEqual([])
    const warn = binAdvisories(p).find((a) => a.rule === "bin.tabText")
    expect(warn?.severity).toBe("warning")
    expect(messageText(warn!.message)).toMatch(/^Compartimento 1: traço das letras da etiqueta ≈/)
  })

  it("tabs the geometry omits say their text does not appear", () => {
    const low = bin({ heightUnits: 1, tabText: "M3" })
    expect(binTabs(low).noRoom).toEqual([1])
    expect(binTabText(low).notes.map((n) => messageText(n.message))).toEqual(["Compartimento 1: etiqueta omitida (sem espaço); o texto “M3” não aparece."])
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const [w] = walls(layout, ctx)
    const p = withWallMode(bin({ cellsY: 2, layout, tabText: "M3" }), w.id, true)
    expect(binTabs(p).onRemovable).toEqual([1])
    expect(messageText(binTabText(p).notes[0].message)).toBe("Compartimento 1: etiqueta omitida (a parede onde ela encosta é removível); o texto “M3” não aparece.")
    expect(messageText(binTabText(p).notes[0].message, "en")).toBe("Compartment 1: label tab left out (the wall it rests against is removable); the text “M3” doesn’t show.")
    expect(binAdvisories(p).filter((a) => a.rule === "bin.tabText").map((a) => a.severity)).toEqual(["warning"])
  })

  it("a tab trimmed by a removable plate keeps the text clear of the plate's slot", () => {
    const base = { cellsX: 2, cellsY: 2 }
    const ctx = cavityContext({ ...DEFAULT_BIN, ...base })
    let layout = splitLeaf(withIds(LEAF), [], "x", 0, ctx)
    layout = splitLeaf(layout, [0], "y", 0, ctx)
    const ws = walls(layout, ctx)
    const plate = ws.find((w) => w.axis === "x")!
    const p = withWallMode(bin({ ...base, layout, tabSide: "back", tabText: "Brocas 3 mm" }), plate.id, true)
    expect(binParamErrors(p)).toEqual([])
    const labels = binTabText(p).labels
    // Plate keep-out 1.5 wide at x = 0.
    expect(labels.length).toBe(3)
    for (const l of labels) expect(Math.abs(l.centre[0]) - (l.block.box.x1 - l.block.box.x0) / 2).toBeGreaterThan(0.75 + 0.9 - 1e-6)
    const material = own(build(blank(p), PREVIEW_RESOLUTION).slice(Z_TOP - 0.15))
    const cut = own(own(material.subtract(own(build(p, PREVIEW_RESOLUTION).slice(Z_TOP - 0.15)))).simplify(1e-9))
    expect(cut.area()).toBeGreaterThan(5)
    expect(own(own(cut.offset(0.89, "Round", 2, 32)).subtract(material)).area()).toBeLessThan(1e-6)
  })

  it("largestFreeRect: the base without obstacles, else the biggest free piece", () => {
    const base = { x0: 0, x1: 10, y0: 0, y1: 4 }
    expect(largestFreeRect(base, [])).toBe(base)
    expect(largestFreeRect(base, [{ x0: 3, x1: 4, y0: -1, y1: 5 }])).toEqual({ x0: 4, x1: 10, y0: 0, y1: 4 })
    expect(largestFreeRect(base, [{ x0: -1, x1: 11, y0: 3, y1: 5 }])).toEqual({ x0: 0, x1: 10, y0: 0, y1: 3 })
  })
})
