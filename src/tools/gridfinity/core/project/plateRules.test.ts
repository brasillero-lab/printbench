import { describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_LID, type LidParams } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyzePart, applyPatch, certified, diagnosticKey, fieldKey, type Analysis, type Diagnostic, type Rule } from "./diagnostics"
import type { StoredPart } from "./part"
import { PLATE_RULES } from "./plateRules"
import { analyze } from "./rules"

const P = DEFAULT_BED_AREA
const plate = (p: Partial<BaseplateParams>): StoredPart => ({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, ...p } as BaseplateParams })
const lid = (p: Partial<LidParams>): StoredPart => ({ kind: "lid", params: { ...DEFAULT_LID, ...p } as LidParams })
const errors = (a: Analysis) => a.diagnostics.filter((d) => d.severity === "error")
const find = (part: StoredPart, rule: string) => analyze(part, P).diagnostics.filter((d) => d.rule === rule)

function checkRepairs(part: StoredPart, d: Diagnostic): string[] {
  const a = analyze(part, P)
  const before = new Set(errors(a).map(diagnosticKey))
  const repairs = a.repairs.filter((r) => r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(d)))
  for (const r of repairs) {
    const next = applyPatch(part, r.patch)
    const after = analyze(next, P)
    expect(after.diagnostics.some((x) => diagnosticKey(x) === diagnosticKey(d)), `${r.id} clears ${diagnosticKey(d)}`).toBe(false)
    expect(errors(after).filter((x) => !before.has(diagnosticKey(x))).map(diagnosticKey), `${r.id} adds no error`).toEqual([])
    const changed = new Set(r.changed.map((f) => String(f.field)))
    for (const [k, v] of Object.entries(part.params)) if (!changed.has(k)) expect((next.params as unknown as Record<string, unknown>)[k], `${r.id} keeps ${k}`).toEqual(v)
  }
  return repairs.map((r) => r.id)
}

const W: Partial<BaseplateParams> = { style: "weighted", magnetHoles: true }

