import { messageText } from "@/i18n/testing"
import { describe, expect, it } from "vitest"

import { DEFAULT_BIN, binTabs, cavityContext, vaseBars, vaseGapLimit, vaseMaxInset, vaseMinOpening, vaseSlitPlan, vaseWallDepth, withWallMode, withDividerCutout, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch, diagnosticKey, fieldKey, type Analysis, type Availability, type Diagnostic } from "./diagnostics"
import { vaseActivation } from "./modes"
import type { StoredPart } from "./part"
import { analyze } from "./rules"

const P = DEFAULT_BED_AREA
const bin = (params: BinParams): StoredPart => ({ kind: "bin", params })
const CENTRE: Layout = (() => {
  const one = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
  return withIds(splitLeaf(one.layout, [], "x", 0, cavityContext(one)))
})()
const VASE: BinParams = { ...DEFAULT_BIN, vaseMode: true }
const WALL = walls(CENTRE, cavityContext({ ...VASE, layout: CENTRE }))[0].id
const errors = (a: Analysis) => a.diagnostics.filter((d) => d.severity === "error")
const find = (a: Analysis, rule: string, instance?: string): Diagnostic | undefined => errors(a).find((d) => d.rule === rule && (instance === undefined || d.instance === instance))

function checkRepairs(p: BinParams): void {
  const a = analyze(bin(p), P)
  const before = new Set(errors(a).map(diagnosticKey))
  expect(a.repairs.length).toBeGreaterThan(0)
  for (const r of a.repairs) {
    const next = applyPatch(bin(p), r.patch).params as BinParams
    const after = analyze(bin(next), P)
    const keys = errors(after).map(diagnosticKey)
    for (const t of r.resolves) expect(keys, r.id).not.toContain(diagnosticKey(t))
    for (const k of keys) expect(before.has(k), `${r.id} adds ${k}`).toBe(true)
    const changed = new Set(r.changed.map((f) => String(f.field)))
    // The layout gets ids (withWallMode / withDividerCutout).
    for (const k of Object.keys(p) as (keyof BinParams)[]) {
      if (changed.has(k) || k === "layout") continue
      // withHeightUnits carries the remembered mm along: 7 mm per unit.
      if (k === "heightMm" && changed.has("heightUnits")) {
        expect(next.heightMm, `${r.id} sets heightMm to 7·N`).toBe(7 * next.heightUnits)
        continue
      }
      expect(next[k], `${r.id} keeps ${k}`).toEqual(p[k])
    }
  }
}

