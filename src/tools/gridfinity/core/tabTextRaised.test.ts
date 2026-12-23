import { messageText } from "@/i18n/testing"
import { message } from "@/shared/message"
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
  buildBin,
  buildSlidingLid,
  cavityContext,
  seatedFootZOnBin,
  verifiedReliefs,
  type BinParams,
} from "./bin"
import { LEAF, compartments, splitLeaf, withIds } from "./layout"
import type { Rect } from "./layout"
import type { TabTextIssue, TabTextPlan } from "./tabText"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))
// A placeholder: verifiedReliefs replaces the message of every issue it touches.
const NONE = message("gridfinity.rules.bin.tabText.font")

// 2×1×3 bin (spec): tab top 21 − 0.35 = 20.65; tab depth 15.85 → front face y = 3.95;
// support 36°, front edge 1.2; minimum wall 0.9. Raised 0.4:
// pocket from 20.25 up. Pocket gap 0.45 (one perimeter). Sliding lid: tab top 18.3, pocket floor 17.9.
const Z_TOP = 20.65
const RELIEF = 0.4
const Y_FACE = 3.95
const LID_TOP = 18.3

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

const bin = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, tabStyle: "full", tabTextMode: "raised", ...patch })
const build = (p: BinParams, res: Resolution = EXPORT_RESOLUTION) => own(buildBin(wasm, p, res))
const blank = (p: BinParams): BinParams => ({ ...p, tabText: "", tabTextOverrides: {} })
const slice = (m: Manifold, z: number) => own(m.slice(z))
/** Slices of equal solids differ by float slivers, < 1e-6 mm². */
const minus = (a: CrossSection, b: CrossSection) => own(a.subtract(b)).area()
function rectCs(r: Rect): CrossSection {
  const sq = own(wasm.CrossSection.square([r.x1 - r.x0, r.y1 - r.y0]))
  return own(sq.translate([r.x0, r.y0]))
}
function prism(r: Rect, z0: number, z1: number): Manifold {
  const c = own(wasm.Manifold.cube([r.x1 - r.x0, r.y1 - r.y0, z1 - z0]))
  return own(c.translate([r.x0, r.y0, z0]))
}
/** 1e-6 larger all round: the kernel's rounding on its faces. */
const pocketBox = (r: Rect, z0: number, z1: number) => prism({ x0: r.x0 - 1e-6, x1: r.x1 + 1e-6, y0: r.y0 - 1e-6, y1: r.y1 + 1e-6 }, z0 - 1e-6, z1 + 1e-6)

describe("raised tab text: model", () => {
  it("engraved by default; raised keeps its own 0.4, the engraving its 0.3", () => {
    expect(DEFAULT_BIN.tabTextMode).toBe("engraved")
    expect(DEFAULT_BIN.tabTextRelief).toBe(0.4)
    expect(DEFAULT_BIN.tabTextDepth).toBe(0.3)
    const [label] = binTabText(bin({ tabText: "Parafusos" })).labels
    expect(label.mode).toBe("raised")
    expect(label.depth).toBe(0.4)
    const { box } = label.block
    const hw = Math.max(-box.x0, box.x1) + 0.45
    const hh = Math.max(-box.y0, box.y1) + 0.45
    expect(label.pocket!.x0).toBeCloseTo(label.centre[0] - hw, 9)
    expect(label.pocket!.y1).toBeCloseTo(label.centre[1] + hh, 9)
    const [eng] = binTabText({ ...bin({ tabText: "Parafusos" }), tabTextMode: "engraved" }).labels
    expect(eng.pocket).toBeNull()
    expect(eng.depth).toBe(0.3)
  })
})

