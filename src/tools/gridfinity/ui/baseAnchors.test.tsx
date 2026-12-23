import { DOMParser } from "@xmldom/xmldom"
import { renderToString as renderPlain } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { BaseplatePanel } from "./BaseplatePanel"
import { RepairButtons } from "./Diagnostics"
import { LidPanel } from "./LidPanel"
import { DiagnosticsContext, anchorId, type DiagnosticsUI } from "./diagnosticsContext"
import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_LID, type LidParams } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { fieldKey, type Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { formatMessage } from "@/tools/gridfinity/core/project/messages"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { IntlProvider } from "@/i18n/testing"
import type { ReactNode } from "react"

const renderToString = (node: ReactNode) => renderPlain(<IntlProvider>{node}</IntlProvider>)

const ui = (analysis: Analysis) => ({ analysis, focus: null, requestFocus: () => {}, claim: () => false, applyRepair: () => {}, leaveVase: () => {}, dragging: false }) as unknown as DiagnosticsUI
const noop = () => {}

function plateMarkup(p: BaseplateParams, analysis: Analysis): string {
  const over = analysis.diagnostics.some((d) => d.rule === "project.preflight")
  const summary = (() => {
    try {
      return over ? null : baseplateSummary(withBedArea(p, DEFAULT_BED_AREA))
    } catch {
      return null
    }
  })()
  return renderToString(
    <DiagnosticsContext.Provider value={ui(analysis)}>
      <BaseplatePanel params={p} summary={summary} onChange={noop} bedArea={DEFAULT_BED_AREA} onExportClipKit={noop} overBudget={over} />
    </DiagnosticsContext.Provider>
  )
}

function lidMarkup(p: LidParams, analysis: Analysis): string {
  return renderToString(
    <DiagnosticsContext.Provider value={ui(analysis)}>
      <LidPanel params={p} onChange={noop} />
    </DiagnosticsContext.Provider>
  )
}

function unreachable(markup: string, analysis: Analysis): string[] {
  const collapsed = [...markup.matchAll(/data-fields="([^"]*)"/g)].flatMap((m) => m[1].split(" "))
  return analysis.diagnostics
    .filter((d) => d.severity !== "info" && d.fields.length && d.fields[0].part !== "project")
    .map((d) => fieldKey(d.fields[0]))
    .filter((key) => !markup.includes(`id="${anchorId(key)}"`) && !collapsed.includes(key))
}

const W: Partial<BaseplateParams> = { style: "weighted", magnetHoles: true }
const plates: [string, Partial<BaseplateParams>][] = [
  ["cells 2.5", { cellsX: 2.5 }],
  ["profile NaN", { profileStart: Number.NaN }],
  ["align bad", { alignX: "middle" as never, fitWidth: 200 }],
  ["off cells outside", { offCells: [[9, 9]] }],
  ["every cell off", { cellsX: 1, cellsY: 1, offCells: [[0, 0]] }],
  ["island", { cellsX: 3, cellsY: 1, offCells: [[1, 0]] }],
  ["manual count beyond the drawer", { sizing: "drawer", drawerFill: "manual", fitWidth: 84, fitDepth: 84 }],
  ["automatic drawer count from an edited file", { sizing: "drawer", fitWidth: 420, fitDepth: 84 }],
  ["no usable drawer width", { sizing: "drawer", fitWidth: 0, fitDepth: 84 }],
  ["negative clearance", { sizing: "drawer", fitWidth: 126, fitDepth: 84, drawerClearance: -1 }],
  ["large drawer", { sizing: "drawer", cellsX: 20, cellsY: 20, fitWidth: 840, fitDepth: 840 }],
  ["drawer narrower than the grid", { fitWidth: 100 }],
  ["profile −1", { profileStart: -1 }],
  ["weighted values", { ...W, weightSlotWidth: 0 }],
  ["pocket through the floor", { ...W, weightPocketDepth: 7 }],
  ["magnet through the floor", { ...W, magnetDepth: 7 }],
  ["pocket wider than the cell", { ...W, weightPocketSize: 45 }],
  ["chamfer ≥ depth", { ...W, magnetChamfer: 3 }],
  ["ribs 0", { ...W, magnetStyle: "ribs", magnetRibCount: 1 }],
  ["thumbscrew + lightweight", { ...W, thumbscrewHoles: true, lightweight: true }],
  ["thumbscrew + mount cells", { ...W, thumbscrewHoles: true, mountStyle: "countersink", mountCells: "all" }],
  ["light wall below the minimum", { lightweight: true, lightWall: 0.5 }],
  ["light under the magnet", { ...W, lightweight: true, magnetDepth: 6 }],
  ["manual cuts outside", { cellsX: 7, splitMode: "manual", cutsX: [9], cutsY: [] }],
  ["no automatic split", { cellsX: 7, fitWidth: 600, alignX: "start", splitMode: "auto" }],
  ["mount cells on a Frame", { mountStyle: "countersink", mountCells: "all" }],
  ["mount nowhere", { mountStyle: "countersink", mountCells: "none", mountPadding: false }],
  ["screws on a low Frame", { cellsX: 7, cellsY: 3, splitMode: "auto", joinMethod: "screws" }],
  ["butterflies on a Frame", { cellsX: 7, cellsY: 3, splitMode: "auto", joinMethod: "butterfly" }],
  ["clip clearance", { cellsX: 7, cellsY: 3, splitMode: "auto", joinMethod: "clip", clipClearance: 0.5 }],
  ["pocket opens the seats", { ...W, weightPocketSize: 30, weightPocketDepth: 4.5 }],
  ["chamfer through the side", { ...W, magnetDepth: 6.3, magnetChamfer: 6.2 }],
  ["chamfer thin to the light cut", { ...W, lightweight: true, magnetChamfer: 1.5, magnetDepth: 3 }],
  ["whole plate over the bed", { cellsX: 7, cellsY: 7, splitMode: "off" }],
]

describe("baseplate: every target reachable", () => {
  for (const [name, patch] of plates) {
    it(name, () => {
      const p = { ...DEFAULT_BASEPLATE, ...patch } as BaseplateParams
      const a = analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA)
      expect(a.diagnostics.filter((d) => d.severity !== "info").length, `${name} has a finding`).toBeGreaterThan(0)
      expect(unreachable(plateMarkup(p, a), a)).toEqual([])
    })
  }

  it("describes the base style only when there is a note for its inactive features", () => {
    for (const magnetHoles of [false, true]) {
      const p = { ...DEFAULT_BASEPLATE, magnetHoles }
      const html = plateMarkup(p, analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA))
      const doc = new DOMParser({ onError: () => {} }).parseFromString(`<div>${html}</div>`, "text/html")
      const id = anchorId("baseplate.style")
      expect(doc.getElementById(id)?.getAttribute("aria-describedby") || null).toBe(magnetHoles ? `${id}-estado` : null)
      expect(!!doc.getElementById(`${id}-estado`)).toBe(magnetHoles)
    }
  })

  it("the join method's diagnostic anchors on the focusable control with a linked aria-describedby message", () => {
    const p = { ...DEFAULT_BASEPLATE, cellsX: 7, cellsY: 3, splitMode: "auto", joinMethod: "screws" } as BaseplateParams
    const a = analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA)
    const joinDiag = a.diagnostics.find((d) => d.fields.some((f) => fieldKey(f) === "baseplate.joinMethod"))!
    expect(joinDiag).toBeDefined()
    const html = plateMarkup(p, a)
    const doc = new DOMParser({ onError: () => {} }).parseFromString(`<div>${html}</div>`, "text/html")
    const target = doc.getElementById(anchorId("baseplate.joinMethod"))
    expect(target).toBeTruthy()
    expect(target?.getAttribute("aria-invalid")).toBe("true")
    expect(["select", "input", "textarea"]).toContain(target?.tagName.toLowerCase())
    const describedIds = (target?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
    expect(describedIds.length).toBeGreaterThan(0)
    const description = describedIds.map((id) => doc.getElementById(id)?.textContent?.trim() ?? "").join(" ")
    expect(description).toContain(formatMessage(joinDiag.message))
    const repair = "Aplicar configurações compatíveis (Frame alta, perfil a 7,1 mm)"
    expect(html).not.toContain(repair)
    expect(doc.getElementById(describedIds[0])?.getAttribute("class")).toContain("sr-only")
    const actions = renderToString(
      <DiagnosticsContext.Provider value={ui(a)}>
        <RepairButtons d={joinDiag} />
      </DiagnosticsContext.Provider>
    )
    expect(actions).toContain(repair)
  })

  it("the thumbscrew switch stays reachable on the lightweight plate while it is on", () => {
    const on = { ...DEFAULT_BASEPLATE, ...W, thumbscrewHoles: true, lightweight: true } as BaseplateParams
    expect(plateMarkup(on, analyze({ kind: "baseplate", params: on }, DEFAULT_BED_AREA))).toContain(`id="${anchorId("baseplate.thumbscrewHoles")}"`)
    const off = { ...on, thumbscrewHoles: false }
    expect(plateMarkup(off, analyze({ kind: "baseplate", params: off }, DEFAULT_BED_AREA))).not.toContain(`id="${anchorId("baseplate.thumbscrewHoles")}"`)
  })

  it("dormant states keep values and say why: the pocket under the lightweight cut, Weighted options on a Frame", () => {
    const light = { ...DEFAULT_BASEPLATE, ...W, lightweight: true } as BaseplateParams
    expect(plateMarkup(light, analyze({ kind: "baseplate", params: light }, DEFAULT_BED_AREA))).toContain("Inativo na base leve: o vão sob cada célula substitui o bolso do peso")
    const frame = { ...DEFAULT_BASEPLATE, magnetHoles: true, thumbscrewHoles: true } as BaseplateParams
    expect(plateMarkup(frame, analyze({ kind: "baseplate", params: frame }, DEFAULT_BED_AREA))).toContain("Inativo na Frame: furos de ímã, thumbscrew (valores guardados; voltam na Weighted).")
  })

  it("impossible auto-split does not also claim the whole plate fits the bed", () => {
    const blocked: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 7, cellsY: 3, fitWidth: 600, fitDepth: 400, alignX: "end", alignY: "start", splitMode: "auto" }
    const blockedHtml = plateMarkup(blocked, analyze({ kind: "baseplate", params: blocked }, DEFAULT_BED_AREA))
    expect(blockedHtml).toContain("Nenhuma divisão cabe na mesa")
    expect(blockedHtml).not.toContain("A base inteira cabe na mesa — nenhum corte necessário.")

    const fits: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 3, cellsY: 2, splitMode: "auto" }
    expect(plateMarkup(fits, analyze({ kind: "baseplate", params: fits }, DEFAULT_BED_AREA))).toContain("A base inteira cabe na mesa — nenhum corte necessário.")
  })
})