describe("bin.vase.bar: the bar plan (gap and support chamfer), shared with the builder", () => {
  const p: BinParams = { ...VASE, layout: CENTRE }
  it("limit: half the cavity span less both retreats at the divider top (2 × 1: (39.1 − 2 × 1.05) / 2 = 18.5); exclusive", () => {
    const [bar] = vaseBars(p)
    // y −19.55 → 19.55 (41.5 / 2 − 1.2); the support chamfer at the divider top 20.65 is 1.05 in (spec: 45° from 21 − 1.4).
    // The ends alternate per layer, so the stretch every layer shares loses the gap and the retreat at both ends.
    expect(bar.gapLimit).toBeCloseTo(18.5, 6)
    expect(find(analyze(bin({ ...p, vaseDividerGap: bar.gapLimit - 1e-4 }), P), "bin.vase.bar")).toBeUndefined()
    const at = find(analyze(bin({ ...p, vaseDividerGap: bar.gapLimit }), P), "bin.vase.bar")!
    expect(at).toBeDefined()
    expect(at.instance).toBe(WALL)
    expect(at.fields.map(fieldKey)).toEqual(["bin.vaseDividerGap"])
    expect(at.entities).toEqual([{ kind: "wall", id: WALL }])
    expect(at.measured?.find((m) => m.key === "gapLimit")?.value).toBeCloseTo(18.5, 6)
  })

  it("repro: gap 50 mm on the 2 × 1 centre wall is refused at the gap, with a verified repair back to 0,1 mm", () => {
    const a = analyze(bin({ ...p, vaseDividerGap: 50 }), P)
    expect(messageText(find(a, "bin.vase.bar")!.message)).toBe(
      "A folga de 50 mm nas duas pontas deixa a divisória 1 sem trecho comum entre as camadas (as pontas se alternam a cada camada). Reduza para menos de 18,5 mm ou desative o modo vaso."
    )
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseDividerGap=0.1", "bin.vaseMode.off"])
    checkRepairs({ ...p, vaseDividerGap: 50, tabStyle: "full", lip: false })
  })

  it("a bar attached to a wall whose gap removed that stretch has no bond", () => {
    const ctx = cavityContext(p)
    const right = splitLeaf(CENTRE, [1], "y", 17, ctx)
    const q: BinParams = { ...p, layout: right }
    const cross = vaseBars(q).find((b) => b.wall.axis === "y")!
    // The centre bar's shared stretch ends at 19.55 − 1.05 − gap; the cross wall needs it past its far face pos + 0.6: gap < 3.95 here.
    expect(cross.gapLimit).toBeCloseTo(19.55 - 1.05 - (cross.wall.pos + 0.6), 6)
    const a = analyze(bin({ ...q, vaseDividerGap: cross.gapLimit + 0.5 }), P)
    const loose = errors(a).filter((d) => d.rule === "bin.vase.bar")
    expect(loose.map((d) => d.instance)).toEqual([cross.wall.id])
    expect(messageText(loose[0].message)).toMatch(/A divisória 2 se apoia perto da ponta da divisória 1, onde a folga alterna a cada camada, e fica sem ligação em metade delas\. Reduza a folga para menos de 3,95 mm/)
    expect(find(analyze(bin({ ...q, vaseDividerGap: cross.gapLimit - 1e-4 }), P), "bin.vase.bar")).toBeUndefined()
    expect(find(analyze(bin({ ...q, vaseDividerGap: 0.1 }), P), "bin.vase.bar")).toBeUndefined()
  })
})

describe("bin.vase.domain: the vase numbers, one field each", () => {
  it("negative gap: refused at the field with the convention as the repair; 0 refused, 0,001 valid (fine slit)", () => {
    const a = analyze(bin({ ...VASE, layout: CENTRE, vaseDividerGap: -1 }), P)
    const d = find(a, "bin.vase.domain", "vaseDividerGap")!
    expect(d.fields.map(fieldKey)).toEqual(["bin.vaseDividerGap"])
    expect(messageText(d.message)).toMatch(/^A folga das divisórias \(-1 mm\) precisa ser maior que 0/)
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseDividerGap=0.1"])
    checkRepairs({ ...VASE, layout: CENTRE, vaseDividerGap: -1, scoopStyle: "rounded" })
    expect(find(analyze(bin({ ...VASE, layout: CENTRE, vaseDividerGap: 0 }), P), "bin.vase.domain")).toBeDefined()
    expect(errors(analyze(bin({ ...VASE, layout: CENTRE, vaseDividerGap: 0.001 }), P))).toEqual([])
  })

  it("each number its own field; NaN says 'Valor inválido'", () => {
    const a = analyze(bin({ ...VASE, vaseExtrusionWidth: Number.NaN, vaseLayerHeight: -0.2, vaseBottomLayers: 1.5 }), P)
    expect(errors(a).map((d) => d.instance)).toEqual(["vaseExtrusionWidth", "vaseLayerHeight", "vaseBottomLayers"])
    expect(messageText(errors(a)[0].message)).toBe("Valor inválido: largura de extrusão do modo vaso.")
    checkRepairs({ ...VASE, vaseExtrusionWidth: Number.NaN, vaseLayerHeight: -0.2, vaseBottomLayers: 1.5 })
  })
})

