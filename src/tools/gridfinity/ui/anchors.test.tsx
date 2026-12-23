// A field's anchor must be in the markup, or a collapsed group must declare the field (it opens on the request).
import { renderToString as renderToStringRaw } from "react-dom/server"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import { describe, expect, it } from "vitest"

import { BaseplatePanel } from "./BaseplatePanel"
import { BinPanel } from "./BinPanel"
import { announcementOf, nextAnnouncement } from "./Diagnostics"
import { DiagnosticsContext, anchorId, type DiagnosticsUI } from "./diagnosticsContext"
import { DEFAULT_BASEPLATE, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, cavityContext, withDividerCutout, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { fieldKey, type Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"

const renderToString = (el: ReactNode) => renderToStringRaw(<IntlProvider>{el}</IntlProvider>)

const ui = (analysis: Analysis): DiagnosticsUI => ({ analysis, focus: null, requestFocus: () => {}, claim: () => false, applyRepair: () => {}, leaveVase: () => {}, dragging: false })
const noop = () => {}

function binMarkup(p: BinParams, analysis: Analysis): string {
  const over = analysis.diagnostics.some((d) => d.rule === "project.preflight")
  return renderToString(
    <DiagnosticsContext.Provider value={ui(analysis)}>
      <BinPanel params={p} onChange={noop} selection={null} onSelect={noop} pocketSelection={null} onPocketSelect={noop} overBudget={over} />
    </DiagnosticsContext.Provider>
  )
}

function unreachable(markup: string, analysis: Analysis): string[] {
  const collapsed = [...markup.matchAll(/data-fields="([^"]*)"/g)].flatMap((m) => m[1].split(" "))
  return analysis.diagnostics
    .filter((d) => d.severity === "error" && d.fields.length)
    .map((d) => fieldKey(d.fields[0]))
    .filter((key) => !markup.includes(`id="${anchorId(key)}"`) && !collapsed.includes(key))
}

const CENTRE: Layout = (() => {
  const one = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
  return withIds(splitLeaf(one.layout, [], "x", 0, cavityContext(one)))
})()
const WALL = walls(CENTRE, cavityContext({ ...DEFAULT_BIN, layout: CENTRE }))[0].id
const V: BinParams = { ...DEFAULT_BIN, vaseMode: true }
const notch = { ...DEFAULT_WALL_CUTOUT, enabled: true }

const states: [string, BinParams][] = [
  ["gap 50", { ...V, layout: CENTRE, vaseDividerGap: 50 }],
  ["gap −1", { ...V, layout: CENTRE, vaseDividerGap: -1 }],
  ["visible −1", { ...V, vaseSlit: "visible", vaseVisibleSlitWidth: -1 }],
  ["visible 90", { ...V, vaseSlit: "visible", vaseVisibleSlitWidth: 90 }],
  ["visible under the gap closing", { ...V, vaseSlit: "visible", vaseVisibleSlitWidth: 0.05 }],
  ["fine 1e-10", { ...V, vaseSliceWidth: 1e-10 }],
  // An inactive −1 visible width is not an error; the bad gap still needs a reachable target.
  ["fine slit with a stored −1 visible width, and a bad gap", { ...V, layout: CENTRE, vaseSlit: "fine", vaseVisibleSlitWidth: -1, vaseDividerGap: 50 }],
  ["closing −1, visible", { ...V, vaseSlit: "visible", vaseSlicerGapClosing: -1 }],
  ["extrusion NaN", { ...V, vaseExtrusionWidth: Number.NaN }],
  ["layers 0", { ...V, vaseBottomLayers: 0 }],
  ["two notches", { ...V, wallCutouts: { ...V.wallCutouts, front: notch, back: notch } }],
  ["parallel divider", { ...V, layout: { kind: "split", axis: "y", weights: [0.4, 37.5], children: [{ kind: "leaf" }, { kind: "leaf" }] } }],
  ["solid + lid + removable + pockets + tray (imported)", { ...withWallMode({ ...V, layout: CENTRE }, WALL, true), solid: true, slidingLid: true, floorFillet: 3, pocketItems: [DEFAULT_POCKET_ITEM] }],
  ["divider cutout, thumbscrew, lite", { ...withDividerCutout({ ...V, layout: CENTRE }, WALL, notch), thumbscrew: true, floorStyle: "lite" }],
  ["deep screw holes", { ...V, holes: "screw", screwDepth: 6 }],
  ["deep magnet holes", { ...V, holes: "magnet", magnetDepth: 5.5 }],
  ["2**32 × 1", { ...DEFAULT_BIN, cellsX: 2 ** 32 }],
  ["pocket grid over budget", { ...DEFAULT_BIN, pocketFills: { c1: { ...DEFAULT_BIN.pocketFills, countX: 2 ** 20, countY: 2 ** 20 } as never } }],
  [
    "layout over budget (edited, not imported)",
    { ...DEFAULT_BIN, layout: { kind: "split", axis: "x", weights: Array(600).fill(1), children: Array.from({ length: 600 }, () => ({ kind: "leaf" as const })) } },
  ],
]

describe("every blocking field diagnostic has a reachable target", () => {
  it.each(states)("%s", (_, p) => {
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    expect(analysis.diagnostics.some((d) => d.severity === "error")).toBe(true)
    expect(unreachable(binMarkup(p, analysis), analysis)).toEqual([])
  })

  it("the collapsed group declares only the fields it renders for the slit in use", () => {
    const fields = (p: BinParams) => {
      const markup = binMarkup(p, analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA))
      return new Set([...markup.matchAll(/data-fields="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)))
    }
    const fine = fields({ ...V, vaseSlit: "fine" })
    expect(fine.has("bin.vaseDividerGap")).toBe(true)
    expect(fine.has("bin.vaseSliceWidth")).toBe(true)
    expect(fine.has("bin.vaseVisibleSlitWidth")).toBe(false)
    expect(fine.has("bin.vaseSlicerGapClosing")).toBe(false)

    const visible = fields({ ...V, vaseSlit: "visible" })
    expect(visible.has("bin.vaseDividerGap")).toBe(true)
    expect(visible.has("bin.vaseVisibleSlitWidth")).toBe(true)
    expect(visible.has("bin.vaseSlicerGapClosing")).toBe(true)
    expect(visible.has("bin.vaseSliceWidth")).toBe(false)
  })

  it("over budget: the layout and pocket refusals have a recovery button next to their anchor", () => {
    const [, layout] = states[states.length - 1]
    const markup = binMarkup(layout, analyze({ kind: "bin", params: layout }, DEFAULT_BED_AREA))
    expect(markup).toContain(`id="${anchorId("bin.layout")}"`)
    expect(markup).toContain("Limpar divisórias")
    const [, pockets] = states[states.length - 2]
    expect(binMarkup(pockets, analyze({ kind: "bin", params: pockets }, DEFAULT_BED_AREA))).toContain("Remover bolsões")
  })

  it("baseplate over budget: the grid, outline and cut refusals have targets", () => {
    for (const p of [
      { ...DEFAULT_BASEPLATE, cellsX: 2 ** 32 },
      { ...DEFAULT_BASEPLATE, offCells: Array.from({ length: 7 }, (_, i) => [i % 3, 0] as [number, number]) },
      { ...DEFAULT_BASEPLATE, cutsX: [1, 2, 1, 2, 1, 2] },
    ] as BaseplateParams[]) {
      const analysis = analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA)
      const markup = renderToString(
        <DiagnosticsContext.Provider value={ui(analysis)}>
          <BaseplatePanel params={p} summary={null} onChange={noop} bedArea={DEFAULT_BED_AREA} overBudget={analysis.diagnostics.some((d) => d.rule === "project.preflight")} />
        </DiagnosticsContext.Provider>
      )
      expect(unreachable(markup, analysis), JSON.stringify(p).slice(0, 80)).toEqual([])
    }
  })
})

describe("the live announcement", () => {
  it("says the count and the first problem, or what is loading; holds during a drag and catches up after", () => {
    const bad = analyze({ kind: "bin", params: { ...V, layout: CENTRE, vaseDividerGap: 50 } }, DEFAULT_BED_AREA)
    expect(announcementOf(bad, shownText)).toMatch(/^1 problema impede a exportação: A folga de 50 mm/)
    expect(announcementOf(bad, (m) => shownText(m, "en"))).toMatch(/^1 problem blocks the export: /)
    expect(announcementOf(analyze({ kind: "bin", params: DEFAULT_BIN }, DEFAULT_BED_AREA), shownText)).toBe("")
    let said = ""
    for (const gap of [10, 20, 30, 50]) said = nextAnnouncement(said, announcementOf(analyze({ kind: "bin", params: { ...V, layout: CENTRE, vaseDividerGap: gap } }, DEFAULT_BED_AREA), shownText), true)
    expect(said).toBe("")
    said = nextAnnouncement(said, announcementOf(bad, shownText), false)
    expect(said).toBe(announcementOf(bad, shownText))
  })
})
