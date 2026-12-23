import { messageText } from "@/i18n/testing"
import { describe, expect, it } from "vitest"
import { message } from "@/shared/message"

import {
  DEFAULT_BIN,
  binScoops,
  binTabs,
  cavityContext,
  dividerMaxTop,
  pocketContext,
  seatOnBinExact,
  seatedFootZOnBin,
  withHeightMode,
  withWallMode,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM, DEFAULT_POCKET_SHAPE, type PocketFill } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyzePart, applyPatch, diagnosticKey, fieldKey, type Analysis, type Diagnostic, type RepairCandidate, type Rule } from "./diagnostics"
import type { StoredPart } from "./part"
import { analyze, errorTexts as errorMessageList } from "./rules"
import { binEditKey } from "./binRules"
import { binSweepCase } from "@/tools/gridfinity/worker/binSweep"
import { loadAllFonts } from "@/shared/text/fonts"

const errorTexts = (...args: Parameters<typeof errorMessageList>) => errorMessageList(...args).map((m) => messageText(m))

const P = DEFAULT_BED_AREA
const bin = (params: BinParams): StoredPart => ({ kind: "bin", params })
const A = (p: BinParams, lastEdited?: string) => analyze(bin(p), P, lastEdited ? { lastEdited } : {})
const errors = (a: Analysis) => a.diagnostics.filter((d) => d.severity === "error")
const find = (a: Analysis, rule: string, instance?: string): Diagnostic | undefined => a.diagnostics.find((d) => d.rule === rule && (instance === undefined || d.instance === instance))
const text = (d: Diagnostic | undefined) => (d ? messageText(d.message) : "")
const ONE: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
const CENTRE: Layout = withIds(splitLeaf(ONE.layout, [], "x", 0, cavityContext(ONE)))
const notch = { ...DEFAULT_WALL_CUTOUT, enabled: true }

function checkRepairs(p: BinParams, min = 1): Analysis {
  const a = A(p)
  const before = new Set(errors(a).map(diagnosticKey))
  expect(a.repairs.length).toBeGreaterThanOrEqual(min)
  for (const r of a.repairs) {
    const next = applyPatch(bin(p), r.patch).params as BinParams
    const after = A(next)
    const keys = errors(after).map(diagnosticKey)
    for (const t of r.resolves) expect(keys, r.id).not.toContain(diagnosticKey(t))
    for (const k of keys) expect(before.has(k), `${r.id} adds ${k}`).toBe(true)
    const changed = new Set(r.changed.map((f) => String(f.field)))
    for (const k of Object.keys(p) as (keyof BinParams)[]) {
      if (changed.has(k) || k === "layout") continue
      // withHeightUnits carries the remembered mm along: 7 mm per unit.
      if (k === "heightMm" && changed.has("heightUnits")) {
        expect(next.heightMm, `${r.id} sets heightMm to 7·N`).toBe(7 * next.heightUnits)
        continue
      }
      expect(next[k], `${r.id} keeps ${k}`).toEqual(p[k])
    }
    expect(messageText(r.label).length).toBeGreaterThan(3)
  }
  return a
}