describe("the wall-depth measure behind both plans", () => {
  it("vaseMaxInset: the deepest wall over z of the widest open stack, exact at a crossing of two stacks", () => {
    const W = 40
    const at = (z: number, d: number) => ({ z, width: W - 2 * d, depth: W - 2 * d, radius: 0 })
    // A narrows (inset 1 → 3), B widens (3 → 1): the open space is the wider one; the wall is deepest (2) at z = 1.
    const a = [at(0, 1), at(2, 3)]
    const b = [at(0, 3), at(2, 1)]
    expect(vaseMaxInset([a, b], W, 0, 2)).toBeCloseTo(2, 12)
    expect(vaseMaxInset([a], W, 0, 2)).toBeCloseTo(3, 12)
    expect(vaseMaxInset([[at(0, 1), at(1, 1), at(1, 2.5), at(2, 2.5)]], W, 0, 2)).toBeCloseTo(2.5, 12)
    expect(vaseMaxInset([[at(0, 1), at(1, 1)]], W, 0, 2)).toBe(Infinity)
  })

  it("vaseWallDepth: the inset on the straight stretch, the inset arc in a corner (R 3.75), none past the opening", () => {
    // 41.75 half-length: straight up to 41.75 − 3.75 = 38.
    expect(vaseWallDepth(1.2, 38, 41.75)).toBe(1.2)
    // 1 mm into the corner: radius 3.75 − 1.2 = 2.55 about the corner centre, plus the coarsest polygon's sag.
    expect(vaseWallDepth(1.2, 39, 41.75)).toBeCloseTo(3.75 - Math.sqrt(2.55 ** 2 - 1) + 3.75 * (1 - Math.cos((5 * Math.PI) / 180)), 12)
    expect(vaseWallDepth(1.2, 38 + 2.55 + 1e-9, 41.75)).toBe(Infinity)
  })
})

describe("bin.vase.slit: the cut's authorised band and reach (vaseSlitPlan, the cutter's plan)", () => {
  it("90 mm visible slit on 2 × 1: out of the band (straight wall: 2 × (41.75 − 3.75) = 76) although it made one contour", () => {
    const a = analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 90 }), P)
    const d = find(a, "bin.vase.slit", "front")!
    expect(d.fields.map(fieldKey)).toEqual(["bin.vaseVisibleSlitWidth"])
    expect(d.entities).toEqual([{ kind: "side", id: "front" }])
    expect(messageText(d.message)).toBe("A fenda de 90 mm sai da faixa autorizada da parede frente: o trecho reto entre os cantos e as divisórias tem 76 mm livres. Use uma fenda mais estreita.")
    checkRepairs({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 90, tabStyle: "left" })
    expect(find(analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 76 }), P), "bin.vase.slit")).toBeUndefined()
    expect(find(analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 76.001 }), P), "bin.vase.slit")).toBeDefined()
  })

  it("reach follows the wall: 3,0 by default (lip 2.6 + 0.4, as before P1b), 3,6 with 1,6 mm extrusion (wall 3.2 + 0.4)", () => {
    expect(vaseSlitPlan(VASE)).toMatchObject({ side: "front", u: 0, problem: null })
    expect(vaseSlitPlan(VASE).depth).toBeCloseTo(2.6, 9)
    expect(vaseSlitPlan(VASE).reach).toBeCloseTo(3, 9)
    const wide = vaseSlitPlan({ ...VASE, vaseExtrusionWidth: 1.6 })
    expect(wide.depth).toBeCloseTo(3.2, 9)
    expect(wide.reach).toBeCloseTo(3.6, 9)
    expect(errors(analyze(bin({ ...VASE, vaseExtrusionWidth: 1.6 }), P))).toEqual([])
  })

  it("¼ × ¼ with a centre wall: the cut leaves the lip's rounded corner (band |x| ≤ 5 − 3.75), the band's middle −0,925", () => {
    const q: BinParams = { ...VASE, cellsX: 0.25, cellsY: 0.25, footDivision: 4, layout: CENTRE }
    const plan = vaseSlitPlan(q)
    expect(plan.band![0]).toBeCloseTo(-1.25, 9)
    expect(plan.band![1]).toBeCloseTo(-0.6, 9)
    expect(plan.u).toBeCloseTo(-0.925, 9)
  })

  it("a parallel divider within the reach: the limit is reported; the only verified repair is vase mode off", () => {
    // A wall 0.4 mm behind the front cavity face (the editor keeps 5 mm).
    const close: Layout = { kind: "split", axis: "y", weights: [0.4, 37.5], children: [{ kind: "leaf" }, { kind: "leaf" }] }
    const a = analyze(bin({ ...VASE, layout: close }), P)
    const d = find(a, "bin.vase.slit")!
    expect(d.fields.map(fieldKey)).toEqual(["bin.vaseExtrusionWidth"])
    // limit: the compartment's back face −19.15 is 1.6 from the outer face −20.75, short of the 2.6 the lip needs.
    expect(d.measured?.find((m) => m.key === "limit")?.value).toBeCloseTo(1.6, 9)
    expect(d.measured?.find((m) => m.key === "depth")?.value).toBeCloseTo(2.6, 9)
    const id = walls(withIds(close), cavityContext({ ...VASE, layout: close }))[0].id
    expect(d.entities).toEqual([{ kind: "wall", id }, { kind: "side", id: "front" }])
    expect(messageText(d.message)).toMatch(/precisa parar antes da divisória 1, a 1,6 mm da face externa/)
    // A thinner extrusion doesn't help (the lip's 2.6 sets the depth).
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseMode.off"])
  })
})

