import { messageText } from "@/i18n/testing"
import { describe, expect, it } from "vitest"
import { message } from "@/shared/message"

import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, binNotes as binNoteMessages, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { loadAllFonts } from "@/shared/text/fonts"
import { analyzePart, applyPatch, certified, diagnosticKey, type Analysis, type Rule } from "./diagnostics"
import { buildSpec, partErrors, type StoredPart } from "./part"
import { RULES, analyze, errorTexts as errorMessageList, noteTexts as noteMessageList } from "./rules"
import { partObjects } from "./objects"
import { planJobs } from "@/tools/gridfinity/worker/jobs"

const binNotes = (...args: Parameters<typeof binNoteMessages>) => binNoteMessages(...args).map((m) => messageText(m))
const errorTexts = (...args: Parameters<typeof errorMessageList>) => errorMessageList(...args).map((m) => messageText(m))
const noteTexts = (...args: Parameters<typeof noteMessageList>) => noteMessageList(...args).map((m) => messageText(m))

const P = DEFAULT_BED_AREA
const bin = (params: BinParams): StoredPart => ({ kind: "bin", params })
const CENTRE: Layout = (() => {
  const one = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
  return withIds(splitLeaf(one.layout, [], "x", 0, cavityContext(one)))
})()
const VASE: BinParams = { ...DEFAULT_BIN, vaseMode: true, layout: CENTRE }
const refs = (a: Analysis) => a.diagnostics.filter((d) => d.severity === "error").map(diagnosticKey)

