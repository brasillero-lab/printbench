import { DOMParser, type Element as XElement } from "@xmldom/xmldom"
import { renderToString as renderToStringRaw } from "react-dom/server"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"
import { describe, expect, it } from "vitest"

import { BaseplatePanel } from "./BaseplatePanel"
import { DiagnosticsContext, type DiagnosticsUI } from "./diagnosticsContext"
import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyze } from "@/tools/gridfinity/core/project/rules"

const renderToString = (el: ReactNode) => renderToStringRaw(<IntlProvider>{el}</IntlProvider>)

const noop = () => {}

function render(patch: Partial<BaseplateParams>) {
  const p = { ...DEFAULT_BASEPLATE, sizing: "drawer", cellsX: 10, cellsY: 9, ...patch } as BaseplateParams
  const analysis = analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA)
  const ui = { analysis, focus: null, requestFocus: noop, claim: () => false, applyRepair: noop, leaveVase: noop, dragging: false } as unknown as DiagnosticsUI
  const html = renderToString(
    <DiagnosticsContext.Provider value={ui}>
      <BaseplatePanel
        params={p}
        summary={baseplateSummary(withBedArea(p, DEFAULT_BED_AREA))}
        onChange={noop}
        bedArea={DEFAULT_BED_AREA}
        onExportClipKit={noop}
        showMargins
        onShowMargins={noop}
      />
    </DiagnosticsContext.Provider>
  )
  const doc = new DOMParser({ onError: noop }).parseFromString(`<div>${html}</div>`, "text/html")
  const all = (root: { getElementsByTagName(tag: string): ArrayLike<XElement> }) => Array.from(root.getElementsByTagName("*"))
  const slot = (name: string) => all(doc).find((el) => el.getAttribute("data-slot") === name)
  return { doc, all, margins: slot("plate-margins"), summary: slot("drawer-summary") }
}

const text = (el: { textContent: string | null } | undefined | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()

describe("baseplate by drawer: printed margins as a subgroup of Dimensões", () => {
  it("450 × 380 mm: the summary keeps grid and base apart; labels stay fixed as margins change", () => {
    const { doc, all, margins, summary } = render({ fitWidth: 450, fitDepth: 380 })
    expect(text(summary)).toContain("10 × 9 células")
    expect(text(summary)).toContain("420 × 378 mm")
    expect(text(summary)).toContain("Base pronta450 × 380 mm")
    expect(text(summary)).not.toContain("Margens")

    expect(margins?.tagName.toLowerCase()).toBe("section")
    expect(margins?.hasAttribute("data-parameter-group")).toBe(false)
    expect(margins?.parentNode && (margins.parentNode as XElement).getAttribute("id")).toBe("sec-base-grade")
    const title = doc.getElementById(margins!.getAttribute("aria-labelledby")!)
    expect(title?.tagName.toLowerCase()).toBe("h3")
    expect(text(title)).toBe("Margens impressas")

    const toggle = all(margins!).find((el) => el.getAttribute("aria-label") === "Realçar margens no 3D")
    expect(toggle?.getAttribute("aria-pressed")).toBe("true")
    expect(toggle?.parentNode).toBe(title?.parentNode)

    const groups = all(margins!).filter((el) => el.getAttribute("aria-label")?.startsWith("Alinhamento em"))
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Alinhamento em X", "Alinhamento em Y"])
    expect(margins?.hasAttribute("data-parameter-subgroup")).toBe(true)
    expect(text(margins)).toContain("Largura")
    expect(text(margins)).toContain("Profundidade")
    expect(text(margins)).not.toContain("mm")
    expect(text(render({ fitWidth: 461.5, fitDepth: 387.25 }).margins)).toBe(text(margins))
  })

  it("only the axis with leftover shows a position, independent of alignment", () => {
    const { margins } = render({ fitWidth: 450, fitDepth: 378 })
    expect(text(margins)).toContain("Largura")
    expect(text(margins)).not.toContain("Profundidade")
    const back = render({ fitWidth: 420, fitDepth: 380, alignY: "end" })
    expect(text(back.margins)).toContain("Profundidade")
    expect(text(back.margins)).not.toContain("mm")
    expect(text(back.margins)).not.toContain("Largura")
  })

  it("a changed position with no leftover stays reachable for ↺, without the 3D highlight", () => {
    const { all, margins, summary } = render({ fitWidth: 420, fitDepth: 378, alignX: "start" })
    expect(text(summary)).toContain("A grade ocupa toda a base.")
    expect(text(margins).match(/Sem sobra/g)).toHaveLength(1)
    expect(all(margins!).some((el) => el.getAttribute("aria-label") === "Realçar margens no 3D")).toBe(false)
    expect(all(margins!).some((el) => el.getAttribute("data-slot") === "field-reset")).toBe(true)
  })

  it("no leftover and default positions: no subgroup", () => {
    const { margins, summary } = render({ fitWidth: 420, fitDepth: 378 })
    expect(margins).toBeUndefined()
    expect(text(summary)).toContain("A grade ocupa toda a base.")
  })
})