describe("structured validation invariants", () => {
  it("every check names at least one field; instances are unique within a part", () => {
    for (let i = 0; i < 120; i++) {
      const a = A(binSweepCase(2, i))
      for (const d of errors(a)) expect(d.fields.length, `${d.rule}#${d.instance}`).toBeGreaterThan(0)
      const keys = a.diagnostics.map(diagnosticKey)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })
})

describe("bin.grid: a height whose body has no finite size", () => {
  const TEXT = "A altura é grande demais: o corpo não tem uma medida finita em mm. Use uma altura menor."

  it("1e308 u (7e308 mm overflows to Infinity) is refused on the height field, with the default 3 u as its repair", () => {
    const p: BinParams = { ...DEFAULT_BIN, heightUnits: 1e308 }
    const a = checkRepairs(p)
    const d = find(a, "bin.grid", "finite")!
    expect(text(d)).toBe(TEXT)
    expect(d.severity).toBe("error")
    expect(d.fields.map(fieldKey)).toEqual(["bin.heightUnits"])
    expect(errors(a).map(diagnosticKey)).toEqual(["bin.grid#finite"])
    const r = a.repairs.find((x) => x.id === "bin.heightUnits=3")!
    expect(applyPatch(bin(p), r.patch).params).toMatchObject({ heightUnits: 3, heightMm: 21 })
    expect(errorTexts(A({ ...p, vaseMode: true }))).toContain(TEXT)
  })

  it("the boundary is the largest double: 2,5e307 u (1,75e308 mm) passes this check, 2,6e307 u does not; 180 u is valid", () => {
    // Number.MAX_VALUE ≈ 1,7977e308; 7 mm per unit.
    expect(find(A({ ...DEFAULT_BIN, heightUnits: 2.5e307 }), "bin.grid", "finite")).toBeUndefined()
    expect(find(A({ ...DEFAULT_BIN, heightUnits: 2.6e307 }), "bin.grid", "finite")).toBeDefined()
    // The handle's snap has no upper bound.
    expect(errors(A({ ...DEFAULT_BIN, heightUnits: 180 }))).toEqual([])
  })
})

describe("bin.slidingLid × wall cutouts: the cutout is named, with its repairs", () => {
  const lid: BinParams = { ...DEFAULT_BIN, slidingLid: true }
  const front = { ...lid, wallCutouts: { ...lid.wallCutouts, front: notch } }

  it("trigger: one message per side, the side as entity; repairs turn that cutout off or the lid", () => {
    const a = A(front)
    const d = find(a, "bin.slidingLid", "cutout:front")!
    expect(text(d)).toBe("O recorte da parede frente corta o encaixe da tampa deslizante (as ranhuras ou a frente que a tampa leva).")
    expect(d.fields.map(fieldKey)).toEqual(["bin.wallCutouts", "bin.slidingLid"])
    expect(d.entities).toEqual([{ kind: "side", id: "front" }])
    expect(d.repairs).toEqual(["bin.wallCutouts.off:front", "bin.slidingLid.off"])
    expect(a.repairs.map((r) => messageText(r.label))).toEqual(["Desligar o recorte da parede frente", "Desligar a tampa deslizante"])
    checkRepairs(front, 2)
  })

  it("two cutouts: one message each; both off in one repair; the newest edit (the cutouts) ranks the lid first", () => {
    const two = { ...front, wallCutouts: { ...front.wallCutouts, left: notch } }
    const a = A(two)
    expect(errors(a).map((d) => d.instance)).toEqual(["cutout:front", "cutout:left"])
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.wallCutouts.off:front", "bin.wallCutouts.off:left", "bin.slidingLid.off", "bin.wallCutouts.off:front+left"])
    checkRepairs(two, 4)
    expect(A(two, "bin.wallCutouts").repairs[0].id).toBe("bin.slidingLid.off")
  })

  it("valid side and inactive prerequisite: no lid, or no cutout, says nothing; a solid bin names the cavity instead", () => {
    expect(find(A(lid), "bin.slidingLid")).toBeUndefined()
    expect(find(A({ ...front, slidingLid: false }), "bin.slidingLid")).toBeUndefined()
    const solid = A({ ...front, solid: true })
    expect(find(solid, "bin.slidingLid")).toBeUndefined()
    expect(find(solid, "bin.solid", "slidingLid")).toBeDefined()
  })

  it("the headroom under a stacked foot: measured, with the exact headroom as repair (20,65: 0,35)", () => {
    const a = A({ ...lid, slidingLidHeadroom: 0.3 })
    const d = find(a, "bin.slidingLid", "stack")!
    expect(d.measured?.find((m) => m.key === "need")?.value).toBeCloseTo(0.35, 6)
    expect(d.repairs).toContain("bin.slidingLidHeadroom=0.35")
    expect(find(A({ ...lid, slidingLidHeadroom: 0.35 }), "bin.slidingLid")).toBeUndefined()
    checkRepairs({ ...lid, slidingLidHeadroom: 0.3 })
  })

  it("rails below the floor: the floor at the rails' bottom or one more unit, verified", () => {
    const p = { ...lid, floorTop: 17 }
    const a = checkRepairs(p)
    const d = find(a, "bin.slidingLid", "floor")!
    expect(d.fields.map(fieldKey)[0]).toBe("bin.floorTop")
    const rail = d.measured!.find((m) => m.key === "railBottom")!.value
    expect(a.repairs.map((r) => r.id)).toContain(`bin.floorTop=${Math.floor(rail * 100 + 1e-6) / 100}`)
    expect(a.repairs.map((r) => r.id)).toContain("bin.heightUnits=4")
  })

  it("one more unit goes through withHeightUnits: the remembered mm follow, the ranking stays on heightUnits", () => {
    const p: BinParams = { ...lid, heightUnits: 3, floorTop: 17, heightMm: 25 }
    const a = checkRepairs(p)
    const r = a.repairs.find((x) => x.id === "bin.heightUnits=4")!
    expect(messageText(r.label)).toBe("Aumentar a altura para 4 u")
    expect(r.patch).toEqual({ part: "bin", set: { heightUnits: 4 } })
    expect(r.changed.map(fieldKey)).toEqual(["bin.heightUnits"])
    // 4 u = 4 × 7 = 28 mm, not the stale 25.
    const after = applyPatch(bin(p), r.patch).params as BinParams
    expect(after).toMatchObject({ heightUnits: 4, heightMm: 28 })
    expect(withHeightMode(after, "external").heightMm).toBe(28)
  })
})

it("repairs the floor above fixed recesses or offers a solid floor", () => {
  const p: BinParams = { ...ONE, floorStyle: "recessed" }
  expect(errors(A({ ...p, solid: true, footDivision: 2 }))).toHaveLength(0)
  const thin = { ...p, floorTop: 4.8 }
  expect(checkRepairs(thin, 2).repairs.map((r) => r.id)).toContain("bin.floorTop=4.9")
  const short: BinParams = { ...p, solid: true, lip: false, heightMode: "external", heightMm: 4.8 }
  expect(checkRepairs(short, 2).repairs.map((r) => r.id)).toEqual(["bin.heightMm=4.9", "bin.floorStyle=solid"])
  const internal: BinParams = { ...short, heightMode: "internal", heightMm: 0, floorTop: 4.8, lip: true }
  expect(checkRepairs(internal, 2).repairs.map((r) => r.id)).toContain("bin.heightMm=0.1")
  const pattern = { ...p, floorPattern: { ...ONE.floorPattern, enabled: true } }
  expect(checkRepairs(pattern, 2).repairs.map((r) => r.id)).toContain("bin.floorPattern.off")
})

describe("bin.thumbscrew and the lite floor", () => {
  const screw: BinParams = { ...ONE, thumbscrew: true }

  it("roof over the hole: 0,9 mm exactly passes, below fails; the measured floor or depth repair it", () => {
    // Hole 4.75 deep (convention): floor 5.65 leaves 0.9 (DEFAULT_MIN_WALL).
    expect(find(A({ ...screw, floorTop: 5.65 }), "bin.thumbscrew")).toBeUndefined()
    const p = { ...screw, floorTop: 5.6 }
    const a = checkRepairs(p, 2)
    const d = find(a, "bin.thumbscrew", "roof")!
    expect(d.fields.map(fieldKey)).toEqual(["bin.floorTop", "bin.thumbscrewDepth"])
    expect(d.measured?.find((m) => m.key === "floor")?.value).toBeCloseTo(5.65, 9)
    // A shallower hole would leave the default screw too long: not offered.
    expect(d.repairs).toEqual(["bin.floorTop=5.65", "bin.thumbscrew.off"])
  })

  it("lite floor: the roof is the shell when thicker than 0,9 (1,5: floor 6,25), and the lite repair keeps the screw", () => {
    const lite = { ...screw, floorStyle: "lite" as const, liteWall: 1.5 }
    expect(find(A({ ...lite, floorTop: 6.25 }), "bin.thumbscrew")).toBeUndefined()
    const a = checkRepairs({ ...lite, floorTop: 6.2 }, 2)
    expect(find(a, "bin.thumbscrew", "roof")!.repairs).toContain("bin.floorTop=6.25")
  })

  it("lite floor: the screw's boss above a stacked foot is measured; a shallower hole or the solid floor repair it", () => {
    const lite = { ...screw, floorStyle: "lite" as const, heightUnits: 2, liteWall: 2, thumbscrewDepth: 10, floorTop: 12 }
    const cap = dividerMaxTop(lite)
    expect(10 + 2 * 2).toBeGreaterThan(cap)
    const a = A(lite)
    const d = find(a, "bin.lite", "thumbscrewBoss")!
    expect(d.measured?.find((m) => m.key === "cap")?.value).toBeCloseTo(cap, 9)
    expect(d.repairs).toContain("bin.floorStyle=solid")
    checkRepairs(lite)
    expect(find(A({ ...lite, floorStyle: "solid" }), "bin.lite")).toBeUndefined()
  })

  it("subdivided feet: whole feet (sizes rounded) or no thumbscrew", () => {
    const p = { ...DEFAULT_BIN, thumbscrew: true, footDivision: 2, cellsX: 1.5 }
    const a = checkRepairs(p)
    expect(find(a, "bin.thumbscrew", "feet")!.repairs).toEqual(expect.arrayContaining(["bin.footDivision=1", "bin.thumbscrew.off"]))
  })

  it("threaded length out of range: the nearest end of the range", () => {
    const a = checkRepairs({ ...screw, thumbscrewLength: 40 })
    expect(find(a, "bin.thumbscrew", "length")!.fields.map(fieldKey)).toEqual(["bin.thumbscrewLength"])
  })
})

describe("bin.pocketPlace: the floor over the holes, with the measured floor or depth", () => {
  // A pocket bottom must stay at z ≥ 6.9 over 6 mm screw holes (6 + 0.9).
  const over: BinParams = { ...ONE, holes: "screw", floorTop: 9, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 10, y: 10, depth: 3 }] }

  it("trigger and exact boundary: bottom 6,9 passes, 6 fails; the pocket and the floor as fields", () => {
    expect(find(A({ ...over, pocketItems: [{ ...over.pocketItems[0], depth: 2.1 }] }), "bin.pocketPlace")).toBeUndefined()
    const a = A(over)
    const d = a.diagnostics.find((x) => x.rule === "bin.pocketPlace" && x.instance.startsWith("cover:"))!
    expect(text(d)).toContain("o fundo precisa ficar em z ≥ 6,9 mm")
    expect(d.fields.map(fieldKey)).toEqual(["bin.pocketItems", "bin.floorTop"])
    expect(d.entities).toEqual([{ kind: "pocket", id: "p1" }])
    expect(d.repairs).toEqual(expect.arrayContaining(["bin.floorTop=9.9", "bin.pocket.depth:p1=2.1"]))
    checkRepairs(over, 2)
  })

  it("magnet+screw: the deepest cutter the pocket covers (each cutter has its own top)", () => {
    // Magnet Ø6.5 × 5.5 and screw Ø3 × 6 coaxial at (13, 13) (spec): z ≥ 6.9 (screw 6 + 0.9), not the magnet's 6.4.
    const both = { ...over, holes: "magnet+screw" as const, magnetDepth: 5.5 }
    const d = A(both).diagnostics.find((x) => x.rule === "bin.pocketPlace" && x.instance.startsWith("cover:"))!
    expect(text(d)).toContain("(até z = 6 mm): o fundo precisa ficar em z ≥ 6,9 mm")
    expect(d.repairs).toEqual(expect.arrayContaining(["bin.floorTop=9.9", "bin.pocket.depth:p1=2.1"]))
    checkRepairs(both, 2)
  })

  it("the thumbscrew too, and a compartment's grid (its depth through the grid, never deleted)", () => {
    const fill: PocketFill = { ...DEFAULT_POCKET_SHAPE, depth: 3, countX: 1, countY: 1, spacing: 2, alignX: "center", alignY: "center", rotation: 0 }
    const p: BinParams = { ...ONE, layout: withIds(ONE.layout), thumbscrew: true, thumbscrewDepth: 6, floorTop: 9, pocketFills: {} }
    const id = (p.layout as { id: string }).id
    const q = { ...p, pocketFills: { [id]: fill } }
    const a = checkRepairs(q, 2)
    const d = a.diagnostics.find((x) => x.rule === "bin.pocketPlace" && x.instance.startsWith("cover:"))!
    expect(text(d)).toContain("o furo do thumbscrew")
    expect(d.entities).toEqual(expect.arrayContaining([{ kind: "compartment", id }, { kind: "pocket", id: `fill:${id}` }]))
    expect(d.repairs).toEqual(expect.arrayContaining(["bin.floorTop=9.9", `bin.pocket.depth:fill:${id}=2.1`]))
    for (const r of a.repairs) expect(Object.keys((applyPatch(bin(q), r.patch).params as BinParams).pocketFills)).toEqual([id])
  })
})