/** [name, trigger, rule, first field, text, a valid neighbour, an inactive variant (or null), a repair id expected]. */
type Case = [string, StoredPart, string, string, RegExp, StoredPart, StoredPart | null, string]
const cases: Case[] = [
  ["cells not whole", plate({ cellsX: 2.5 }), "baseplate.grid", "baseplate.cellsX", /^Largura e profundidade devem ser inteiros ≥ 1\.$/, plate({ cellsX: 3 }), null, "baseplate.cells=3x2"],
  ["profile NaN", plate({ profileStart: Number.NaN }), "baseplate.values", "baseplate.profileStart", /^Valor inválido: folga abaixo do perfil\.$/, plate({ profileStart: 0 }), null, "baseplate.profileStart=0.35"],
  ["off cell outside", plate({ offCells: [[9, 9]] }), "baseplate.outline", "baseplate.offCells", /fora da grade 3 × 2: \(10, 10\)/, plate({ offCells: [[2, 1]] }), null, "baseplate.offCells.inside"],
  ["no cell on", plate({ cellsX: 1, cellsY: 1, offCells: [[0, 0]] }), "baseplate.outline", "baseplate.offCells", /^Ligue pelo menos uma célula da base\.$/, plate({ cellsX: 1, cellsY: 1 }), null, "baseplate.offCells.restore"],
  ["island", plate({ cellsX: 3, cellsY: 1, offCells: [[1, 0]] }), "baseplate.islands", "baseplate.offCells", /formar uma peça só/, plate({ cellsX: 3, cellsY: 1, offCells: [[2, 0]] }), null, "baseplate.offCells.join:1,0"],
  // Boundary: 126 = 3 × 42.
  ["drawer narrower", plate({ fitWidth: 125.9 }), "baseplate.drawer", "baseplate.fitWidth", /^A largura externa \(125,9 mm\) é menor que 3 × 42 = 126 mm\. Cabem no máximo 2 células\.$/, plate({ fitWidth: 126 }), plate({ fitWidth: 0 }), "baseplate.cellsX=2"],
  ["profile −1", plate({ profileStart: -1 }), "baseplate.drawer", "baseplate.profileStart", /^O início do perfil não pode ser negativo\.$/, plate({ profileStart: 0 }), null, "baseplate.profileStart=0.35"],
  ["weighted measure 0", plate({ ...W, weightSlotWidth: 0 }), "baseplate.weighted.values", "baseplate.weightSlotWidth", /maiores que 0/, plate({ ...W, weightSlotWidth: 0.1 }), plate({ weightSlotWidth: 0 }), "baseplate.weightSlotWidth=8.5"],
  // Boundary: the pocket must stay below the floor (6.4).
  ["pocket through the floor", plate({ ...W, weightPocketDepth: 6.4 }), "baseplate.weighted", "baseplate.weightPocketDepth", /^O bolso do peso \(6,4 mm\) atravessaria o piso \(6,4 mm\)\.$/, plate({ ...W, magnetHoles: false, weightPocketDepth: 6.39 }), plate({ ...W, weightPocketDepth: 6.4, lightweight: true }), "baseplate.weightedFloor=6.45"],
  ["magnet through the floor", plate({ ...W, magnetDepth: 6.4 }), "baseplate.weighted", "baseplate.magnetDepth", /^O furo de ímã \(6,4 mm\) atravessaria o piso/, plate({ ...W, magnetDepth: 6.35, weightPocketDepth: 1 }), plate({ ...W, magnetDepth: 6.4, magnetHoles: false }), "baseplate.magnetDepth=6.35"],
  ["pocket wider than the cell", plate({ ...W, weightPocketSize: 42 }), "baseplate.weighted", "baseplate.weightPocketSize", /não cabe na célula de 42 mm/, plate({ ...W, magnetHoles: false, weightPocketSize: 41.9 }), plate({ ...W, weightPocketSize: 42, lightweight: true }), "baseplate.pocketShape=default"],
  ["chamfer ≥ depth", plate({ ...W, magnetChamfer: 2.4 }), "baseplate.magnetHole", "baseplate.magnetChamfer", /precisa ser menor que a profundidade do ímã/, plate({ ...W, magnetChamfer: 1.85, magnetDepth: 2.4 }), plate({ ...W, magnetChamfer: 2.4, magnetHoles: false }), "baseplate.magnetChamfer.off"],
  ["ribs count", plate({ ...W, magnetStyle: "ribs", magnetRibCount: 2 }), "baseplate.magnetHole", "baseplate.magnetRibCount", /nervuras deve ser um inteiro de 3 a 30/, plate({ ...W, magnetStyle: "ribs", magnetRibCount: 3 }), plate({ ...W, magnetStyle: "round", magnetRibCount: 2 }), "baseplate.magnetRibCount=8"],
  ["thumbscrew + lightweight", plate({ ...W, thumbscrewHoles: true, lightweight: true }), "baseplate.thumbscrew", "baseplate.thumbscrewHoles", /não combina com a base leve/, plate({ ...W, thumbscrewHoles: true }), plate({ ...W, thumbscrewHoles: true, lightweight: true, style: "frame" }), "baseplate.lightweight.off"],
  ["thumbscrew + mount cells", plate({ ...W, thumbscrewHoles: true, mountStyle: "countersink", mountCells: "all" }), "baseplate.thumbscrew", "baseplate.thumbscrewHoles", /usam o centro da célula/, plate({ ...W, thumbscrewHoles: true, mountStyle: "countersink", mountCells: "none" }), null, "baseplate.mount=none"],
  ["light wall below the minimum", plate({ lightweight: true, lightWall: 0.89 }), "baseplate.light", "baseplate.lightWall", /mais fina que a parede mínima/, plate({ lightweight: true, lightWall: 0.9 }), plate({ lightWall: 0.89 }), "baseplate.lightWall=0.9"],
  ["light under the magnet", plate({ ...W, lightweight: true, magnetDepth: 5.5 }), "baseplate.light", "baseplate.lightMinFloor", /sob o ímã/, plate({ ...W, lightweight: true, magnetDepth: 5.4 }), null, "baseplate.weightedFloor=6.5"],
  ["manual cuts outside", plate({ cellsX: 7, splitMode: "manual", cutsX: [9], cutsY: [] }), "baseplate.split", "baseplate.cutsX", /^Os cortes em X devem ficar entre as células \(1 a 6\)\.$/, plate({ cellsX: 7, splitMode: "manual", cutsX: [6], cutsY: [] }), plate({ cellsX: 7, splitMode: "off", cutsX: [9], cutsY: [] }), "baseplate.cuts.valid"],
  ["no automatic split", plate({ cellsX: 7, fitWidth: 600, alignX: "start", splitMode: "auto" }), "baseplate.split", "baseplate.splitMode", /^Nenhuma divisão cabe na mesa de 260 mm × 260 mm: a coluna da direita, com 306 mm de margem impressa, mede 348 mm/, plate({ cellsX: 7, fitWidth: 470, alignX: "start", splitMode: "auto" }), plate({ cellsX: 7, fitWidth: 600, alignX: "start", splitMode: "off" }), "baseplate.fitWidth=0"],
  ["mount cells on a Frame", plate({ mountStyle: "countersink", mountCells: "all" }), "baseplate.mount", "baseplate.mountCells", /Use furos nas margens impressas ou a base com piso/, plate({ ...W, mountStyle: "countersink", mountCells: "all", mountPadding: false }), plate({ mountStyle: "none", mountCells: "all" }), "baseplate.mount=padding"],
  ["mount nowhere", plate({ ...W, mountStyle: "countersink", mountCells: "none", mountPadding: false }), "baseplate.mount", "baseplate.mountPadding", /^Escolha onde ficam os furos de fixação\.$/, plate({ ...W, mountStyle: "countersink", mountCells: "all", mountPadding: false }), plate({ ...W, mountStyle: "none", mountPadding: false }), "baseplate.mountCells=corners"],
  ["lid cells off the subdivision", lid({ footDivision: 2, cellsX: 1.25 }), "lid.dimensions", "lid.cellsX", /múltiplos de 1\/2 de célula/, lid({ footDivision: 2, cellsX: 1.5 }), null, "lid.cells=1.5x1"],
  ["lid flat top too low", lid({ top: "flat", floorTop: 5.64 }), "lid.dimensions", "lid.floorTop", /^O topo plano precisa ficar pelo menos 0,9 mm acima dos pés/, lid({ top: "flat", floorTop: 5.65 }), null, "lid.floorTop=5.65"],
  ["lid truncation", lid({ topTruncation: 3 }), "lid.dimensions", "lid.topTruncation", /corte do topo deve ficar entre/, lid({ topTruncation: 1.9 }), lid({ top: "flat", floorTop: 6, topTruncation: 3 }), `lid.topTruncation=${DEFAULT_LID.topTruncation}`],
  ["lid sub-grid floor", lid({ footDivision: 4, floorTop: 5.6 }), "lid.dimensions", "lid.floorTop", /Com pés subdivididos o piso do receptor/, lid({ footDivision: 4, floorTop: 5.65 }), lid({ footDivision: 1, floorTop: 5.6 }), "lid.footDivision=1"],
  ["lid magnet floor", lid({ magnetDepth: DEFAULT_LID.floorTop - 0.89 }), "lid.magnets", "lid.magnetDepth", /deixaria só 0,89 mm de fundo/, lid({ magnetDepth: DEFAULT_LID.floorTop - 0.9 }), lid({ magnetDepth: DEFAULT_LID.floorTop - 0.89, top: "flat", floorTop: DEFAULT_LID.floorTop }), "lid.magnetDepth=" + String(+(DEFAULT_LID.floorTop - 0.9).toFixed(2))],
  ["lid recess on third feet", lid({ footStyle: "recessed", footDivision: 3 }), "lid.recess", "lid.footStyle", /faixa fixa de 4 mm do pé econômico não cabe/, lid({ footStyle: "recessed", footDivision: 2 }), lid({ footDivision: 3 }), "lid.footDivision=1"],
  ["lid recess roof", lid({ footStyle: "recessed", floorTop: 4.89, magnets: false }), "lid.recess", "lid.floorTop", /z ≥ 4,9 mm/, lid({ footStyle: "recessed", floorTop: 4.9, magnets: false }), lid({ floorTop: 4.89, magnets: false }), "lid.floorTop=4.9"],
  ["lid magnet over the recess", lid({ footStyle: "recessed", magnetDepth: 2.9 }), "lid.magnets", "lid.magnetDepth", /perto demais do rebaixo/, lid({ footStyle: "recessed", magnetDepth: 2.79 }), lid({ magnetDepth: 2.9 }), "lid.footStyle=solid"],
]