describe("bin.vase.mode: features vase mode can't build (imported or draft state stays editable)", () => {
  const cases: [string, Partial<BinParams>, string, string][] = [
    ["solid", { solid: true }, "bin.solid", "bin.solid.off"],
    ["lite", { floorStyle: "lite" }, "bin.floorStyle", "bin.lite.off"],
    ["recessed", { floorStyle: "recessed" }, "bin.floorStyle", "bin.recessed.off"],
    ["thumbscrew", { thumbscrew: true }, "bin.thumbscrew", "bin.thumbscrew.off"],
    ["slidingLid", { slidingLid: true }, "bin.slidingLid", "bin.slidingLid.off"],
    ["floorFillet", { floorFillet: 3 }, "bin.floorFillet", "bin.floorFillet.off"],
  ]
  it.each(cases)("%s: diagnostic at its field, an 'off' repair that keeps everything else", (instance, patch, field, repair) => {
    const p = { ...VASE, cellsX: 1, tabStyle: "full" as const, slidingLidThickness: 2.5, ...patch }
    const a = analyze(bin(p), P)
    const d = find(a, "bin.vase.mode", instance)!
    expect(d.fields.map(fieldKey)[0]).toBe(field)
    expect(d.repairs).toContain(repair)
    checkRepairs(p)
    expect(find(analyze(bin({ ...p, vaseMode: false }), P), "bin.vase.mode")).toBeUndefined()
  })

  it("removable walls and divider cutouts: the walls as entities; the repair fixes them (edits by wall id)", () => {
    const p = withDividerCutout(withWallMode({ ...VASE, layout: CENTRE }, WALL, true), WALL, { ...DEFAULT_WALL_CUTOUT, enabled: true })
    const a = analyze(bin(p), P)
    expect(find(a, "bin.vase.mode", "removable")!.entities).toEqual([{ kind: "wall", id: WALL }])
    expect(find(a, "bin.vase.mode", "dividerCutouts")!.entities).toEqual([{ kind: "wall", id: WALL }])
    expect(a.repairs.map((r) => r.id)).toEqual(expect.arrayContaining(["bin.removable.fixed", "bin.dividerCutouts.off"]))
    checkRepairs(p)
  })

  it("pockets: no repair deletes them (vase mode off would leave this pocket below the floor: not offered either)", () => {
    const p = { ...VASE, pocketItems: [DEFAULT_POCKET_ITEM] }
    const a = analyze(bin(p), P)
    expect(find(a, "bin.vase.mode", "pockets")!.fields.map(fieldKey)).toEqual(["bin.pocketFills", "bin.pocketItems"])
    expect(a.repairs).toEqual([])
    expect(analyze(bin({ ...p, floorTop: 11 }), P).repairs.map((r) => r.id)).toEqual(["bin.vaseMode.off"])
  })
})

