import { describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { DEFAULT_BASEPLATE, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { repairUpdate } from "@/tools/gridfinity/ui/repairs"
import { revisionOf } from "@/tools/gridfinity/ui/revision"
import { historyReducer, type Action, type State } from "@/shared/ui/useHistory"
import { applyPatch, diagnosticKey, fieldKey, type Analysis, type Diagnostic } from "./diagnostics"
import type { StoredPart } from "./part"
import { analyze } from "./rules"

const plate = (p: Partial<BaseplateParams>): StoredPart => ({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, ...p } })
const W1: Partial<BaseplateParams> = { cellsX: 1, cellsY: 1, style: "weighted", magnetHoles: true, splitMode: "off" }
const of = (part: StoredPart, rule: string) => analyze(part, DEFAULT_BED_AREA).diagnostics.filter((d) => d.rule === rule)
const errors = (a: Analysis) => a.diagnostics.filter((d) => d.severity === "error")

function checkRepairs(part: StoredPart, d: Diagnostic): string[] {
  const a = analyze(part, DEFAULT_BED_AREA)
  const before = new Set(errors(a).map(diagnosticKey))
  const repairs = a.repairs.filter((r) => r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(d)))
  for (const r of repairs) {
    const next = applyPatch(part, r.patch)
    const after = analyze(next, DEFAULT_BED_AREA)
    expect(after.diagnostics.some((x) => diagnosticKey(x) === diagnosticKey(d)), `${r.id} clears ${diagnosticKey(d)}`).toBe(false)
    expect(errors(after).filter((x) => !before.has(diagnosticKey(x))), `${r.id} adds no error`).toEqual([])
    const changed = new Set(r.changed.map((f) => String(f.field)))
    for (const [k, v] of Object.entries(part.params)) if (!changed.has(k)) expect((next.params as unknown as Record<string, unknown>)[k], `${r.id} keeps ${k}`).toEqual(v)
  }
  return repairs.map((r) => r.id)
}