describe("loose islands", () => {
  it("block every export scope but never the preview, and the later checks still run on the islands", () => {
    const islands = plate({ cellsX: 3, cellsY: 1, offCells: [[1, 0]] })
    const a = analyze(islands, P)
    const d = a.diagnostics.find((x) => x.rule === "baseplate.islands")!
    expect(d.blocks).toEqual(["export", "beds", "set", "coupon"])
    expect(certified(a, "preview")).toBe(true)
    expect(certified(a, "export")).toBe(false)
    // A drawer fit 10 mm short of 3 cells (126 mm, spec) is reported beside the islands.
    const both = analyze(plate({ cellsX: 3, cellsY: 1, offCells: [[1, 0]], fitWidth: 116 }), P)
    expect(both.diagnostics.map((x) => x.rule)).toEqual(expect.arrayContaining(["baseplate.islands", "baseplate.drawer"]))
    expect(certified(both, "preview")).toBe(false)
    // An empty plate cannot be built: it still blocks the preview.
    expect(certified(analyze(plate({ cellsX: 1, cellsY: 1, offCells: [[0, 0]] }), P), "preview")).toBe(false)
  })
})

describe("row rules", () => {
  for (const [name, trigger, rule, field, re, valid, inactive, repair] of cases) {
    it(name, () => {
      const [d] = find(trigger, rule)
      expect(d, `${name}: ${rule}`).toBeDefined()
      expect(messageText(d.message)).toMatch(re)
      expect(fieldKey(d.fields[0])).toBe(field)
      expect(find(valid, rule), "valid side").toEqual([])
      if (inactive) expect(find(inactive, rule), "inactive").toEqual([])
      expect(checkRepairs(trigger, d)).toContain(repair)
    })
  }

})