describe("solid mode: the wall features go dormant, the cavity features are refused", () => {
  it("no phantom divider: a centred pocket on a solid bin with a stored centre wall is valid (hollow: refused)", () => {
    const p: BinParams = { ...ONE, layout: CENTRE, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1" }] }
    expect(errorTexts(A({ ...p, solid: true }))).toEqual([])
    expect(pocketContext({ ...p, solid: true }).keepOut.some((k) => k.kind === "divider")).toBe(false)
    expect(errorTexts(A(p)).join()).toContain("fica a menos de 0,9 mm de uma divisória")
  })

  it("dividers, cutouts, labels and scoops are dormant with the reason (values kept, invalid ones not validated)", () => {
    const p: BinParams = { ...ONE, solid: true, layout: CENTRE, tabStyle: "full", scoopStyle: "rounded", tabWidth: -1, wallCutouts: { ...ONE.wallCutouts, front: { ...notch, offset: 25 } } }
    const a = A(p)
    expect(errors(a)).toEqual([])
    for (const k of ["bin.dividers", "bin.wallCutouts", "bin.tabStyle", "bin.scoopStyle"]) {
      const av = a.availability[k]
      expect(av?.state, k).toBe("dormant")
      if (av && av.state !== "available") expect(messageText(av.reason)).toMatch(/^Inativo no modo sólido: /)
    }
    expect(binTabs(p).tabs).toEqual([])
    expect(binScoops(p).scoops).toEqual([])
    expect(errorTexts(A({ ...p, solid: false })).join()).toMatch(/etiqueta|Recorte/)
  })

  it("sliding lid, lite floor and tray need a cavity: the feature off, or solid mode off (last)", () => {
    for (const [patch, id] of [
      [{ slidingLid: true }, "bin.slidingLid.off"],
      [{ floorStyle: "lite" as const }, "bin.floorStyle=solid"],
      [{ floorFillet: 3 }, "bin.floorFillet=0"],
    ] as const) {
      const p = { ...DEFAULT_BIN, solid: true, ...patch }
      const a = checkRepairs(p, 2)
      expect(a.repairs.map((r) => r.id)).toEqual([id, "bin.solid.off"])
    }
  })
})

describe("effective values: requested X, using Y (info)", () => {
  it("the floor limited by the height", () => {
    const a = A({ ...DEFAULT_BIN, heightUnits: 2, floorTop: 20 })
    expect(errors(a)).toEqual([])
    const d = find(a, "bin.floor", "cap")!
    expect(d.severity).toBe("info")
    expect(text(d)).toBe("Piso limitado a 14 mm pela altura (pedido: 20 mm).")
    expect(find(A({ ...DEFAULT_BIN, heightUnits: 3, floorTop: 20 }), "bin.floor", "cap")).toBeUndefined()
  })

  it("the scoop radius reduced to fit, with the request; an automatic radius says only what it uses", () => {
    const a = A({ ...ONE, scoopStyle: "rounded", scoopRadius: 30 })
    const d = find(a, "bin.scoop")!
    const used = binScoops({ ...ONE, scoopStyle: "rounded", scoopRadius: 30 }).scoops[0].radius
    expect(d.severity).toBe("info")
    expect(d.fields.map(fieldKey)[0]).toBe("bin.scoopRadius")
    expect(d.measured?.[0].value).toBeCloseTo(used, 9)
    expect(text(d)).toMatch(/^Concha do compartimento 1 reduzida para .* para caber \(pedido: 30 mm\)\.$/)
  })

  it("a positional label tab narrower than asked (the compartment's width)", () => {
    const p = { ...ONE, tabStyle: "left" as const, tabWidth: 84 }
    const d = find(A(p), "bin.tab", `width:${binTabs(p).tabs[0].compartmentId}`)!
    const w = binTabs(p).tabs[0].x1 - binTabs(p).tabs[0].x0
    expect(d.measured?.find((m) => m.key === "effective")?.value).toBeCloseTo(w, 9)
    expect(text(d)).toContain("(pedida: 84 mm)")
    expect(find(A({ ...p, tabStyle: "full" }), "bin.tab")).toBeUndefined()
  })

  it("walls and shells under two perimeters warn (0,9 exactly does not); the lite shell is measured across its chamfer", () => {
    expect(find(A({ ...DEFAULT_BIN, wallThickness: 0.6 }), "bin.walls", "thin")?.severity).toBe("warning")
    expect(find(A({ ...DEFAULT_BIN, wallThickness: 0.9 }), "bin.walls", "thin")).toBeUndefined()
    const lite = find(A({ ...DEFAULT_BIN, floorStyle: "lite" }), "bin.lite", "thin")!
    // 0.95 horizontal → 0.95 / √2 = 0.67 perpendicular to the 45° faces.
    expect(lite.measured?.[0].value).toBeCloseTo(0.95 / Math.SQRT2, 9)
    expect(text(lite)).toContain("abaixo de 2 perímetros com bico de 0,4 mm")
    expect(find(A({ ...DEFAULT_BIN, floorStyle: "lite", liteWall: 0.9 * Math.SQRT2 }), "bin.lite", "thin")).toBeUndefined()
    expect(errors(A({ ...DEFAULT_BIN, wallThickness: 0.6 }))).toEqual([])
  })
})

describe("bin.removable: a plate too short for its rails", () => {
  // ¼ × ¼, centre removable wall, 4 mm rails.
  const q: BinParams = { ...DEFAULT_BIN, footDivision: 4, cellsX: 0.25, cellsY: 0.25 }
  const lay = withIds({ kind: "split", axis: "x", weights: [1, 1], children: [{ kind: "leaf" }, { kind: "leaf" }] })
  const id = walls(lay, cavityContext({ ...q, layout: lay }))[0].id
  const short = withWallMode({ ...q, layout: lay, railDepth: 4 }, id, true)

  it("the wall by id, both lengths measured; shorter rails that still engage, less play, or fixed", () => {
    const a = checkRepairs(short, 2)
    const d = find(a, "bin.removable", `short:${id}`)!
    expect(text(d)).toMatch(/^Divisória removível 1: curta demais \(.*\) para os trilhos das duas pontas/)
    expect(d.entities).toEqual([{ kind: "wall", id }])
    const length = d.measured!.find((m) => m.key === "length")!.value
    const need = d.measured!.find((m) => m.key === "need")!.value
    expect(need).toBeGreaterThan(length)
    expect(d.repairs).toContain(`bin.wallModes.fixed:${id}`)
    const rail = a.repairs.find((r) => r.id.startsWith("bin.railDepth="))!
    expect(rail).toBeDefined()
    expect((rail.patch.set as Partial<BinParams>).railDepth!).toBeGreaterThan(0)
    expect(find(A({ ...short, railDepth: 2 }), "bin.removable")).toBeUndefined()
  })
})

describe("offered repairs over the sweep: each clears its target, keeps the rest, adds no error", () => {
  it("seed 3, 120 cases", () => {
    let n = 0
    for (let i = 0; i < 120; i++) {
      const p = binSweepCase(3, i)
      if (!errors(A(p)).length || !A(p).repairs.length) continue
      checkRepairs(p)
      n++
    }
    expect(n).toBeGreaterThan(20)
  })
})

describe("bin.removable: every plate problem names its walls by id and offers the verified way out", () => {
  const removableAll = (p: BinParams): BinParams => walls(withIds(p.layout), cavityContext(p)).reduce((q, w) => withWallMode(q, w.id, true), { ...p, layout: withIds(p.layout) })
  const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({ kind: "split", axis, weights, children: children ?? weights.map(() => ({ kind: "leaf" as const })) })

  function plate(p: BinParams, kind: string): Diagnostic {
    const a = checkRepairs(p)
    const d = a.diagnostics.find((x) => x.instance.startsWith(`${kind}:`))!
    expect(d, kind).toBeDefined()
    const ids = d.entities.flatMap((e) => (e.kind === "wall" ? [e.id] : []))
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(walls(p.layout, cavityContext(p)).map((w) => w.id)).toContain(id)
    return d
  }

  it("too near the parallel wall: Tornar fixa", () => {
    const d = plate(removableAll({ ...ONE, layout: split("x", [1, 30]) }), "parallel")
    expect(d.repairs?.some((r) => r.startsWith("bin.wallModes.fixed:"))).toBe(true)
  })

  it("T junctions on both sides of a plate: the plates fixed", () => {
    const p = removableAll({ ...DEFAULT_BIN, heightUnits: 4, layout: split("x", [1, 1], [split("y", [1, 2]), split("y", [2, 1])]) })
    const d = plate(p, "teeSides")
    expect(text(d)).toContain("junções em T dos dois lados")
    expect(d.repairs?.some((r) => r.startsWith("bin.wallModes.fixed:"))).toBe(true)
  })

  it("a cutout over the rails: the named cutout off, or the plate fixed", () => {
    const p = removableAll({ ...ONE, layout: CENTRE, wallCutouts: { ...ONE.wallCutouts, front: { ...notch, width: 0.3 } } })
    const a = checkRepairs(p)
    const d = a.diagnostics.find((x) => x.rule === "bin.cutout" && x.instance.startsWith("rails:"))!
    expect(d.entities).toEqual(expect.arrayContaining([{ kind: "side", id: "front" }, { kind: "wall", id: (CENTRE as { wallIds: string[] }).wallIds[0] }]))
    expect(d.repairs).toEqual(expect.arrayContaining(["bin.wallCutouts.off:front"]))
  })

  it("nubs that leave less than 0,9 mm of plate: less interference, thicker dividers, or no nubs", () => {
    const p = removableAll({ ...ONE, layout: CENTRE, plateNubs: true, plateNubInterference: 0.25, dividerThickness: 1.2 })
    const a = checkRepairs(p, 2)
    const d = find(a, "bin.removable", "nub.wall")!
    // 1.2 − 2 × 0.25 = 0.7 left; at most (1.2 − 0.9) / 2 = 0.15 per face.
    expect(d.measured?.find((m) => m.key === "max")?.value).toBeCloseTo(0.15, 9)
    expect(d.repairs).toEqual(expect.arrayContaining(["bin.plateNubInterference=0.15", "bin.dividerThickness=1.4", "bin.plateNubs.off"]))
    expect(find(A({ ...p, plateNubInterference: 0.15 }), "bin.removable", "nub.wall")).toBeUndefined()
  })
})

describe("the other rows: their listed repairs", () => {
  it("a free pocket against a divider moves to the first free spot (size and depth kept, never deleted)", () => {
    const p: BinParams = { ...ONE, layout: CENTRE, floorTop: 9, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 1, y: 0, depth: 2 }] }
    const a = checkRepairs(p)
    const d = a.diagnostics.find((x) => x.rule === "bin.pocketPlace" && x.instance.startsWith("keepOut:p1"))!
    expect(text(d)).toContain("de uma divisória")
    const move = a.repairs.find((r) => r.id.startsWith("bin.pocket.move:p1="))!
    expect(messageText(move.label)).toBe("Mover o bolsão para um lugar livre")
    const moved = (applyPatch(bin(p), move.patch).params as BinParams).pocketItems
    expect(moved).toHaveLength(1)
    expect({ ...moved[0], x: 1, y: 0 }).toEqual(p.pocketItems[0])
    expect(errors(A({ ...p, pocketItems: moved }))).toEqual([])
  })

  it("an item reaching the sliding lid: one more unit of height", () => {
    const p: BinParams = { ...DEFAULT_BIN, slidingLid: true, floorTop: 9, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", depth: 2, itemHeight: 14 }] }
    const a = checkRepairs(p)
    const d = a.diagnostics.find((x) => x.rule === "bin.pocketItem" && x.instance.startsWith("itemLid:"))!
    expect(d.repairs).toContain(`bin.heightUnits=${DEFAULT_BIN.heightUnits + 1}`)
  })

  it("label tab and scoop sizes: the conventions, or the automatic radius", () => {
    const tab = checkRepairs({ ...DEFAULT_BIN, tabStyle: "full", tabWidth: 0 })
    expect(find(tab, "bin.tab", "size")!.repairs).toEqual(["bin.tabSize=default"])
    expect(find(A({ ...DEFAULT_BIN, tabStyle: "none", tabWidth: 0 }), "bin.tab")).toBeUndefined()
    const angle = checkRepairs({ ...DEFAULT_BIN, tabStyle: "full", tabAngle: 95 })
    expect(find(angle, "bin.tab", "angle")!.repairs).toEqual([`bin.tabAngle=${DEFAULT_BIN.tabAngle}`])
    const scoop = checkRepairs({ ...DEFAULT_BIN, scoopRadius: -1 })
    expect(find(scoop, "bin.scoop", "radius")!.repairs).toEqual(["bin.scoopRadius=0"])
  })

  it("lip notches on a 1 × 1 bin say they change nothing", () => {
    const d = find(A({ ...ONE, lipNotches: true }), "bin.lip", "notches.single")!
    expect(d.severity).toBe("info")
    expect(find(A({ ...DEFAULT_BIN, lipNotches: true }), "bin.lip", "notches.single")).toBeUndefined()
  })

  it("bottom text: a bad depth back to the convention, the content kept", async () => {
    await loadAllFonts()
    const p: BinParams = { ...DEFAULT_BIN, textFree: "M3", textDepth: 0, textOffsetX: 3 }
    const a = A(p)
    const d = find(a, "bin.text")
    expect(d?.fields.map(fieldKey)[0]).toBe("bin.textDepth")
    expect(d?.repairs).toEqual(expect.arrayContaining([`bin.textDepth=${DEFAULT_BIN.textDepth}`]))
    for (const r of a.repairs) expect((applyPatch(bin(p), r.patch).params as BinParams).textFree).toBe("M3")
  })
})