describe("raised tab text: the pocket gap", () => {
  it("0.45 by default (one extrusion width for a 0.4 nozzle); the pocket is the ink box grown by it", () => {
    expect(DEFAULT_BIN.tabTextReliefGap).toBe(0.45)
    for (const gap of [0, 0.2, 1]) {
      const [label] = binTabText(bin({ tabText: "M3", tabTextSize: 4, tabTextReliefGap: gap })).labels
      const { box } = label.block
      expect(label.gap).toBe(gap)
      expect(label.pocket!.x1 - label.centre[0], `gap ${gap}`).toBeCloseTo(Math.max(-box.x0, box.x1) + gap, 9)
      expect(label.pocket!.y1 - label.centre[1], `gap ${gap}`).toBeCloseTo(Math.max(-box.y0, box.y1) + gap, 9)
    }
    expect(binTabText(bin({ tabText: "M3", tabTextMode: "engraved", tabTextReliefGap: 1 })).labels[0].gap).toBe(0)
  })

  it("the solid follows it: a 0.2 gap cuts only the pocket 0.2 round the ink, from 20.25 to 20.65", () => {
    const p = bin({ tabText: "M3", tabTextSize: 4, tabTextReliefGap: 0.2 })
    const [label] = binTabText(p).labels
    const plain = build(blank(p))
    const m = build(p)
    const cut = own(plain.subtract(m))
    expect(own(cut.subtract(pocketBox(label.pocket!, Z_TOP - RELIEF, Z_TOP))).volume()).toBeLessThan(1e-9)
    const wide = own(plain.subtract(build({ ...p, tabTextReliefGap: 0.45 })))
    const w = label.pocket!.x1 - label.pocket!.x0
    const h = label.pocket!.y1 - label.pocket!.y0
    expect(wide.volume() - cut.volume()).toBeCloseTo(((w + 0.5) * (h + 0.5) - w * h) * RELIEF, 3)
  })

  it("validation: finite and ≥ 0, in raised mode only", () => {
    const msg = "A folga em volta das letras da etiqueta deve ser um número ≥ 0."
    expect(binParamErrors(bin({ tabText: "M3", tabTextReliefGap: -0.1 }))).toEqual([msg])
    expect(binParamErrors(bin({ tabText: "M3", tabTextReliefGap: Number.NaN }))).toEqual([msg])
    expect(binParamErrors(bin({ tabText: "M3", tabTextReliefGap: 0 }))).toEqual([])
    expect(binParamErrors(bin({ tabText: "M3", tabTextMode: "engraved", tabTextReliefGap: -1 }))).toEqual([])
    expect(binChecks(bin({ tabText: "M3", tabTextReliefGap: -1 }))[0].fields).toEqual(["tabTextReliefGap"])
  })
})