describe("baseplate.weighted.seat (ímã × bolso/aberturas)", () => {
  it("repros: the opening is an error with its count, fields, cells and verified repairs", () => {
    for (const p of [
      { ...W1, magnetChamfer: 0.4, weightPocketDepth: 6.2 },
      { ...W1, weightPocketSize: 30, weightPocketDepth: 4.5 },
      { ...W1, weightPocketSize: 34, weightPocketDepth: 5 },
    ]) {
      const part = plate(p)
      const [d] = of(part, "baseplate.weighted.seat")
      expect(d.severity).toBe("error")
      expect(messageText(d.message)).toMatch(/^O bolso do peso abre (o fundo|a parede) de 4 furos de ímã\.$/)
      expect(d.fields.map(fieldKey)[0]).toBe("baseplate.weightPocketDepth")
      expect(d.entities).toEqual([{ kind: "cell", x: 0, y: 0 }])
      const ids = checkRepairs(part, d)
      expect(ids.length).toBeGreaterThanOrEqual(3)
      expect(ids.some((id) => id.startsWith("baseplate.weightPocketDepth="))).toBe(true)
      expect(ids.some((id) => id.startsWith("baseplate.weightedFloor="))).toBe(true)
    }
  })

  it("counts every pocket cell's four seats, and none in a cell holding a mounting screw", () => {
    const part = plate({ ...W1, cellsX: 3, cellsY: 2, weightPocketSize: 30, weightPocketDepth: 4.5 })
    expect(messageText(of(part, "baseplate.weighted.seat")[0].message)).toBe("O bolso do peso abre o fundo de 24 furos de ímã.")
    const mounted = plate({ ...W1, cellsX: 3, cellsY: 2, weightPocketSize: 30, weightPocketDepth: 4.5, mountStyle: "countersink", mountCells: "corners", mountPadding: false })
    const [d] = of(mounted, "baseplate.weighted.seat")
    expect(messageText(d.message)).toBe("O bolso do peso abre o fundo de 8 furos de ímã.")
    expect(d.entities).toHaveLength(2)
  })

  it("boundary: skin 0.01 is a warning, below an error; 0.9 is clean", () => {
    const at = (depth: number) => of(plate({ ...W1, weightPocketSize: 30, weightPocketDepth: depth }), "baseplate.weighted.seat")
    expect(at(3.991)[0].severity).toBe("error")
    expect(at(3.99)[0]).toMatchObject({ severity: "warning", instance: "pocket.thin" })
    expect(messageText(at(3.99)[0].message)).toBe("O fundo de 4 furos de ímã sobre o bolso do peso mede 0,01 mm, abaixo de 2 perímetros com bico de 0,4 mm.")
    expect(at(3.1)).toEqual([])
    expect(errors(analyze(plate({ ...W1, weightPocketSize: 30, weightPocketDepth: 3.5 }), DEFAULT_BED_AREA))).toEqual([])
  })

  it("the default plate (pocket corner 0.0027 from the seat, at the seat's bottom height) is clean", () => {
    expect(of(plate(W1), "baseplate.weighted.seat")).toEqual([])
    expect(of(plate({ ...W1, magnetChamfer: 0.8 }), "baseplate.weighted.seat")).toEqual([])
  })

  it("inactive: magnets off, Frame, lightweight (no pocket)", () => {
    const bad = { ...W1, weightPocketSize: 30, weightPocketDepth: 4.5 }
    expect(of(plate({ ...bad, magnetHoles: false }), "baseplate.weighted.seat")).toEqual([])
    expect(of(plate({ ...bad, style: "frame" }), "baseplate.weighted.seat")).toEqual([])
    expect(of(plate({ ...bad, lightweight: true }), "baseplate.weighted.seat")).toEqual([])
  })

  it("chamfer off resolves the opening and may leave the thin wall (another finding, a warning)", () => {
    const part = plate({ ...W1, magnetChamfer: 0.4, weightPocketDepth: 6.2 })
    const a = analyze(part, DEFAULT_BED_AREA)
    const off = a.repairs.find((r) => r.id === "baseplate.magnetChamfer=0")!
    expect(off).toBeDefined()
    const after = analyze(applyPatch(part, off.patch), DEFAULT_BED_AREA)
    expect(after.diagnostics.filter((d) => d.rule === "baseplate.weighted.seat").map((d) => [d.instance, d.severity])).toEqual([["pocket.thin", "warning"]])
  })
})

describe("baseplate.weighted.chamfer (chanfro de ímã × hospedeiro)", () => {
  it("repro: depth 6.3, chamfer 6.2 on 1×1 cuts through the side at cell [1, 1]", () => {
    const part = plate({ ...W1, magnetDepth: 6.3, magnetChamfer: 6.2 })
    const [d] = of(part, "baseplate.weighted.chamfer")
    expect(messageText(d.message)).toBe("O chanfro do ímã atravessa a lateral da base na célula [1, 1].")
    expect(d.fields.map(fieldKey)).toEqual(["baseplate.magnetChamfer"])
    expect(d.entities).toEqual([{ kind: "cell", x: 0, y: 0 }])
    expect(checkRepairs(part, d)).toEqual(expect.arrayContaining(["baseplate.magnetChamfer=1.85", "baseplate.magnetChamfer=0"]))
  })

  it("several cells: the first and how many more", () => {
    const part = plate({ ...W1, cellsX: 3, cellsY: 2, magnetDepth: 6.3, magnetChamfer: 6.2 })
    expect(messageText(of(part, "baseplate.weighted.chamfer")[0].message)).toBe("O chanfro do ímã atravessa a lateral da base na célula [1, 1] e em mais 5 células.")
    expect(messageText(of(part, "baseplate.weighted.chamfer")[0].message, "en")).toBe("The magnet chamfer breaks through the side of the baseplate at cell [1, 1] and 5 more cells.")
  })

  it("boundary at the receiver opening (1.9) and on the lightweight pad", () => {
    const at = (c: number, extra: Partial<BaseplateParams> = {}) => of(plate({ ...W1, magnetDepth: 3, magnetChamfer: c, ...extra }), "baseplate.weighted.chamfer")
    expect(at(1.85)).toEqual([])
    expect(at(1.9)[0]).toMatchObject({ severity: "error", instance: "receiver" })
    expect(messageText(at(1.9)[0].message)).toBe("O chanfro do ímã (1,9 mm) passa da abertura do receptor e corta a base da parede do encaixe: precisa ser menor que 1,9 mm.")
    expect(at(1.1, { lightweight: true })).toEqual([])
    const thin = at(1.5, { lightweight: true })[0]
    expect(thin).toMatchObject({ severity: "warning", instance: "thin" })
    expect(thin.fields.map(fieldKey)).toEqual(["baseplate.magnetChamfer", "baseplate.lightWall"])
    expect(checkRepairs(plate({ ...W1, magnetDepth: 3, magnetChamfer: 1.5, lightweight: true }), thin)).toContain("baseplate.magnetChamfer=1.1")
  })

  it("inactive without a chamfer, without magnets or on a Frame", () => {
    const bad = { ...W1, magnetDepth: 6.3, magnetChamfer: 6.2 }
    expect(of(plate({ ...bad, magnetChamfer: 0 }), "baseplate.weighted.chamfer")).toEqual([])
    expect(of(plate({ ...bad, magnetHoles: false }), "baseplate.weighted.chamfer")).toEqual([])
    expect(of(plate({ ...bad, style: "frame" }), "baseplate.weighted.chamfer")).toEqual([])
  })
})