describe("availability in vase mode (dormant: kept and restored; unavailable: listed)", () => {
  it("label tab and scoop dormant with their values; back when vase mode is off", () => {
    const p: BinParams = { ...DEFAULT_BIN, tabStyle: "full", scoopStyle: "rounded", tabWidth: 30 }
    const on = analyze(bin({ ...p, vaseMode: true }), P)
    expect(on.availability["bin.tabStyle"]).toMatchObject({ state: "dormant", reason: { key: "gridfinity.availability.bin.vase.tab" } })
    expect(messageText((on.availability["bin.tabStyle"] as Exclude<Availability, { state: "available" }>).reason)).toMatch(/^Inativo no modo vaso: /)
    expect(on.availability["bin.scoopStyle"]).toMatchObject({ state: "dormant" })
    expect(errors(on)).toEqual([])
    const on1 = applyPatch(bin(p), vaseActivation(p).patch).params as BinParams
    expect(on1).toMatchObject({ vaseMode: true, tabStyle: "full", scoopStyle: "rounded", tabWidth: 30 })
    const off: BinParams = { ...on1, vaseMode: false }
    expect(off.tabStyle).toBe("full")
    expect(binTabs(off).tabs.length).toBeGreaterThan(0)
    expect(analyze(bin(off), P).availability).toEqual({})
  })

  it("derived measures for the replaced walls and floor", () => {
    const a = analyze(bin({ ...VASE, vaseExtrusionWidth: 0.45 }), P)
    const walls = (a.availability["bin.wallThickness"] as Exclude<Availability, { state: "available" }>).reason
    expect(messageText(walls)).toBe("Inativo no modo vaso: paredes e divisórias de 2 × 0,45 = 0,9 mm")
    expect(messageText(walls, "en")).toBe("Inactive in vase mode: walls and dividers of 2 × 0,45 = 0,9 mm")
    expect(a.availability["bin.slidingLid"]).toMatchObject({ state: "unavailable" })
  })
})

describe("vase activation (the confirmation): one patch, the list from its diff", () => {
  it("sliding lid, removable wall, solid: listed with their values; applying is one patch; tab values untouched", () => {
    const p = withWallMode({ ...DEFAULT_BIN, layout: CENTRE, slidingLid: true, solid: false, tabStyle: "full" as const, floorFillet: 2.5 }, WALL, true)
    const act = vaseActivation(p)
    expect(act.changes.map((c) => `${messageText(c.label)}: ${messageText(c.from)} → ${messageText(c.to)}`)).toEqual(["Tampa deslizante: ligado → desligado", "Fundo arredondado: 2,5 mm → desligado", "Divisória 1: removível → fixa"])
    expect(act.blockers).toEqual([])
    const on = applyPatch(bin(p), act.patch).params as BinParams
    expect(on).toMatchObject({ vaseMode: true, slidingLid: false, floorFillet: 0, wallModes: {}, tabStyle: "full" })
    expect(errors(analyze(bin(on), P))).toEqual([])
  })

  it("no material change: no confirmation (the label tab just goes dormant)", () => {
    expect(vaseActivation({ ...DEFAULT_BIN, tabStyle: "full" }).changes).toEqual([])
  })

  it("pockets block: edit them first (no patch deletes them)", () => {
    const p = { ...DEFAULT_BIN, floorTop: 11, pocketItems: [DEFAULT_POCKET_ITEM] }
    expect(errors(analyze(bin(p), P))).toEqual([])
    const act = vaseActivation(p)
    expect(act.blockers.map((b) => b.field && fieldKey(b.field))).toEqual(["bin.pocketFills"])
  })
})