describe("pocket search, solid-mode repairs and nub height", () => {
  it("a 90°-rotated 16 × 4 pocket outside a 1 × 1 bin moves with its rotation (it fits at the centre)", () => {
    const item = { ...DEFAULT_POCKET_ITEM, id: "p1", shape: "rect" as const, width: 16, length: 4, depth: 2, rotation: 90, x: 30, y: 0 }
    const p: BinParams = { ...ONE, floorTop: 9, pocketItems: [item] }
    const a = checkRepairs(p)
    const move = a.repairs.find((r) => r.id.startsWith("bin.pocket.move:p1="))!
    expect(move).toBeDefined()
    const moved = (applyPatch(bin(p), move.patch).params as BinParams).pocketItems[0]
    expect(moved.rotation).toBe(90)
    expect(errors(A({ ...p, pocketItems: [moved] }))).toEqual([])
  })

  it("a pocket too deep for the floor anywhere is not searched for: no move, the depth and floor repairs remain", () => {
    const p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 200, y: 0 }] }
    const a = A(p)
    expect(a.repairs.some((r) => r.id.startsWith("bin.pocket.move"))).toBe(false)
    expect(a.repairs.map((r) => r.id)).toEqual(expect.arrayContaining(["bin.pocket.depth:p1=1.35"]))
  })

  it("repairs off: no candidate is generated (the pocket search never runs)", () => {
    const p: BinParams = { ...ONE, layout: CENTRE, floorTop: 9, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 1, y: 0, depth: 2 }] }
    expect(analyze(bin(p), P, { repairs: false }).repairs).toEqual([])
  })

  it("solid mode with a lite floor, a sliding lid and a tray: three errors, each with its repair; one cleared leaves two", () => {
    const p: BinParams = { ...DEFAULT_BIN, solid: true, floorStyle: "lite", slidingLid: true, floorFillet: 3 }
    const a = checkRepairs(p, 3)
    expect(errors(a).map((d) => `${d.rule}#${d.instance}`)).toEqual(["bin.solid#lite", "bin.solid#slidingLid", "bin.solid#tray"])
    // Solid off is not offered: the hollow bin would keep the lite floor with the tray, another blocker.
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.floorStyle=solid", "bin.slidingLid.off", "bin.floorFillet=0"])
    const one = applyPatch(bin(p), a.repairs[0].patch).params as BinParams
    expect(errors(A(one)).map((d) => d.instance)).toEqual(["slidingLid", "tray"])
  })

  it("a nub out of the plate's height: the measured height, or no nubs", () => {
    const p = withWallMode({ ...ONE, layout: CENTRE, plateNubs: true, plateNubHeight: 40 }, (CENTRE as { wallIds: string[] }).wallIds[0], true)
    const a = checkRepairs(p, 2)
    const d = find(a, "bin.removable", "nub.height")!
    const max = d.measured!.find((m) => m.key === "max")!.value
    expect(d.repairs).toEqual([`bin.plateNubHeight=${Math.floor(max * 100 + 1e-6) / 100}`, "bin.plateNubs.off"])
  })

  it("the lite floor's 0,67 mm shell warns, with the verified horizontal shell that gives two perimeters (1,28 mm)", () => {
    const p: BinParams = { ...DEFAULT_BIN, floorStyle: "lite" }
    const a = A(p)
    const d = find(a, "bin.lite", "thin")!
    expect(d.severity).toBe("warning")
    expect(d.repairs).toEqual(["bin.liteWall=1.28"])
    const after = A(applyPatch(bin(p), a.repairs[0].patch).params as BinParams)
    expect(find(after, "bin.lite", "thin")).toBeUndefined()
    expect(errors(after)).toEqual([])
    // No repair where the shell doesn't fit. 2 u, screw holes 11,5 deep: the boss is 11,5 + 2 × 0,95 = 13,4 under the
    // stacked foot (13,65), 11,5 + 2 × 1,28 is not.
    const tight: BinParams = { ...DEFAULT_BIN, floorStyle: "lite", heightUnits: 2, holes: "screw", screwDepth: 11.5 }
    expect(errors(A(tight))).toEqual([])
    expect(find(A(tight), "bin.lite", "thin")!.repairs).toBeUndefined()
  })

  it("the latest edit carries a cutout's side: turning another side's cutout off keeps it", () => {
    expect(binEditKey("wallCutouts.front.width")).toBe("bin.wallCutouts@side:front")
    expect(binEditKey("floorTop")).toBe("bin.floorTop")
    expect(binEditKey("nudge:c3")).toBeUndefined()
    const lid: BinParams = { ...DEFAULT_BIN, slidingLid: true, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch, left: notch } }
    const ids = A(lid, "bin.wallCutouts@side:front").repairs.map((r) => r.id)
    expect(ids.indexOf("bin.wallCutouts.off:left")).toBeLessThan(ids.indexOf("bin.wallCutouts.off:front"))
    expect(ids.indexOf("bin.slidingLid.off")).toBeLessThan(ids.indexOf("bin.wallCutouts.off:front"))
    expect(find(A(lid), "bin.slidingLid", "cutout:left")!.fields[0]).toEqual({ part: "bin", field: "wallCutouts", entity: { kind: "side", id: "left" } })
  })
})