describe("a base repair in the history", () => {
  type P = BaseplateParams
  const start = (present: P): State<P> => ({ past: [], present, future: [], base: undefined, lastKey: undefined, lastAt: 0 })
  const run = (s: State<P>, ...actions: Action<P>[]) => actions.reduce(historyReducer<P>, s)
  const set = (update: (p: P) => P, mergeKey?: string, at = 1000): Action<P> => ({ type: "set", update, mergeKey, at })

  it("typing the pocket depth, the repair as its own step, undo and redo, a stale press does nothing", () => {
    let s = start({ ...DEFAULT_BASEPLATE, ...W1, weightPocketSize: 30 } as P)
    s = run(s, set((p) => ({ ...p, weightPocketDepth: 4 }), "weightPocketDepth", 1000), set((p) => ({ ...p, weightPocketDepth: 4.5 }), "weightPocketDepth", 1100))
    const typed = s.present
    const a = analyze({ kind: "baseplate", params: typed }, DEFAULT_BED_AREA, { revision: revisionOf(typed), lastEdited: "baseplate.weightPocketDepth" })
    const d = a.diagnostics.find((x) => x.rule === "baseplate.weighted.seat")!
    const first = a.repairs.find((r) => r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(d)))!
    expect(first.id.startsWith("baseplate.weightPocketDepth=")).toBe(false)
    const stale = run(s, set(repairUpdate(first, "baseplate", first.revision, first.revision + 1, typed), undefined, 1150))
    expect(stale.present).toBe(typed)
    s = run(s, set(repairUpdate(first, "baseplate", first.revision, revisionOf(typed), typed), undefined, 1200))
    expect(s.past).toHaveLength(2)
    expect(errors(analyze({ kind: "baseplate", params: s.present }, DEFAULT_BED_AREA))).toEqual([])
    s = run(s, { type: "undo" })
    expect(s.present).toBe(typed)
    s = run(s, { type: "redo" })
    expect(errors(analyze({ kind: "baseplate", params: s.present }, DEFAULT_BED_AREA))).toEqual([])
  })
})