describe("lid recess repairs", () => {
  it.each<[string, Partial<LidParams>, string, string[]]>([
    // Values before options, each repair leaving a valid lid when one exists.
    ["magnet", { magnetDepth: 2.9 }, "lid.magnets", ["lid.magnetDepth=2.75", "lid.floorTop=7.15", "lid.footStyle=solid"]],
    ["half-foot magnet", { footDivision: 2, floorTop: 6 }, "lid.magnets", ["lid.magnetDepth=2.1", "lid.floorTop=6.3", "lid.footStyle=solid"]],
    ["roof", { floorTop: 4.89, magnets: false }, "lid.recess", ["lid.floorTop=4.9", "lid.footStyle=solid"]],
    ["roof and magnet", { floorTop: 4.89 }, "lid.recess", ["lid.floorTop=6.65", "lid.footStyle=solid"]],
    ["third feet", { footDivision: 3 }, "lid.recess", ["lid.footDivision=2", "lid.footDivision=1", "lid.footStyle=solid"]],
    ["quarter feet on half cells", { footDivision: 4, cellsX: 1.5 }, "lid.recess", ["lid.footDivision=2", "lid.footStyle=solid"]],
    ["quarter cells", { footDivision: 4, cellsX: 1.25 }, "lid.recess", ["lid.footStyle=solid"]],
    ["quarter cells, low floor", { footDivision: 4, cellsX: 2.25, cellsY: 2.5, floorTop: 5.6, magnets: false }, "lid.recess", ["lid.footStyle=solid"]],
  ])("%s", (_, patch, rule, ids) => {
    const part = lid({ footStyle: "recessed", ...patch })
    expect(checkRepairs(part, find(part, rule)[0])).toEqual(ids)
  })

  it("states a minimum the rejected value does not meet", () => {
    const [d] = find(lid({ footStyle: "recessed", magnetDepth: 2.8 }), "lid.magnets")
    expect(messageText(d.message)).toContain("(z = 4,2 mm) precisa ficar em z ≥ 4,21 mm")
  })
})