describe("evaluator", () => {
  it("inactive prerequisite: vase rules say nothing outside vase mode, whatever the vase values", () => {
    const a = analyze(bin({ ...DEFAULT_BIN, layout: CENTRE, vaseDividerGap: -1, vaseVisibleSlitWidth: 90, vaseSlit: "visible" }), P)
    expect(a.diagnostics.filter((d) => d.rule.startsWith("bin.vase"))).toEqual([])
    expect(a.availability).toEqual({})
    expect(certified(a)).toBe(true)
  })

  it("a requirement with errors suspends its dependants (the vase domain gates the slit and the bars)", () => {
    const a = analyze(bin({ ...VASE, vaseDividerGap: -1, vaseVisibleSlitWidth: 90, vaseSlit: "visible" }), P)
    expect(refs(a)).toEqual(["bin.vase.domain#vaseDividerGap"])
    expect(a.readiness).toBe("ready")
  })

  it("a throwing rule: one internal diagnostic, only its dependants suspended, independent diagnostics kept, no certification", () => {
    const thrower: Rule = {
      id: "bin.test.thrower",
      kinds: ["bin"],
      scopes: ["export"],
      requires: ["bin.vase.domain"],
      evaluate: () => {
        throw new Error("falha simulada")
      },
    }
    const dependant: Rule = {
      id: "bin.test.dependant",
      kinds: ["bin"],
      scopes: ["export"],
      requires: ["bin.test.thrower"],
      evaluate: () => ({ diagnostics: [{ rule: "bin.test.dependant", instance: "x", severity: "error", fields: [], entities: [], message: message("gridfinity.pending.font") }] }),
    }
    const at = RULES.findIndex((r) => r.id === "bin.vase.slicer")
    const rules = [...RULES.slice(0, at), thrower, dependant, ...RULES.slice(at)]
    // An independent error (bin.vase.mode) that must survive the throw.
    const a = analyzePart(rules, bin({ ...VASE, slidingLid: true }), P)
    expect(refs(a)).toEqual(["bin.vase.mode#slidingLid", "project.internal#bin.test.thrower"])
    const internal = a.diagnostics.find((d) => d.rule === "project.internal")!
    expect(internal.blocks).toEqual(["export"])
    expect(messageText(internal.message)).toMatch(/Não foi possível verificar esta peça \(regra bin\.test\.thrower\)/)
    expect(messageText(internal.message, "en")).toMatch(/^This part couldn't be checked \(rule bin\.test\.thrower\)/)
    expect(messageText(internal.message, "en")).toMatch(/This part couldn't be checked \(rule bin\.test\.thrower\)/)
    expect(a.readiness).toBe("failed")
    const clean = analyzePart(rules, bin(VASE), P)
    expect(refs(clean)).toEqual(["project.internal#bin.test.thrower"])
    expect(certified(clean, "preview")).toBe(false)
    const gap = analyzePart(rules, bin({ ...VASE, vaseDividerGap: 50 }), P)
    expect(refs(gap)).toEqual(["project.internal#bin.test.thrower", `bin.vase.bar#${walls(CENTRE, cavityContext(VASE))[0].id}`])
  })

  it("repairs are verified: a candidate that leaves its target or adds an error is not offered", () => {
    // "Vase mode off" would leave a solid bin with a sliding lid, an error of its own.
    const a = analyze(bin({ ...VASE, solid: true, slidingLid: true }), P)
    expect(a.repairs.map((r) => r.id).sort()).toEqual(["bin.slidingLid.off", "bin.solid.off"])
    const lone = analyze(bin({ ...VASE, slidingLid: true }), P)
    expect(lone.repairs.map((r) => r.id)).toEqual(["bin.slidingLid.off", "bin.vaseMode.off"])
  })

  it("ranking: value repairs before mode switches; the latest explicit edit kept; fewest fields; smallest change", () => {
    const a = analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 90 }), P, { revision: 3 })
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseSlit=fine", "bin.vaseVisibleSlitWidth=0.1", "bin.vaseMode.off"])
    expect(a.repairs.every((r) => r.revision === 3)).toBe(true)
    const edited = analyze(bin({ ...VASE, vaseSlit: "visible", vaseVisibleSlitWidth: 90 }), P, { lastEdited: "bin.vaseSlit" })
    expect(edited.repairs.map((r) => r.id)).toEqual(["bin.vaseVisibleSlitWidth=0.1", "bin.vaseSlit=fine", "bin.vaseMode.off"])
  })

  it("applyPatch: scalar set and entity edits, with the editor's pruning, never mutating the input", () => {
    const id = walls(CENTRE, cavityContext(VASE))[0].id
    let p = withWallMode({ ...VASE, vaseMode: false }, id, true)
    p = { ...p, tabOverrides: { gone: "full" } }
    const frozen = structuredClone(p)
    const out = applyPatch(bin(p), { part: "bin", set: { vaseMode: true }, edits: [{ part: "bin", kind: "wallMode", wallId: id, mode: "fixed" }] }).params as BinParams
    expect(out.vaseMode).toBe(true)
    expect(out.wallModes).toEqual({})
    expect(out.tabOverrides).toEqual({})
    expect(p).toEqual(frozen)
    expect(() => applyPatch(bin(p), { part: "lid", set: {} })).toThrow()
  })
})

describe("legacy adapters", () => {
  const stored: [string, StoredPart][] = [
    ["bin", bin({ ...DEFAULT_BIN, wallThickness: -1 })],
    ["vase", bin({ ...VASE, solid: true, slidingLid: true, vaseDividerGap: 50 })],
    ["baseplate", { kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 0 } }],
    ["lid", { kind: "lid", params: { ...DEFAULT_LID, cellsX: -2 } }],
    ["over-budget", bin({ ...DEFAULT_BIN, cellsX: 2 ** 32 })],
  ]
  it.each(stored)("%s: the error texts match partErrors (same strings, same order)", (_, s) => {
    expect(errorTexts(analyze(s, P))).toEqual(partErrors(buildSpec(s, P)).map((m) => messageText(m)))
  })

  it("notes: binNotes of a valid bin, with the vase fillet note moved to the fillet's dormant state", () => {
    const p: BinParams = { ...DEFAULT_BIN, layout: CENTRE, tabStyle: "full", scoopStyle: "rounded", dividerFilletMode: "half" }
    expect(noteTexts(analyze(bin(p), P))).toEqual(binNotes(p))
    const v = { ...p, vaseMode: true }
    expect(binNotes(v)).toContain("Modo vaso: sem filete nos cantos das divisórias (cada divisória do vaso fica presa numa ponta por camada).")
    expect(noteTexts(analyze(bin(v), P))).toEqual(binNotes(v).filter((n) => !n.startsWith("Modo vaso: sem filete")))
    expect(analyze(bin(v), P).availability["bin.dividerFilletMode"]).toMatchObject({ state: "dormant" })
  })
})