describe("the floor-free seat (a floor repair's verification reuses the plan; review of 2271d54)", () => {
  const verifySeatSweep = (count: number, floors: readonly number[]) => {
    let n = 0
    for (let i = 0; i < count; i++) {
      const base = binSweepCase(4, i)
      for (const floorTop of floors) {
        const p = i % 3 === 2 ? { ...base, floorTop, heightMode: "internal" as const, heightMm: 14 } : { ...base, floorTop }
        let exact: number
        try {
          exact = seatOnBinExact(p)
        } catch {
          continue
        }
        expect(seatedFootZOnBin(p), `${i} floor ${floorTop}`).toBeCloseTo(exact, 9)
        n++
      }
    }
    return n
  }

  it("equals the seat computed with the actual floor over representative sweep cases and edge floors", () => {
    const n = verifySeatSweep(20, [4.8, 7, 12, 20.65, 27.9])
    expect(n).toBeGreaterThan(60)
  })

  it("equals the seat computed with the actual floor, over the full sweep and dense floors", { tags: ["deep"] }, () => {
    const n = verifySeatSweep(120, [4.8, 5, 6.5, 7, 9.5, 12, 14, 16.3, 19, 20.65, 21, 24, 27.9])
    expect(n).toBeGreaterThan(1000)
  })
})