describe("availability", () => {
  it("dormant states with their reasons; the values are kept", () => {
    const of = (part: StoredPart, key: string) => {
      const av = analyze(part, P).availability[key]
      return av && av.state !== "available" ? [av.state, messageText(av.reason)] : null
    }
    expect(of(plate({ ...W, lightweight: true }), "baseplate.weightPocketDepth")).toEqual(["dormant", "Inativo na base leve: o vão sob cada célula substitui o bolso do peso (valor guardado)."])
    expect(of(plate({ fitWidth: 126 }), "baseplate.alignX")).toEqual(["dormant", "Sem sobra na largura: o alinhamento não muda nada."])
    expect(of(plate({ fitWidth: 130 }), "baseplate.alignX")).toBeNull()
    expect(of(plate({ lightweight: true }), "baseplate.lightweight")).toEqual(["dormant", "Sem sobra, nada muda: a Frame já é vazada."])
    expect(of(plate({ thumbscrewHoles: true }), "baseplate.thumbscrewHoles")).toEqual(["dormant", "Inativo na Frame: thumbscrew (valores guardados; voltam na Weighted)."])
    expect(of(plate({ splitMode: "off" }), "baseplate.joinMethod")).toEqual(["dormant", "Só vale quando a base é dividida."])
    expect(of(lid({ top: "flat", floorTop: 6 }), "lid.magnets")).toEqual(["dormant", "Inativo com topo plano (a preferência fica guardada)."])
    expect(of(lid({ footDivision: 2, cellsX: 0.5 }), "lid.magnets")).toEqual(["unavailable", "Furos de ímã exigem pelo menos uma célula inteira."])
    expect(of(lid({}), "lid.magnets")).toBeNull()
    const en = analyze(plate({ magnetHoles: true, thumbscrewHoles: true, screwHoles: true }), P).availability["baseplate.style"]
    expect(en.state !== "available" && messageText(en.reason, "en")).toBe("Inactive on the Frame: magnet holes, thumbscrew, screw holes (values kept; they return on the Weighted).")
  })

  it("a Weighted value kept on a Frame is not validated (dormant), and comes back with Weighted", () => {
    const frame = plate({ weightPocketDepth: 99, magnetHoles: true })
    expect(errors(analyze(frame, P))).toEqual([])
    expect(find(applyPatch(frame, { part: "baseplate", set: { style: "weighted" } }), "baseplate.weighted").length).toBe(1)
  })
})