describe("raised tab text on the real solid", () => {
  it("3U stack: a pocket from 20.25, the letters standing to 20.65, nothing changed above or below", () => {
    const p = bin({ tabText: "Parafusos" })
    const [label] = binTabText(p).labels
    const pocket = label.pocket!
    // Lip inner edge at 18.15.
    expect(pocket.y0).toBeGreaterThan(Y_FACE + 0.9 - 1e-6)
    expect(pocket.y1).toBeLessThan(18.15 - 0.9 + 1e-6)
    const plain = build(blank(p))
    const raised = build(p)
    expect(own(raised.subtract(plain)).volume()).toBeLessThan(1e-9)
    const cut = own(plain.subtract(raised))
    expect(own(cut.subtract(pocketBox(pocket, Z_TOP - RELIEF, Z_TOP))).volume()).toBeLessThan(1e-9)
    const box = cut.boundingBox()
    expect(box.min[2]).toBeCloseTo(Z_TOP - RELIEF, 6)
    expect(box.max[2]).toBeCloseTo(Z_TOP, 6)
    const engraved = build({ ...p, tabTextMode: "engraved" })
    expect(binTabText({ ...p, tabTextMode: "engraved" }).labels[0].size).toBe(label.size)
    const glyphs = minus(slice(plain, Z_TOP - 0.15), slice(engraved, Z_TOP - 0.15))
    expect(glyphs).toBeGreaterThan(20)
    const pocketArea = (pocket.x1 - pocket.x0) * (pocket.y1 - pocket.y0)
    expect(minus(slice(plain, 20.15), slice(raised, 20.15))).toBeLessThan(1e-6)
    expect(minus(slice(raised, 20.15), slice(plain, 20.15))).toBeLessThan(1e-6)
    for (const z of [20.45, 20.6]) {
      expect(minus(slice(plain, z), slice(raised, z)), `z ${z}`).toBeCloseTo(pocketArea - glyphs, 3)
      expect(own(slice(raised, z).intersect(rectCs(pocket))).area(), `z ${z}`).toBeCloseTo(glyphs, 3)
    }
    expect(minus(slice(plain, 20.75), slice(raised, 20.75))).toBeLessThan(1e-6)
    expect(minus(slice(raised, 20.75), slice(plain, 20.75))).toBeLessThan(1e-6)
    expect(cut.volume()).toBeCloseTo((pocketArea - glyphs) * RELIEF, 2)
  })

  it("sliding lid: the pocket from 17.9, the letters to 18.3", () => {
    const p = bin({ slidingLid: true, tabText: "Brocas" })
    expect(binParamErrors(p)).toEqual([])
    const [label] = binTabText(p).labels
    expect(label.zTop).toBeCloseTo(LID_TOP, 9)
    const pocket = label.pocket!
    const plain = build(blank(p))
    const raised = build(p)
    const cut = own(plain.subtract(raised))
    expect(own(cut.subtract(pocketBox(pocket, LID_TOP - RELIEF, LID_TOP))).volume()).toBeLessThan(1e-9)
    expect(minus(slice(plain, 17.8), slice(raised, 17.8))).toBeLessThan(1e-6)
    const through = minus(slice(plain, 18.1), slice(raised, 18.1))
    expect(through).toBeGreaterThan(10)
    expect(own(slice(raised, 18.1).intersect(rectCs(pocket))).area()).toBeGreaterThan(10)
    expect(minus(slice(plain, 18.4), slice(raised, 18.4))).toBeLessThan(1e-6)
    expect(own(raised.subtract(plain)).volume()).toBeLessThan(1e-9)
  })

  it("the front edge: the pocket keeps 0.9 to the 36° support, perpendicular; 0.74 is the most", () => {
    // "Ágil" pocket 0.9 from the front face: 1.2 + 0.9 · tan 36° − 0.9 / cos 36° = 0.741.
    const p = bin({ tabText: "Ágil", tabTextRelief: 0.74 })
    expect(binParamErrors(p)).toEqual([])
    expect(binParamErrors({ ...p, tabTextRelief: 0.8 })).toEqual([
      "Compartimento 1: o relevo de 0,8 mm na etiqueta deixaria menos de 0,9 mm de material entre o rebaixo em volta das letras e a borda frontal ou o apoio inclinado da etiqueta. Use até 0,74 mm.",
    ])
    const plain = build(blank(p))
    const m = build(p)
    expect(m.genus()).toBe(plain.genus())
    const box = own(plain.subtract(m)).boundingBox()
    expect(box.min[1]).toBeCloseTo(Y_FACE + 0.9, 2)
    expect(box.min[2]).toBeCloseTo(Z_TOP - 0.74, 6)
    const a = (36 * Math.PI) / 180
    const underside = Z_TOP - 1.2 - (box.min[1] - Y_FACE) * Math.tan(a)
    expect((box.min[2] - underside) * Math.cos(a)).toBeGreaterThan(0.9 - 1e-3)
    const strip = { x0: -45, x1: 45, y0: Y_FACE - 1, y1: Y_FACE + 0.9 - 1e-3 }
    for (const z of [Z_TOP - 0.5, Z_TOP - 0.05]) {
      expect(own(own(slice(plain, z).intersect(rectCs(strip))).subtract(slice(m, z))).area(), `z ${z}`).toBeLessThan(1e-9)
    }
  })

  it("status, genus and the exported mesh at both qualities", () => {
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

  it("a low tab over the foot holes: the pocket keeps 0.9 over them, with the verified maximum", () => {
    // 8.5 − (6.9 + 0.9) = 0.7.
    const p = bin({ heightMode: "external", heightMm: 8.5, lip: false, floorTop: 7, holes: "screw", screwDepth: 6.9, tabAngle: 60, tabText: "M3", tabTextRelief: 1.8 })
    expect(binParamErrors(p)).toEqual(["Compartimento 1: o relevo de 1,8 mm na etiqueta deixaria menos de 0,9 mm sobre um furo do pé (topo em z = 6,9 mm). Use até 0,7 mm."])
    const q = { ...p, tabTextRelief: 0.7 }
    expect(binParamErrors(q)).toEqual([])
    expect(binParamErrors({ ...q, tabTextRelief: 0.71 })).toHaveLength(1)
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const plain = build(blank(q), res)
      const m = build(q, res)
      expect(m.genus(), `@${res.arcStepDeg}`).toBe(plain.genus())
      const cut = own(plain.subtract(m))
      expect(cut.volume()).toBeGreaterThan(1)
      expect(own(cut.trimByPlane([0, 0, -1], -(7.8 - 1e-6))).volume(), `@${res.arcStepDeg}`).toBeLessThan(1e-9)
    }
  })

  it("an obstacle below the old top: lite-floor bosses inside the recess band move the pocket off them", () => {
    // Back tab tops at 7 + 1.3 = 8.3; region y ∈ [−15.55, −1.5]. Bosses (liteWall 0.6) rise to 6.9 + 1.2 = 8.1, above
    // the pocket floor 7.9, r 2.1 at y = −8 (spec): y ∈ [−10.1, −5.9]; the pocket stays 0.9 off, centred at
    // (−15.55 − 11) / 2 = −13.275 (engraved: the whole region, −8.525).
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const p = bin({ cellsX: 2, cellsY: 2, layout, floorStyle: "lite", liteWall: 0.6, holes: "screw", screwDepth: 6.9, dividerLowered: true, dividerHeight: 1.3, tabSide: "back", tabAngle: 60, tabText: "MMMMMMMM" })
    expect(binParamErrors(p)).toEqual([])
    const low = binTabText(p).labels.find((l) => l.zTop < 20)!
    expect(low.centre[1]).toBeCloseTo(-13.275, 6)
    expect(low.pocket!.y1).toBeCloseTo(-11, 5)
    expect(binTabText({ ...p, tabTextMode: "engraved" }).labels.find((l) => l.zTop < 20)!.centre[1]).toBeCloseTo(-8.525, 6)
    expect(binTabText({ ...p, tabTextRelief: 0.15 }).labels.find((l) => l.zTop < 20)!.centre[1]).toBeCloseTo(-8.525, 6)
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const plain = build(blank(p), res)
      const m = build(p, res)
      expect(m.genus(), `@${res.arcStepDeg}`).toBe(plain.genus())
      const cut = own(plain.subtract(m))
      expect(cut.volume()).toBeGreaterThan(1)
      const near = prism({ x0: -45, x1: 45, y0: -11 + 1e-3, y1: -0.6 }, 7, 8.4)
      expect(own(cut.intersect(near)).volume(), `@${res.arcStepDeg}`).toBeLessThan(1e-9)
      const pockets = binTabText(p).labels.map((l) => pocketBox(l.pocket!, l.zTop - RELIEF, l.zTop))
      expect(own(cut.subtract(own(wasm.Manifold.union(pockets)))).volume(), `@${res.arcStepDeg}`).toBeLessThan(1e-9)
    }
  })
})