describe("diagnostics and build planning", () => {
  const frameClips: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, style: "frame", splitMode: "auto", joinMethod: "clip" }

  it.each([DEFAULT_BASEPLATE.clipAperto, 0.36])("validates and plans every printed object for a split plate (clip aperture %s)", (clipAperto) => {
    const params = { ...frameClips, clipAperto }
    const stored = { kind: "baseplate" as const, params }
    const part = { kind: "baseplate" as const, params: withBedArea(params, P) }
    expect(certified(analyze(stored, P), "export")).toBe(true)
    expect(partErrors(part)).toEqual([])

    const { plan, printed } = baseplateSummary(part.params)
    expect(plan.pieces.length).toBeGreaterThan(1)
    expect(printed).toBeGreaterThan(0)
    const total = plan.pieces.length + printed
    expect(partObjects(stored, P)).toEqual({ total, pieces: plan.pieces.length, connectors: printed })

    const { slots } = planJobs(part, "export", 4)
    expect(slots.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: total }, (_, i) => i))
  })

  it("offers independently valid repairs for an oversized vase divider gap", () => {
    const stored = bin({ ...VASE, vaseDividerGap: 50 })
    const analysis = analyze(stored, P)
    expect(certified(analysis, "preview")).toBe(false)
    expect(analysis.repairs.map((repair) => repair.id).sort()).toEqual(["bin.vaseDividerGap=0.1", "bin.vaseMode.off"])
    for (const repair of analysis.repairs) {
      expect(certified(analyze(applyPatch(stored, repair.patch), P), "preview")).toBe(true)
    }
  })
})

describe("pending required checks", () => {
  it("a pending rule: its dependants wait, nothing it covers is certified for its scopes, other scopes still are", () => {
    const waits: Rule = { id: "bin.test.waits", kinds: ["bin"], scopes: ["export"], requires: ["project.preflight"], evaluate: () => ({ pending: message("gridfinity.pending.font") }) }
    let ran = false
    const dependant: Rule = {
      id: "bin.test.after",
      kinds: ["bin"],
      scopes: ["export", "set"],
      requires: ["bin.test.waits"],
      evaluate: () => {
        ran = true
        return {}
      },
    }
    const a = analyzePart([...RULES, waits, dependant], bin(DEFAULT_BIN), P)
    expect(ran).toBe(false)
    expect(a.readiness).toBe("pending")
    expect(a.pending.map((w) => [w.rule, w.scopes.join(), messageText(w.reason)])).toEqual([
      ["bin.test.waits", "export", "Carregando a fonte…"],
      ["bin.test.after", "export,set", "Carregando a fonte…"],
    ])
    expect(certified(a, "export")).toBe(false)
    expect(certified(a, "set")).toBe(false)
    expect(certified(a, "preview")).toBe(true)
  })

  it("the bottom text's font: 'Carregando a fonte…' until it loads; export waits, preview does not", async () => {
    const p: BinParams = { ...DEFAULT_BIN, textFree: "M3", textFont: "atkinson" }
    const before = analyze(bin(p), P)
    expect(before.readiness).toBe("pending")
    expect(before.pending.map((w) => messageText(w.reason))).toEqual(["Carregando a fonte…"])
    expect(certified(before, "export")).toBe(false)
    expect(certified(before, "preview")).toBe(true)
    const vase = analyze(bin({ ...p, vaseMode: true }), P)
    expect(vase.pending.map((w) => [w.rule, w.scopes.length])).toEqual([["bin.font", 3], ["bin.vase.text", 5], ["bin.notes", 0]])
    expect(certified(vase, "preview")).toBe(false)
    expect(certified(vase, "export")).toBe(false)
    await loadAllFonts()
    const after = analyze(bin(p), P)
    expect(after.readiness).toBe("ready")
    expect(after.pending).toEqual([])
    expect(certified(after, "export")).toBe(true)
  })
})