describe("only active features are validated", () => {
  it("a whole Weighted plate with thumbscrews keeps a dormant screwed join; on a seam the pair is refused with its repairs", () => {
    const whole = plate({ cellsX: 2, cellsY: 2, style: "weighted", thumbscrewHoles: true, joinMethod: "screws", splitMode: "off" })
    expect(errors(analyze(whole, P))).toEqual([])
    // Split on a 100 mm bed: the screws' heads and the thumbscrew's share the pocket.
    const split = plate({ cellsX: 3, cellsY: 2, style: "weighted", thumbscrewHoles: true, splitMode: "auto", joinMethod: "screws" })
    const a = analyze(split, { bedWidth: 100, bedDepth: 100 })
    const d = a.diagnostics.find((x) => x.rule === "baseplate.join")!
    expect(d.instance).toBe("screwsThumbscrew")
    expect(d.fields.map(fieldKey)).toEqual(["baseplate.joinMethod", "baseplate.thumbscrewHoles"])
    expect(a.repairs.filter((r) => r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(d))).map((r) => r.id)).toEqual(
      expect.arrayContaining(["baseplate.joinMethod=clip"])
    )
    // Refused by verification: screws would then need the 5.1 mm pocket.
    expect(a.repairs.map((r) => r.id)).not.toContain("baseplate.thumbscrewHoles.off")
  })

  it("dormant values do not block: a magnet depth without magnets, the pocket under the lightweight cut, an alignment without a fit, a mount's cells without a mount", () => {
    for (const p of [
      { style: "weighted" as const, magnetHoles: false, magnetDepth: 0 },
      { style: "weighted" as const, lightweight: true, weightPocketDepth: 0, weightPocketSize: 0, weightSlotWidth: 0, weightSlotDepth: 0 },
      { alignX: "middle" as never, fitWidth: 0 },
      { mountStyle: "none" as const, mountCells: "all" as const },
      // Dormant without a mount style, even when invalid.
      { mountStyle: "none" as const, mountCells: "bogus" as never },
      { lightweight: true, lightMinFloor: 0 },
    ]) {
      expect(errors(analyze(plate(p), P)), JSON.stringify(p)).toEqual([])
    }
    expect(errors(analyze(plate({ style: "weighted", magnetHoles: true, magnetDepth: 0 }), P)).length).toBe(1)
    expect(errors(analyze(plate({ style: "weighted", weightPocketDepth: 0 }), P)).length).toBe(1)
    expect(errors(analyze(plate({ mountStyle: "countersink", mountCells: "bogus" as never }), P)).map((d) => messageText(d.message))).toEqual(["Fixação inválida."])
  })

  it("lids: a flat top uses only its height; the magnet depth only with magnet holes", () => {
    expect(errors(analyze(lid({ top: "flat", floorTop: 6, topTruncation: 99, profileStart: Number.NaN, magnetDepth: Number.NaN }), P))).toEqual([])
    expect(errors(analyze(lid({ footDivision: 2, cellsX: 0.5, magnetDepth: Number.NaN }), P))).toEqual([])
    expect(errors(analyze(lid({ magnets: false, magnetDepth: 0 }), P))).toEqual([])
  })
})