describe("raised tab text over fillets", () => {
  // Under the tab's flat top the tab is solid down to its support and the pocket keeps 0.9 above it, so what the
  // pocket takes from a fillet is material the tab holds too.
  const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 })
  const halves = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
  const [, back] = compartments(halves, ctx)
  const noFillets = (p: BinParams): BinParams => ({ ...p, floorFillet: 0, dividerFilletMode: "off" })
  const cases: [string, BinParams][] = [
    // Back tab tops at 7 + 8 = 15, the R8 tray fillet rising to 15; 7.8 relief: pocket floor at 7.2.
    [
      "R8 tray, 7.8 high",
      bin({ cellsX: 2, cellsY: 2, layout: halves, dividerLowered: true, dividerHeight: 8, floorFillet: 8, tabSide: "back", tabDepth: 8, tabAngle: 80, tabText: "M3", tabTextSize: 2, tabTextRelief: 7.8, tabTextOverrides: { [back.id]: "" } }),
    ],
    [
      "R8 divider fillets, 0.4 high",
      bin({ cellsX: 2, cellsY: 2, layout: splitLeaf(halves, [0], "x", 0, ctx), dividerLowered: true, dividerHeight: 8, dividerFilletMode: "custom", dividerFilletRadius: 8, tabSide: "back", tabText: "MMMMMMMMMMMMMMMMMMMM" }),
    ],
  ]
  for (const [name, p] of cases) {
    it(`${name}: the cut stays in the planned pocket and leaves the fillets' own material, at both qualities`, () => {
      expect(binParamErrors(p)).toEqual([])
      const labels = binTabText(p).labels
      expect(labels.length).toBeGreaterThan(0)
      expect(binTabText(noFillets(p)).labels.map((l) => l.pocket)).toEqual(labels.map((l) => l.pocket))
      for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
        const at = `@${res.arcStepDeg}`
        const plain = build(blank(p), res)
        const m = build(p, res)
        expect(m.genus(), at).toBe(plain.genus())
        const cut = own(plain.subtract(m))
        expect(cut.volume(), at).toBeGreaterThan(1)
        const pockets = own(wasm.Manifold.union(labels.map((l) => pocketBox(l.pocket!, l.zTop - l.depth, l.zTop))))
        expect(own(cut.subtract(pockets)).volume(), at).toBeLessThan(1e-9)
        const fillets = own(plain.subtract(build(blank(noFillets(p)), res)))
        const filletsRaised = own(m.subtract(build(noFillets(p), res)))
        expect(fillets.volume(), at).toBeGreaterThan(1)
        expect(own(fillets.subtract(filletsRaised)).volume(), at).toBeLessThan(1e-6)
        expect(own(filletsRaised.subtract(fillets)).volume(), at).toBeLessThan(1e-6)
      }
    })
  }
})