describe("openings, overreach, interior repairs, inactive alternatives", () => {
  it("the narrowest opening: 0,001 mm (a 1e-10 fine slit is refused at its field), more on huge bins", () => {
    expect(vaseMinOpening({ cellsX: 2, cellsY: 1 })).toBe(0.001)
    // 256 cells: 10 751,5 mm, Float32 step at 5 375 mm is 2^-11; 32 steps = 0,015625.
    expect(vaseMinOpening({ cellsX: 256, cellsY: 1 })).toBe(32 * 2 ** -11)
    const tiny = analyze(bin({ ...VASE, vaseSliceWidth: 1e-10 }), P)
    const d = find(tiny, "bin.vase.domain", "vaseSliceWidth")!
    expect(messageText(d.message)).toBe("Largura da fenda fina (0 mm) precisa ser de pelo menos 0,001 mm: mais estreita, o motor de geometria e o arquivo a fecham.")
    expect(find(analyze(bin({ ...VASE, vaseSliceWidth: 0.0009 }), P), "bin.vase.domain")).toBeDefined()
    expect(errors(analyze(bin({ ...VASE, vaseSliceWidth: 0.001 }), P))).toEqual([])
    expect(find(analyze(bin({ ...VASE, layout: CENTRE, vaseDividerGap: 0.0005 }), P), "bin.vase.domain", "vaseDividerGap")).toBeDefined()
  })

  it("repro: 90 mm visible slit with a stored 1e-10 fine width: 'Usar a fenda fina' is not offered (it would fail the worker)", () => {
    const a = analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 90, vaseSliceWidth: 1e-10 }), P)
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseVisibleSlitWidth=0.1", "bin.vaseMode.off"])
  })

  it("inactive alternatives are not validated: a −1 visible width with the fine slit, a negative gap closing too", () => {
    expect(find(analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: -1 }), P), "bin.vase.domain", "vaseVisibleSlitWidth")).toBeDefined()
    expect(errors(analyze(bin({ ...VASE, vaseSlit: "fine", vaseVisibleSlitWidth: -1, vaseSlicerGapClosing: -1 }), P))).toEqual([])
    expect(errors(analyze(bin({ ...VASE, vaseSlit: "visible", vaseSliceWidth: -1 }), P))).toEqual([])
  })

  it("the negative divider gap names the walls it applies to", () => {
    const d = find(analyze(bin({ ...VASE, layout: CENTRE, vaseDividerGap: -1 }), P), "bin.vase.domain", "vaseDividerGap")!
    expect(d.entities).toEqual([{ kind: "wall", id: WALL }])
  })

  it("repro: ¼ × ¼, 2,35 mm extrusion, no divider: the cut stops halfway to the back wall (reach 5,0, not 5,1)", () => {
    const q: BinParams = { ...VASE, cellsX: 0.25, cellsY: 0.25, footDivision: 4, vaseExtrusionWidth: 2.35 }
    expect(errors(analyze(bin(q), P))).toEqual([])
    const plan = vaseSlitPlan(q)
    // Wall 4,7; the back wall's inner face 10 − 4,7 = 5,3 from the front face: clearance 0,6, the cut goes 0,3 past.
    expect(plan.obstacle).toEqual({ kind: "wall", side: "back" })
    expect(plan.depth).toBeCloseTo(4.7, 9)
    expect(plan.limit).toBeCloseTo(5.3, 9)
    expect(plan.reach).toBeCloseTo(5.0, 9)
    // Default 2 × 1: 3,0.
    expect(vaseSlitPlan(VASE).reach).toBeCloseTo(3, 9)
  })

  it("the least clearance: 2 × 0,05 mm between the wall and the obstacle; below it, refused naming the back wall", () => {
    // ¼ × ¼: limit − depth = 10 − 2 × 2e; e = 2,475 leaves 0,1 (accepted), 2,48 leaves 0,08 (refused).
    const at = (e: number) => analyze(bin({ ...VASE, cellsX: 0.25, cellsY: 0.25, footDivision: 4, vaseExtrusionWidth: e }), P)
    expect(find(at(2.475), "bin.vase.slit")).toBeUndefined()
    const d = find(at(2.48), "bin.vase.slit")!
    expect(messageText(d.message)).toMatch(/precisa parar antes da parede trás, a 5,04 mm da face externa: sobram 0,08 mm, e a fenda precisa de 0,1 mm/)
  })

  it("repro: a gap limit of 0,08 mm: 0,1 does not fit, the interior 0,04 is offered and verified", () => {
    // The cross wall stands 0,08 + 0,6 below the centre bar's free end (19,55 − 1,05 = 18,5): y = 17,82.
    const layout: Layout = {
      kind: "split",
      axis: "x",
      weights: [39.95, 39.95],
      children: [{ kind: "leaf" }, { kind: "split", axis: "y", weights: [36.77, 1.13], children: [{ kind: "leaf" }, { kind: "leaf" }] }],
    }
    const q: BinParams = { ...VASE, layout, vaseDividerGap: 0.1 }
    expect(vaseGapLimit(q)).toBeCloseTo(0.08, 6)
    const a = analyze(bin(q), P)
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseDividerGap=0.04", "bin.vaseMode.off"])
    checkRepairs(q)
    expect(analyze(bin({ ...VASE, layout: CENTRE, vaseDividerGap: 50 }), P).repairs[0].id).toBe("bin.vaseDividerGap=0.1")
  })
})