describe("messages and anchors from the validation itself", () => {
  it("topTruncation NaN anchors to the truncation with its repair (it anchored to the floor: the text says 'topo')", () => {
    const part = lid({ topTruncation: Number.NaN })
    const [d] = find(part, "lid.dimensions")
    expect(d.instance).toBe("value.topTruncation")
    expect(d.fields.map(fieldKey)).toEqual(["lid.topTruncation"])
    expect(checkRepairs(part, d)).toEqual([`lid.topTruncation=${DEFAULT_LID.topTruncation}`])
  })

  it("a single column carries the padding of both sides: an 82 mm 1 × 1 on a 70 mm bed (it said 62 mm)", () => {
    const part = plate({ cellsX: 1, cellsY: 1, fitWidth: 82, splitMode: "auto" })
    const [d] = analyze(part, { bedWidth: 70, bedDepth: 70 }).diagnostics.filter((x) => x.rule === "baseplate.split")
    expect(messageText(d.message)).toBe("Nenhuma divisão cabe na mesa de 70 mm × 70 mm: a única coluna, com 40 mm de margem impressa, mede 82 mm e a menor peça possível já passa da mesa.")
    expect(d.fields.map(fieldKey)).toEqual(["baseplate.splitMode", "baseplate.fitWidth", "project.bedWidth", "project.bedDepth"])
  })

  it("value repairs rank ahead of option-off switches on baseplate rules", () => {
    const part = plate({ style: "weighted", thumbscrewHoles: true, thumbscrewClearance: -0.1 })
    const a = analyze(part, P)
    expect(a.repairs.map((r) => r.id)).toEqual(["baseplate.thumbscrewClearance=0.125", "baseplate.thumbscrewHoles.off"])
  })

  it("drawer fit too narrow: numeric repairs (cellsX / fitWidth) rank before disabling drawer fit (fitWidth=0)", () => {
    // fitWidth 40 < 1 cell: fitWidth=84 ranks ahead of 0 despite the larger change.
    const narrow = plate({ cellsX: 2, cellsY: 2, fitWidth: 40 })
    const [d1] = find(narrow, "baseplate.drawer")
    expect(checkRepairs(narrow, d1)).toEqual(["baseplate.fitWidth=84", "baseplate.fitWidth=0"])

    const oneCell = plate({ cellsX: 2, cellsY: 2, fitWidth: 50 })
    const [d2] = find(oneCell, "baseplate.drawer")
    const ids = checkRepairs(oneCell, d2)
    expect(ids.slice(0, 2)).toEqual(["baseplate.cellsX=1", "baseplate.fitWidth=84"])
    expect(ids[2]).toBe("baseplate.fitWidth=0")
  })

  it("weighted mount head error: raising weightedFloor ranks before disabling mountCells", () => {
    const part = plate({
      style: "weighted",
      weightedFloor: 2.5,
      weightPocketDepth: 1,
      weightSlotDepth: 1,
      magnetHoles: false,
      fitWidth: 160,
      mountStyle: "countersink",
      mountCells: "corners",
      mountPadding: true,
    })
    const [d] = find(part, "baseplate.mount")
    expect(d.instance).toBe("head")
    const ids = checkRepairs(part, d)
    expect(ids[0]).toMatch(/^baseplate\.weightedFloor=/)
    expect(ids).toContain("baseplate.mountCells=none")
    expect(ids.indexOf(ids[0])).toBeLessThan(ids.indexOf("baseplate.mountCells=none"))
  })

  it("split auto error with active drawer fit: disabling the axis fit ranks before turning splitMode off", () => {
    const part = plate({ cellsX: 7, fitWidth: 600, alignX: "start", splitMode: "auto" })
    const [d] = find(part, "baseplate.split")
    expect(d.instance).toBe("auto")
    const ids = checkRepairs(part, d)
    expect(ids).toEqual(["baseplate.fitWidth=0", "baseplate.splitMode=off"])
  })

  it("manual split invalid cuts (7×2 with cutsX: [9]): dropping invalid cuts ranks ahead of switching to auto split", () => {
    const part = plate({ cellsX: 7, cellsY: 2, splitMode: "manual", cutsX: [9] })
    const [d] = find(part, "baseplate.split")
    expect(d.instance).toBe("cutsX")
    const ids = checkRepairs(part, d)
    expect(ids).toEqual(["baseplate.cuts.valid", "baseplate.splitMode=auto"])
  })

  it("weighted thumbscrew + cell mount conflict + numeric drawer error: numeric drawer repairs rank ahead of mountCells=none (option: true)", () => {
    const part = plate({
      style: "weighted",
      cellsX: 4,
      cellsY: 2,
      fitWidth: 160,
      thumbscrewHoles: true,
      mountStyle: "countersink",
      mountCells: "corners",
      mountPadding: true,
    })
    const a = analyze(part, P)
    const ids = a.repairs.map((r) => r.id)
    expect(ids).toContain("baseplate.cellsX=3")
    expect(ids).toContain("baseplate.fitWidth=168")
    expect(ids).toContain("baseplate.mountCells=none")
    expect(ids.indexOf("baseplate.cellsX=3")).toBeLessThan(ids.indexOf("baseplate.mountCells=none"))
    expect(ids.indexOf("baseplate.fitWidth=168")).toBeLessThan(ids.indexOf("baseplate.mountCells=none"))
  })

  it("invalid-bed branch in splitRule tags splitMode=off as fallback and ranks it behind non-fallback repairs", () => {
    const part = plate({ cellsX: 4, cellsY: 2, splitMode: "auto", profileStart: 1 })
    const badBed = { bedWidth: 0, bedDepth: 260 }
    const splitRule = PLATE_RULES.find((r) => r.id === "baseplate.split")!
    const direct = splitRule.evaluate({
      requested: part,
      spec: { kind: "baseplate", params: withBedArea(part.params as BaseplateParams, badBed) },
      bedArea: badBed,
      resources: {},
    })
    const candidates = typeof direct.candidates === "function" ? direct.candidates() : (direct.candidates ?? [])
    const splitOff = candidates.find((c) => c.id === "baseplate.splitMode=off")
    expect(splitOff?.fallback).toBe(true)

    const sibling: Rule = {
      id: "baseplate.values",
      kinds: ["baseplate"],
      scopes: ["preview", "export", "beds", "set", "coupon"],
      evaluate: ({ requested }) => {
        const bp = requested.params as BaseplateParams
        if (bp.profileStart === 0) return {}
        const d: Diagnostic = {
          rule: "baseplate.values",
          instance: "synthetic",
          severity: "error",
          blocks: ["preview", "export", "beds", "set", "coupon"],
          fields: [{ part: "baseplate", field: "profileStart" }],
          entities: [],
          message: { key: "gridfinity.rules.baseplate.values.align" },
        }
        return {
          diagnostics: [d],
          candidates: [
            {
              id: "baseplate.profileStart=0",
              resolves: [{ rule: d.rule, instance: d.instance }],
              label: { key: "gridfinity.repairs.defaults" },
              patch: { part: "baseplate", set: { profileStart: 0 } },
            },
          ],
        }
      },
    }
    const analysis = analyzePart([splitRule, sibling], part, badBed, {}, { lastEdited: "baseplate.profileStart" })
    expect(analysis.repairs.map((r) => r.id)).toEqual(["baseplate.profileStart=0", "baseplate.splitMode=off"])
  })

  it("irregular unsplit plate measures its occupied footprint (no false bed overflow) and impossible auto-split blames the surviving padded edge", () => {
    const offCells: [number, number][] = [
      [0, 0],
      [0, 1],
      [0, 2],
      [6, 2],
    ]
    // 7 × 3 in 324 × 144 drawer, right/front aligned: first column (carrying 30 mm left padding) is disabled, so real solid is 252 × 144 mm and fits 260 × 260.
    const fitting = plate({ cellsX: 7, cellsY: 3, fitWidth: 324, fitDepth: 144, alignX: "end", alignY: "start", offCells, splitMode: "off" })
    expect(find(fitting, "project.bed")).toEqual([])

    // 600 × 400 drawer with the same mask: left 306 mm padding is on the deleted column, so the real blocker is the back row (42 + 274 = 316 mm).
    const blocked = plate({ cellsX: 7, cellsY: 3, fitWidth: 600, fitDepth: 400, alignX: "end", alignY: "start", offCells, splitMode: "auto" })
    const [d] = find(blocked, "baseplate.split")
    expect(d.instance).toBe("auto")
    expect(messageText(d.message)).toMatch(/a linha de trás, com 274 mm de margem impressa, mede 316 mm/)
    expect(d.fields.map(fieldKey)).toEqual(["baseplate.splitMode", "baseplate.fitDepth", "project.bedWidth", "project.bedDepth"])
    expect(checkRepairs(blocked, d)).toEqual(["baseplate.fitDepth=0", "baseplate.splitMode=off"])
  })
})