describe("raised tab text: mating parts", () => {
  it("a stacked bin seats on the letters without touching them; 0.1 lower collides on the letters", () => {
    const p = bin({ cellsX: 1, tabText: "M3" })
    const [label] = binTabText(p).labels
    const lower = build(p)
    const upper = build({ ...DEFAULT_BIN, cellsX: 1 })
    const seat = seatedFootZOnBin(p)
    expect(seat).toBeCloseTo(Z_TOP, 6)
    expect(own(lower.intersect(own(upper.translate([0, 0, seat])))).volume()).toBeLessThan(1e-3)
    // The pocket floor is 0.4 down, so 0.1 lower still hits only letters.
    const hit = own(lower.intersect(own(upper.translate([0, 0, seat - 0.1]))))
    expect(own(hit.intersect(prism(label.pocket!, Z_TOP - 0.1 - 1e-6, Z_TOP + 1e-6))).volume()).toBeGreaterThan(1e-2)
  })

  it("the sliding lid closes and slides over the letters; 0.1 lower hits them", () => {
    const p = bin({ slidingLid: true, tabText: "Brocas" })
    const [label] = binTabText(p).labels
    const b = build(p)
    const lid = own(buildSlidingLid(wasm, p, EXPORT_RESOLUTION)!)
    for (const s of [0, 5, 10, 20, 30, 40]) expect(own(b.intersect(own(lid.translate([0, -s, 0])))).volume(), `slid ${s}`).toBeLessThan(1e-3)
    const hit = own(b.intersect(own(lid.translate([0, 0, -0.1]))))
    expect(own(hit.intersect(prism(label.pocket!, LID_TOP - 0.1 - 1e-6, LID_TOP + 1e-6))).volume()).toBeGreaterThan(1e-2)
  })
})