describe("activation never switches into an invalid vase: each incompatible feature is patched (listed) or blocks", () => {
  const id = WALL
  const notch = { ...DEFAULT_WALL_CUTOUT, enabled: true }
  const features: [string, BinParams, "patched" | "blocked"][] = [
    ["solid", { ...DEFAULT_BIN, solid: true }, "patched"],
    ["lite floor", { ...DEFAULT_BIN, floorStyle: "lite" }, "patched"],
    ["removable divider", withWallMode({ ...DEFAULT_BIN, layout: CENTRE }, id, true), "patched"],
    ["divider cutout", withDividerCutout({ ...DEFAULT_BIN, layout: CENTRE }, id, notch), "patched"],
    ["thumbscrew", { ...DEFAULT_BIN, cellsX: 1, thumbscrew: true }, "patched"],
    ["sliding lid", { ...DEFAULT_BIN, slidingLid: true }, "patched"],
    ["tray", { ...DEFAULT_BIN, floorFillet: 3 }, "patched"],
    ["front + back cutouts", { ...DEFAULT_BIN, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch, back: notch } }, "patched"],
    ["three cutouts", { ...DEFAULT_BIN, cellsY: 2, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch, left: notch, right: notch } }, "patched"],
    ["pockets", { ...DEFAULT_BIN, floorTop: 11, pocketItems: [DEFAULT_POCKET_ITEM] }, "blocked"],
    ["screw hole deeper than the foot", { ...DEFAULT_BIN, holes: "screw", screwDepth: 6 }, "blocked"],
  ]
  it.each(features)("%s", (_, p, outcome) => {
    expect(errors(analyze(bin(p), P)), "a valid regular bin").toEqual([])
    const act = vaseActivation(p)
    const on = applyPatch(bin(p), act.patch).params as BinParams
    if (outcome === "patched") {
      expect(act.changes.length).toBeGreaterThan(0)
      expect(act.blockers).toEqual([])
      expect(errors(analyze(bin(on), P))).toEqual([])
    } else {
      expect(act.blockers.length).toBeGreaterThan(0)
      expect(act.blockers[0].field).toBeDefined()
    }
  })

  it("names both floors when the vase replaces recessed feet", () => {
    const act = vaseActivation({ ...DEFAULT_BIN, floorStyle: "recessed" })
    expect(act.changes.map((c) => [messageText(c.label), messageText(c.from), messageText(c.to)])).toContainEqual(["Piso", "econômico", "maciço"])
  })

  it("front + back cutouts: the back one is turned off and listed, its values kept", () => {
    const p: BinParams = { ...DEFAULT_BIN, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch, back: { ...notch, width: 0.3 } } }
    const act = vaseActivation(p)
    expect(act.changes.map((c) => `${messageText(c.label)}: ${messageText(c.from)} → ${messageText(c.to)}`)).toEqual(["Recorte da parede trás: ligado → desligado"])
    const on = applyPatch(bin(p), act.patch).params as BinParams
    expect(on.wallCutouts.back).toEqual({ ...notch, width: 0.3, enabled: false })
    expect(on.wallCutouts.front.enabled).toBe(true)
  })

  it("a seeded sweep of valid regular bins: after activation, no vase error unless the confirmation blocks", () => {
    let seed = 20261120
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]
    let checked = 0
    for (let i = 0; i < 120; i++) {
      let p: BinParams = {
        ...DEFAULT_BIN,
        cellsX: pick([1, 2, 3]),
        cellsY: pick([1, 2]),
        layout: pick([DEFAULT_BIN.layout, CENTRE]),
        solid: rnd() < 0.15,
        floorStyle: rnd() < 0.15 ? "lite" : "solid",
        slidingLid: rnd() < 0.2,
        floorFillet: rnd() < 0.15 ? 3 : 0,
        holes: pick(["none", "magnet", "screw", "magnet+screw"] as const),
        screwDepth: pick([3, 4.75, 6]),
        tabStyle: pick(["none", "full"] as const),
        wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...notch, enabled: rnd() < 0.3 }, back: { ...notch, enabled: rnd() < 0.2 }, left: { ...notch, enabled: rnd() < 0.1 } },
      }
      if (p.layout !== DEFAULT_BIN.layout && rnd() < 0.3) p = withWallMode(p, id, true)
      if (errors(analyze(bin(p), P)).length) continue
      checked++
      const act = vaseActivation(p)
      const on = applyPatch(bin(p), act.patch).params as BinParams
      if (!act.blockers.length) expect(errors(analyze(bin(on), P)).map((d) => messageText(d.message)), JSON.stringify(p)).toEqual([])
    }
    expect(checked).toBeGreaterThan(20)
  })
})