describe("the evaluator", () => {
  const warns: Rule = {
    id: "bin.test.warns",
    kinds: ["bin"],
    scopes: [],
    evaluate: (i) => ({ diagnostics: (i.requested.params as BinParams).tabWidth > 40 ? [{ rule: "bin.test.warns", instance: "w", severity: "warning", fields: [], entities: [], message: message("gridfinity.pending.font") }] : [] }),
  }
  const candidate = (tabWidth: number): RepairCandidate => ({ id: `t=${tabWidth}`, resolves: [{ rule: "bin.test.warns", instance: "w" }], label: message("gridfinity.repairs.defaults"), patch: { part: "bin", set: { tabWidth } } })

  it("candidates given as a function are generated only when repairs are verified: never with repairs off, nor in the verification passes", () => {
    let calls = 0
    const rule: Rule = { ...warns, evaluate: (i) => ({ ...warns.evaluate(i), candidates: () => (calls++, [candidate(30)]) }) }
    analyzePart([rule], bin({ ...DEFAULT_BIN, tabWidth: 42 }), P, {}, { repairs: false })
    expect(calls).toBe(0)
    const a = analyzePart([rule], bin({ ...DEFAULT_BIN, tabWidth: 42 }), P)
    expect(calls).toBe(1)
    expect(a.repairs.map((r) => r.id)).toEqual(["t=30"])
  })

  it("a repair must clear its target whatever its severity: a warning that stays is no repair", () => {
    const rule: Rule = { ...warns, evaluate: (i) => ({ ...warns.evaluate(i), candidates: [candidate(41), candidate(30)] }) }
    expect(analyzePart([rule], bin({ ...DEFAULT_BIN, tabWidth: 42 }), P).repairs.map((r) => r.id)).toEqual(["t=30"])
  })

  it("custom divider and rail fillet radius errors rank the exact numeric radius ahead of preset mode swaps", () => {
    const split = (axis: "x" | "y", weights: number[]): Layout => ({ kind: "split", axis, weights, children: weights.map(() => ({ kind: "leaf" as const })) })
    const removableAll = (p: BinParams): BinParams => walls(withIds(p.layout), cavityContext(p)).reduce((q, w) => withWallMode(q, w.id, true), { ...p, layout: withIds(p.layout) })
    const divBin = bin({
      ...DEFAULT_BIN,
      cellsX: 2,
      cellsY: 2,
      layout: withIds(split("x", [1, 1])),
      dividerFilletMode: "custom",
      dividerFilletRadius: 40,
    })
    const divA = analyze(divBin, P)
    const divIds = divA.repairs.map((r) => r.id)
    expect(divIds[0]).toMatch(/^bin\.dividerFilletRadius=/)
    expect(divIds).toContain("bin.dividerFilletMode=full")
    expect(divIds.indexOf(divIds[0])).toBeLessThan(divIds.indexOf("bin.dividerFilletMode=full"))
    expect(divIds[divIds.length - 1]).toBe("bin.dividerFilletMode=off")

    const railBin = bin({
      ...removableAll({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, layout: split("x", [1, 1]) }),
      railFilletMode: "custom",
      railFilletRadius: 20,
    })
    const railA = analyze(railBin, P)
    const railIds = railA.repairs.map((r) => r.id)
    expect(railIds[0]).toMatch(/^bin\.railFilletRadius=/)
    expect(railIds.some((id) => /^bin\.railFilletMode=(full|half|quarter)$/.test(id))).toBe(true)
    const presetIdx = railIds.findIndex((id) => /^bin\.railFilletMode=(full|half|quarter)$/.test(id))
    expect(0).toBeLessThan(presetIdx)
    expect(railIds[railIds.length - 1]).toBe("bin.railFilletMode=off")
  })
})