describe("raised tab text: validation", () => {
  it("the height must be positive; the inactive mode's value is not checked", () => {
    expect(binParamErrors(bin({ tabText: "M3", tabTextRelief: 0 }))).toEqual(["A altura do relevo da etiqueta deve ser maior que 0."])
    expect(binParamErrors(bin({ tabText: "M3", tabTextRelief: Number.NaN }))).toEqual(["A altura do relevo da etiqueta deve ser maior que 0."])
    expect(binParamErrors(bin({ tabText: "M3", tabTextDepth: 0 }))).toEqual([])
    expect(binParamErrors(bin({ tabText: "M3", tabTextMode: "engraved", tabTextRelief: 0 }))).toEqual([])
    expect(binChecks(bin({ tabText: "M3", tabTextRelief: 0 }))[0].fields).toEqual(["tabTextRelief"])
  })

  it("no relief fits: the message offers the fixes that help instead of a height", () => {
    // Edge 0.3: 0.3 + 0.9 · tan 36° − 0.9 / cos 36° < 0; the letters alone stand 0.45 further back.
    const p = bin({ tabText: "Ágil", tabEdge: 0.3, tabTextSize: 7, tabTextDepth: 0.1 })
    expect(binParamErrors(p)).toEqual([
      "Compartimento 1: o relevo de 0,4 mm na etiqueta deixaria menos de 0,9 mm de material entre o rebaixo em volta das letras e a borda frontal ou o apoio inclinado da etiqueta. Aumente a borda frontal da etiqueta, use letras menores ou o texto “Gravado”.",
    ])
    expect(binParamErrors({ ...p, tabTextMode: "engraved" })).toEqual([])
  })

  it("the thin-stroke warning stays", () => {
    const p = bin({ tabStyle: "left", tabWidth: 12, tabText: "Parafusos sextavados M3" })
    expect(binParamErrors(p)).toEqual([])
    expect(messageText(binAdvisories(p).find((a) => a.rule === "bin.tabText")!.message)).toMatch(/^Compartimento 1: traço das letras da etiqueta ≈/)
  })

  it("two compartments too high: each with its maximum, one value (all) that clears both", () => {
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const [first, second] = compartments(layout, ctx)
    const p = bin({ cellsY: 2, layout, tabText: "Ágil", tabTextOverrides: { [second.id]: "M3" }, tabTextRelief: 2 })
    const checks = binChecks(p)
    expect(checks.map((c) => c.compartments)).toEqual([[first.id], [second.id]])
    const max = checks.map((c) => c.measured!.find((m) => m.key === "max")!.value)
    const all = checks.map((c) => c.measured!.find((m) => m.key === "all")!.value)
    expect(max[0]).toBe(0.74)
    expect(max[1]).toBeGreaterThan(0.74)
    expect(all).toEqual([0.74, 0.74])
    expect(binChecks({ ...p, tabTextRelief: 0.74 })).toEqual([])
    expect(binChecks({ ...p, tabTextRelief: max[1] }).map((c) => c.compartments)).toEqual([[first.id]])
  })

  it("verifiedReliefs: a maximum that fails at itself is lowered until it holds; the least is checked on the whole bin", () => {
    const issue = (id: string, max: number): TabTextIssue => ({ kind: "relief", compartmentId: id, index: id === "a" ? 1 : 2, max, relief: { at: 1, limit: { max, kind: "tab" } }, message: NONE })
    const planAt = (r: number): TabTextPlan => {
      const errors: TabTextIssue[] = []
      const a = r <= 0.5 + 1e-9 ? 0.3 : 0.5
      if (r > a + 1e-6) errors.push(issue("a", a))
      if (r > 0.6 + 1e-6) errors.push(issue("b", 0.6))
      return { labels: [], errors, notes: [] }
    }
    const out = verifiedReliefs(planAt(1).errors, 1, planAt)
    expect(out.map((e) => [e.compartmentId, e.max, e.all])).toEqual([
      ["a", 0.3, 0.3],
      ["b", 0.6, 0.3],
    ])
    expect(messageText(out[0].message)).toBe("Compartimento 1: o relevo de 1 mm na etiqueta deixaria menos de 0,9 mm de material entre o rebaixo em volta das letras e a borda frontal ou o apoio inclinado da etiqueta. Use até 0,3 mm.")
    const missing: TabTextIssue[] = [{ kind: "missing", compartmentId: "a", index: 1, message: NONE }]
    expect(verifiedReliefs(missing, 1, planAt)).toBe(missing)
  })

  it("verifiedReliefs: against the whole plan; a relief that trades its error for a fit error is lowered on", () => {
    // a: too high above 0.5, no fit from 0.5 to 0.3; b: too high above 0.6; c never fits.
    const issue = (id: string, kind: "relief" | "fit", max: number): TabTextIssue =>
      kind === "relief"
        ? { kind, compartmentId: id, index: 1, max, relief: { at: 1, limit: { max, kind: "tab" } }, message: NONE }
        : { kind, compartmentId: id, index: id === "a" ? 1 : 3, max, message: NONE }
    const planAt = (r: number, band = r): TabTextPlan => {
      const errors: TabTextIssue[] = []
      if (r > 0.5 + 1e-6) errors.push(issue("a", "relief", 0.5))
      else if (band > 0.3 + 1e-9) errors.push(issue("a", "fit", 2.2))
      if (r > 0.6 + 1e-6) errors.push(issue("b", "relief", 0.6))
      errors.push(issue("c", "fit", 1.5))
      return { labels: [], errors, notes: [] }
    }
    const out = verifiedReliefs(planAt(1).errors, 1, planAt)
    expect(out.map((e) => [e.kind, e.compartmentId, e.max, e.all])).toEqual([
      ["relief", "a", 0.3, 0.3],
      ["relief", "b", 0.6, 0.3],
      ["fit", "c", 1.5, undefined],
    ])
    expect(planAt(0.3).errors.map((e) => e.compartmentId)).toEqual(["c"])
    const [fit, own] = verifiedReliefs(planAt(0.4).errors, 0.4, planAt)
    expect([fit.max, fit.all, fit.reliefMax]).toEqual([2.2, 0.3, 0.3])
    expect(messageText(fit.message)).toBe("Compartimento 1: com o relevo de 0,4 mm o texto não cabe na etiqueta. Encurte o texto, use letras de até 2,2 mm ou um relevo de até 0,3 mm.")
    expect(own.all).toBeUndefined()
  })
})