describe("P1b final: the divider gap is checked only with dividers", () => {
  it("a 2 × 1 vase without dividers keeps a stored 0,0005 mm (or negative, or slicer-closed) gap without error; with a divider it is refused", () => {
    for (const gap of [0.0005, -1, 0.05]) {
      const p: BinParams = { ...VASE, vaseDividerGap: gap, vaseSlit: gap === 0.05 ? "visible" : "fine" }
      expect(errors(analyze(bin(p), P)), String(gap)).toEqual([])
      expect(find(analyze(bin({ ...p, layout: CENTRE }), P), gap === 0.05 ? "bin.vase.slicer" : "bin.vase.domain"), String(gap)).toBeDefined()
    }
  })
})

describe("P1b final: activation never points at a field it can't show", () => {
  it("repro: a stored 90 mm visible slit, vase mode off: the confirmation lists the verified width repair in its patch", () => {
    const p: BinParams = { ...DEFAULT_BIN, vaseSlit: "visible", vaseVisibleSlitWidth: 90 }
    expect(errors(analyze(bin(p), P))).toEqual([])
    const act = vaseActivation(p)
    expect(act.blockers).toEqual([])
    expect(act.changes.map((c) => `${messageText(c.label)}: ${messageText(c.from)} → ${messageText(c.to)}`)).toEqual(["Largura da fenda visível: 90 mm → 0,1 mm"])
    const on = applyPatch(bin(p), act.patch).params as BinParams
    expect(on).toMatchObject({ vaseMode: true, vaseSlit: "visible", vaseVisibleSlitWidth: 0.1 })
    expect(errors(analyze(bin(on), P))).toEqual([])
  })

  it("a stored negative gap with dividers: the gap repair joins the patch too", () => {
    const p: BinParams = { ...DEFAULT_BIN, layout: CENTRE, vaseDividerGap: -1 }
    const act = vaseActivation(p)
    expect(act.blockers).toEqual([])
    expect(act.changes.map((c) => `${messageText(c.label)}: ${messageText(c.from)} → ${messageText(c.to)}`)).toEqual(["Folga das divisórias: -1 mm → 0,1 mm"])
  })

  it("a vase-only blocker with no verified repair is marked so (the dialog mounts the field; no pointer)", () => {
    // The slit can't reach past the lip's 2,6 before a divider 0,4 mm behind the front face.
    const close: Layout = { kind: "split", axis: "y", weights: [0.4, 37.5], children: [{ kind: "leaf" }, { kind: "leaf" }] }
    const p: BinParams = { ...DEFAULT_BIN, layout: close }
    expect(errors(analyze(bin(p), P))).toEqual([])
    const act = vaseActivation(p)
    expect(act.blockers.map((b) => [b.field && fieldKey(b.field), b.vaseOnly])).toEqual([["bin.vaseExtrusionWidth", true]])
    const holes = vaseActivation({ ...DEFAULT_BIN, holes: "screw", screwDepth: 6 })
    expect(holes.blockers.map((b) => [b.field && fieldKey(b.field), b.vaseOnly])).toEqual([["bin.screwDepth", false]])
  })
})