const lids: [string, Partial<LidParams>][] = [
  ["cells off the subdivision", { footDivision: 2, cellsX: 1.25 }],
  ["flat top too low", { top: "flat", floorTop: 5 }],
  ["truncation", { topTruncation: 3 }],
  ["profile −1", { profileStart: -1 }],
  ["sub-grid floor", { footDivision: 4, floorTop: 4 }],
  ["thin wall to the foot", { floorTop: 3 }],
  ["magnet floor", { magnetDepth: DEFAULT_LID.floorTop - 0.5 }],
  ["recess on quarter feet", { footStyle: "recessed", footDivision: 4 }],
  ["recess roof", { footStyle: "recessed", floorTop: 4 }],
  ["magnet over the recess", { footStyle: "recessed", magnetDepth: 3 }],
  ["over the bed", { cellsX: 8 }],
]

describe("lid: every target reachable, magnet states", () => {
  for (const [name, patch] of lids) {
    it(name, () => {
      const p = { ...DEFAULT_LID, ...patch } as LidParams
      const a = analyze({ kind: "lid", params: p }, name === "over the bed" ? { bedWidth: 220, bedDepth: 220 } : DEFAULT_BED_AREA)
      expect(a.diagnostics.filter((d) => d.severity !== "info").length, `${name} has a finding`).toBeGreaterThan(0)
      expect(unreachable(lidMarkup(p, a), a)).toEqual([])
    })
  }

  it("magnets without a whole cell: the switch stays, the reason replaces the depth", () => {
    const p = { ...DEFAULT_LID, footDivision: 2, cellsX: 0.5, cellsY: 1 }
    const a = analyze({ kind: "lid", params: p }, DEFAULT_BED_AREA)
    expect(formatMessage(a.availability["lid.magnets"].state === "available" ? { key: "" } : a.availability["lid.magnets"].reason)).toBe("Furos de ímã exigem pelo menos uma célula inteira.")
    const html = lidMarkup(p, a)
    expect(html).toContain(`id="${anchorId("lid.magnets")}"`)
    expect(html).toContain("Furos de ímã exigem pelo menos uma célula inteira.")
    expect(html).not.toContain(`id="${anchorId("lid.magnetDepth")}"`)
  })

  it("magnets with a flat top: inactive, the preference kept, the way back offered", () => {
    const p = { ...DEFAULT_LID, top: "flat" as const, floorTop: 6 }
    const a = analyze({ kind: "lid", params: p }, DEFAULT_BED_AREA)
    const html = lidMarkup(p, a)
    expect(html).toContain("Inativo com topo plano (a preferência fica guardada).")
    expect(html).toContain("Voltar a Receptor")
    // An absurd depth stays a dormant value on a flat top.
    expect(analyze({ kind: "lid", params: { ...p, magnetDepth: 99 } }, DEFAULT_BED_AREA).diagnostics.filter((d) => d.severity === "error")).toEqual([])
  })
})