describe("connections (parâmetros de conexão, posição dos conectores)", () => {
  // 7 × 3 on the 260 mm bed: two pieces, one seam.
  const SPLIT: Partial<BaseplateParams> = { cellsX: 7, cellsY: 3, splitMode: "auto" }

  it("screws on a low Frame: the kept cause, and 'Aplicar configurações compatíveis' (tall Frame) as a verified patch", () => {
    const part = plate({ ...SPLIT, joinMethod: "screws" })
    const [d] = of(part, "baseplate.join")
    expect(messageText(d.message)).toMatch(/^Parafusos na base vazada exigem a Frame alta/)
    expect(d.fields.map(fieldKey)).toEqual(["baseplate.joinMethod", "baseplate.profileStart"])
    const a = analyze(part, DEFAULT_BED_AREA)
    const offer = a.repairs.find((r) => r.id === "baseplate.screws.compatible")!
    expect(messageText(offer.label)).toBe("Aplicar configurações compatíveis (Frame alta, perfil a 7,1 mm)")
    expect(messageText(offer.label, "en")).toBe("Apply compatible settings (tall Frame, profile at 7,1 mm)")
    expect(offer.patch).toEqual({ part: "baseplate", set: { profileStart: 7.1 } })
    expect(checkRepairs(part, d)).toContain("baseplate.screws.compatible")
    expect(errors(analyze(applyPatch(part, offer.patch), DEFAULT_BED_AREA))).toEqual([])
  })

  it("the offer follows the current plate: Weighted asks for the pocket (5.1 mm), lightweight for the floor", () => {
    const weighted = plate({ ...SPLIT, joinMethod: "screws", style: "weighted" })
    const r = analyze(weighted, DEFAULT_BED_AREA).repairs.find((x) => x.id === "baseplate.screws.compatible")!
    expect(r.patch).toEqual({ part: "baseplate", set: { weightPocketDepth: 5.1 } })
    expect(messageText(r.label)).toBe("Aplicar configurações compatíveis (bolso do peso de 5,1 mm)")
    const tall = plate({ ...SPLIT, joinMethod: "screws", profileStart: 7.1 })
    expect(errors(analyze(tall, DEFAULT_BED_AREA))).toEqual([])
    expect(analyze(applyPatch(tall, { part: "baseplate", set: { style: "weighted" } }), DEFAULT_BED_AREA).repairs.map((x) => x.id)).toContain("baseplate.screws.compatible")
  })

  it("inactive without a seam (unsplit plate) or without a method", () => {
    expect(of(plate({ ...SPLIT, joinMethod: "screws", splitMode: "off" }), "baseplate.join")).toEqual([])
    expect(of(plate({ joinMethod: "screws" }), "baseplate.join")).toEqual([])
    expect(of(plate({ ...SPLIT, joinMethod: "none" }), "baseplate.join")).toEqual([])
  })

  it("a seam without a position names the method, the seam and the reason; another method or no connection", () => {
    // A Frame's 4.3 mm walls can't hold a butterfly.
    const part = plate({ ...SPLIT, joinMethod: "butterfly" })
    const [d] = of(part, "baseplate.joints")
    // The head, then the reasons as details: one sentence once joined.
    expect([d.message, ...(d.details ?? [])].map((m) => messageText(m)).join(" ")).toMatch(/^O plano atual não encontrou posição para borboleta na emenda 1–2: .+\.$/)
    expect(messageText(d.details!.at(-1)!, "en")).toMatch(/\.$/)
    expect(d.entities).toEqual([
      { kind: "seam", id: "1-2" },
      { kind: "piece", id: "1" },
      { kind: "piece", id: "2" },
    ])
    const ids = checkRepairs(part, d)
    expect(ids).toContain("baseplate.joinMethod=clip")
    expect(ids[ids.length - 1]).toBe("baseplate.joinMethod=none")
  })

  it("a manual plan can be re-planned automatically", () => {
    const part = plate({ ...SPLIT, joinMethod: "butterfly", splitMode: "manual", cutsX: [3], cutsY: [] })
    const [d] = of(part, "baseplate.joints")
    expect(d.instance).toBe("1-2")
    expect(analyze(part, DEFAULT_BED_AREA).repairs.map((r) => r.id)).toContain("baseplate.joinMethod=clip")
  })

  it("a join numeric parameter error ranks the numeric repair ahead of swapping joinMethod", () => {
    const part = plate({ ...SPLIT, joinMethod: "clip", clipClearance: 0.5 })
    const [d] = of(part, "baseplate.join")
    const ids = checkRepairs(part, d)
    expect(ids[0]).toBe("baseplate.clipClearance=0.1")
    const methodIdx = ids.findIndex((id) => id.startsWith("baseplate.joinMethod="))
    expect(methodIdx).toBeGreaterThan(0)
    expect(ids[ids.length - 1]).toBe("baseplate.joinMethod=none")
  })
})
