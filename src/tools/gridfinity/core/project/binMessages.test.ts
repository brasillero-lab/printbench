import { beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { loadAllFonts } from "@/shared/text/fonts"
import { DEFAULT_BIN, lipSummary, type BinParams } from "@/tools/gridfinity/core/bin"
import type { Analysis, Diagnostic } from "./diagnostics"
import { analyze } from "./rules"

const run = (p: Partial<BinParams>): Analysis => analyze({ kind: "bin", params: { ...DEFAULT_BIN, ...p } }, DEFAULT_BED_AREA, { revision: 0 }, { fontsLoaded: true })
const find = (a: Analysis, rule: string, instance?: string): Diagnostic => {
  const d = a.diagnostics.find((x) => x.rule === rule && (instance === undefined || x.instance === instance))
  if (!d) throw new Error(`no ${rule}#${instance}: ${a.diagnostics.map((x) => `${x.rule}#${x.instance}`).join(", ")}`)
  return d
}
const both = (d: Diagnostic) => [messageText(d.message), messageText(d.message, "en")]

beforeAll(async () => {
  await loadAllFonts()
})

describe("bin messages follow the language", () => {
  it("grid, walls, lip and floor", () => {
    expect(both(find(run({ heightMode: "x" as BinParams["heightMode"] }), "bin.grid", "heightMode"))).toEqual(["Modo de altura inválido.", "Invalid height mode."])
    expect(both(find(run({ wallThickness: -1 }), "bin.walls", "positive"))).toEqual(["A parede deve ser maior que 0.", "The wall must be greater than 0."])
    expect(both(find(run({ lipStyle: "x" as BinParams["lipStyle"] }), "bin.lip", "style"))).toEqual(["Estilo de lip inválido.", "Invalid lip style."])
    expect(both(find(run({ floorTop: 30 }), "bin.floor", "cap"))).toEqual(["Piso limitado a 21 mm pela altura (pedido: 30 mm).", "Floor limited to 21 mm by the height (requested: 30 mm)."])
  })

  it("sliding lid and wall cutouts name the side", () => {
    const a = run({ slidingLid: true, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...DEFAULT_BIN.wallCutouts.front, enabled: true } } })
    expect(both(find(a, "bin.slidingLid", "cutout:front"))).toEqual([
      "O recorte da parede frente corta o encaixe da tampa deslizante (as ranhuras ou a frente que a tampa leva).",
      "The front wall cutout cuts into the sliding lid fit (the grooves or the front the lid carries).",
    ])
    expect(a.repairs.map((r) => messageText(r.label, "en"))).toContain("Turn off the front wall cutout")
  })

  it("thumbscrew, magnets and the rounded floor", () => {
    expect(both(find(run({ thumbscrew: true, footDivision: 2 }), "bin.thumbscrew", "feet"))[1]).toBe("The thumbscrew needs whole feet: with subdivided feet the cell center falls between feet.")
    expect(both(find(run({ holes: "magnet", magnetStyle: "x" as BinParams["magnetStyle"] }), "bin.holes"))).toEqual(["Tipo de furo do ímã inválido.", "Invalid magnet hole type."])
    expect(both(find(run({ floorFillet: -1 }), "bin.tray", "radius"))).toEqual(["O raio do fundo arredondado não pode ser negativo.", "The rounded floor radius can't be negative."])
  })

  it("bottom text and label tab text", () => {
    expect(both(find(run({ textFree: "Parafusos", textDepth: 0 }), "bin.text"))).toEqual(["A profundidade do texto deve ser maior que 0.", "The text depth must be greater than 0."])
    const tab = find(run({ tabStyle: "full", tabText: "M3 ✓" }), "bin.tabText")
    expect(messageText(tab.message, "en")).toMatch(/^Compartment 1: the Atkinson Hyperlegible Bold font doesn't have the character “✓”/)
  })

  it("vase mode: conflicts, repairs and dormant options", () => {
    const a = run({ vaseMode: true, solid: true })
    expect(both(find(a, "bin.vase.mode", "solid"))).toEqual(["O modo vaso não combina com o modo sólido.", "Vase mode doesn't combine with solid mode."])
    expect(a.repairs.map((r) => [messageText(r.label), messageText(r.label, "en")])).toContainEqual(["Desligar o modo sólido", "Turn off solid mode"])
    const tab = run({ vaseMode: true, tabStyle: "full" }).availability["bin.tabStyle"]
    expect(tab?.state).toBe("dormant")
    if (tab?.state === "dormant") expect(messageText(tab.reason, "en")).toBe("Inactive in vase mode: the vase body takes no label tab; the values are kept")
  })

  it("value repairs name the field in each language", () => {
    const a = run({ vaseMode: true, vaseExtrusionWidth: -1 })
    expect(a.repairs.map((r) => [messageText(r.label), messageText(r.label, "en")])).toContainEqual(["Usar largura de extrusão de 0,6 mm", "Set extrusion width to 0,6 mm"])
    expect(both(find(a, "bin.vase.domain", "vaseExtrusionWidth"))[1]).toBe("Vase mode extrusion width must be greater than 0 (it is -1 mm).")
  })

  it("the stacking explanation", () => {
    expect(lipSummary({ ...DEFAULT_BIN }).map((m) => messageText(m, "en"))[0]).toMatch(/^Full spec profile: bins from any generator stack locked sideways; the foot above sits 0,35 mm below the top of the body\.$/)
  })
})
