import { renderToStaticMarkup as renderToStaticMarkupRaw } from "react-dom/server"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import { beforeAll, describe, expect, it, vi } from "vitest"

import { CompartmentPopoverView, tabTextIssuesOf, type CompartmentPopoverViewProps } from "./CompartmentOverlay"
import { historyReducer, type Action, type State } from "@/shared/ui/useHistory"
import { labelTextOnlyErrors, shouldMountCompartmentOverlay } from "./viewportModes"
import { DEFAULT_BIN, binChecks, cavityContext, pruneCompartmentOverrides, type BinParams } from "@/tools/gridfinity/core/bin"
import { LEAF, compartments, removeWall, splitLeaf, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { loadAllFonts } from "@/shared/text/fonts"

const renderToStaticMarkup = (el: ReactNode) => renderToStaticMarkupRaw(<IntlProvider>{el}</IntlProvider>)

beforeAll(loadAllFonts)

const popover = (o: Partial<CompartmentPopoverViewProps>): CompartmentPopoverViewProps => ({
  index: 2,
  width: 26,
  depth: 39.6,
  vaseMode: false,
  canSplitX2: true,
  canSplitX3: true,
  canSplitY2: true,
  canSplitY3: true,
  tabStyle: undefined,
  tabFallback: "full",
  tabSide: undefined,
  tabSideFallback: "back",
  tabTextAvailable: true,
  tabTextFallback: "Parafusos",
  scoopStyle: undefined,
  scoopFallback: "none",
  scoopSide: undefined,
  scoopSideFallback: "front",
  hasPocketFill: false,
  onSplitEqual: vi.fn(),
  onTabStyle: vi.fn(),
  onTabSide: vi.fn(),
  onTabText: vi.fn(),
  onScoopStyle: vi.fn(),
  onScoopSide: vi.fn(),
  onAddPocket: vi.fn(),
  onClose: vi.fn(),
  ...o,
})

describe("tab text in the compartment popover", () => {
  it("follows the default until it has its own; Usar padrão only then", () => {
    const inherited = renderToStaticMarkup(<CompartmentPopoverView {...popover({})} />)
    expect(inherited).toContain("Texto da etiqueta")
    expect(inherited).toContain('value="Parafusos"')
    expect(inherited).toContain(">padrão<")
    expect(inherited).not.toContain("Usar padrão")
    const own = renderToStaticMarkup(<CompartmentPopoverView {...popover({ tabText: "Ímãs" })} />)
    expect(own).toContain('value="Ímãs"')
    expect(own).toContain("Usar padrão")
    expect(own).toContain(">próprio<")
    const none = renderToStaticMarkup(<CompartmentPopoverView {...popover({ tabText: "" })} />)
    expect(none).toContain(">sem texto<")
    expect(none).toContain("Usar padrão")
  })

  it("hidden without a tab, on a solid bin and in vase mode", () => {
    expect(renderToStaticMarkup(<CompartmentPopoverView {...popover({ tabFallback: "none" })} />)).not.toContain("Texto da etiqueta")
    expect(renderToStaticMarkup(<CompartmentPopoverView {...popover({ tabTextAvailable: false })} />)).not.toContain("Texto da etiqueta")
    expect(renderToStaticMarkup(<CompartmentPopoverView {...popover({ vaseMode: true })} />)).not.toContain("Texto da etiqueta")
  })

  it("shows that compartment's problems under the field, and only those", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    let layout = splitLeaf(withIds(LEAF), [], "x", 0, ctx)
    layout = splitLeaf(layout, [1], "x", 0, ctx)
    const [a, b] = compartments(layout, ctx)
    const p: BinParams = { ...DEFAULT_BIN, layout, tabStyle: "full", tabText: "M3", tabTextOverrides: { [b.id]: "Parafusos ✓" } }
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const issues = tabTextIssuesOf(analysis, b.id, shownText)
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe("error")
    expect(issues[0].text).toContain("“✓”")
    expect(tabTextIssuesOf(analysis, a.id, shownText)).toEqual([])
    const d = analysis.diagnostics.find((x) => x.rule === "bin.tabText")!
    expect(d.fields[0]).toEqual({ part: "bin", field: "tabTextOverrides", entity: { kind: "compartment", id: b.id } })
    const html = renderToStaticMarkup(<CompartmentPopoverView {...popover({ tabText: "Parafusos ✓", tabTextIssues: issues })} />)
    expect(html).toContain("“✓”")
    expect(html).toContain('aria-invalid="true"')
  })
})

describe("tab text repairs", () => {
  it("a fixed size that overflows offers the size that fits and the automatic size, both verified", () => {
    const p: BinParams = { ...DEFAULT_BIN, tabStyle: "full", tabText: "Parafusos sextavados M3 × 12", tabTextSize: 9 }
    expect(binChecks(p).map((c) => c.rule)).toEqual(["bin.tabText"])
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const d = analysis.diagnostics.find((x) => x.rule === "bin.tabText")!
    const labels = (d.repairs ?? []).map((id) => shownText(analysis.repairs.find((r) => r.id === id)!.label))
    expect(labels[0]).toMatch(/^Usar letras de \d,\d mm$/)
    expect(labels).toContain("Usar tamanho automático")
  })

  it("too deep: one error per compartment it is too deep for, and verified repairs to the depth all of them take", () => {
    // "Ágil" ink 0.9 from the front face: 1.2 + 0.9 · tan 36° − 0.9 / cos 36° = 0.741 → 0.74; "M3" takes about 1.47.
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const [first, second] = compartments(layout, ctx)
    const p: BinParams = { ...DEFAULT_BIN, cellsY: 2, layout, tabStyle: "full", tabText: "Ágil", tabTextOverrides: { [second.id]: "M3" }, tabTextDepth: 2 }
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const errors = analysis.diagnostics.filter((d) => d.severity === "error")
    expect(errors.map((d) => d.rule)).toEqual(["bin.tabText", "bin.tabText"])
    expect(errors.map((d) => d.entities)).toEqual([first, second].map((c) => [{ kind: "compartment", id: c.id }]))
    const maxima = binChecks(p).map((c) => c.measured?.find((m) => m.key === "max")?.value)
    expect(maxima[0]).toBe(0.74)
    expect(maxima[1]).toBeGreaterThan(1.4)
    const ids = new Set(errors.flatMap((d) => d.repairs ?? []))
    const repairs = analysis.repairs.filter((r) => ids.has(r.id))
    // 0.3: the default engraving depth.
    expect(repairs.map((r) => shownText(r.label))).toEqual(["Usar profundidade da gravação da etiqueta de 0,74 mm", "Usar profundidade da gravação da etiqueta de 0,3 mm"])
    expect(repairs[0].patch.set).toEqual({ tabTextDepth: 0.74 })
    for (const d of errors) expect(d.repairs).toContain(repairs[0].id)
    expect(binChecks({ ...p, tabTextDepth: 0.74 })).toEqual([])
    expect(binChecks({ ...p, tabTextDepth: maxima[1]! }).map((c) => c.compartments)).toEqual([[first.id]])
  })
})

describe("raised tab text repairs", () => {
  it("too high: the relief all compartments take (verified on the whole bin), then the convention", () => {
    // 1.2 + 0.9 · tan 36° − 0.9 / cos 36° = 0.74.
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const [first, second] = compartments(layout, ctx)
    const p: BinParams = { ...DEFAULT_BIN, cellsY: 2, layout, tabStyle: "full", tabTextMode: "raised", tabText: "Ágil", tabTextOverrides: { [second.id]: "M3" }, tabTextRelief: 2 }
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const errors = analysis.diagnostics.filter((d) => d.severity === "error")
    expect(errors.map((d) => d.entities)).toEqual([first, second].map((c) => [{ kind: "compartment", id: c.id }]))
    expect(errors[0].fields[0]).toEqual({ part: "bin", field: "tabTextRelief" })
    const ids = new Set(errors.flatMap((d) => d.repairs ?? []))
    const repairs = analysis.repairs.filter((r) => ids.has(r.id))
    expect(repairs.map((r) => shownText(r.label))).toEqual(["Usar altura do relevo da etiqueta de 0,74 mm", "Usar altura do relevo da etiqueta de 0,4 mm", "Usar texto gravado"])
    expect(repairs[0].patch.set).toEqual({ tabTextRelief: 0.74 })
    for (const d of errors) expect(d.repairs).toContain(repairs[0].id)
  })

  it("a fit error the pocket's depth causes: the relief that clears it and the engraving, verified", () => {
    // Front tab tops at 8.25; bosses rise to 6.9 + 2 · 0.6 = 8.1 (spec holes): a pocket deeper than 0.15 reaches them,
    // where "Ágil" at 3 mm no longer fits (2.2 at most).
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 })
    const layout = splitLeaf(withIds(LEAF), [], "y", 0, ctx)
    const [first] = compartments(layout, ctx)
    const p: BinParams = {
      ...DEFAULT_BIN,
      cellsX: 2,
      cellsY: 2,
      layout,
      floorStyle: "lite",
      liteWall: 0.6,
      holes: "screw",
      screwDepth: 6.9,
      dividerLowered: true,
      dividerHeight: 1.25,
      tabStyle: "full",
      tabSide: "back",
      tabEdge: 0.5,
      tabTextMode: "raised",
      tabText: "Ágil",
      tabTextSize: 3,
      tabTextRelief: 0.6,
    }
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const errors = analysis.diagnostics.filter((d) => d.severity === "error")
    expect(errors.map((d) => d.instance)).toEqual([`fit:${first.id}`])
    expect(shownText([errors[0].message, ...(errors[0].details ?? [])])).toBe(
      "Compartimento 1: com o relevo de 0,6 mm o texto não cabe na etiqueta. Encurte o texto, use letras de até 2,2 mm ou um relevo de até 0,15 mm."
    )
    expect(errors[0].fields.map((f) => f.field)).toEqual(["tabTextSize", "tabText", "tabTextRelief"])
    const repairs = (errors[0].repairs ?? []).map((id) => analysis.repairs.find((r) => r.id === id)!)
    expect(repairs.map((r) => shownText(r.label))).toEqual(["Usar altura do relevo da etiqueta de 0,15 mm", "Usar texto gravado"])
    expect(repairs[0].patch.set).toEqual({ tabTextRelief: 0.15 })
    expect(binChecks({ ...p, tabTextRelief: 0.15 })).toEqual([])
    expect(binChecks({ ...p, tabTextRelief: 0.16 }).map((c) => c.instance)).toEqual([`fit:${first.id}`])
    expect(binChecks({ ...p, tabTextMode: "engraved" })).toEqual([])
  })

  it("no relief fits: the engraving, verified", () => {
    // Front edge 0.3, "Ágil" at 7 mm: no pocket depth leaves 0.9 to the support; its letters alone, 0.45 further back, take 0.1.
    const p: BinParams = { ...DEFAULT_BIN, tabStyle: "full", tabTextMode: "raised", tabText: "Ágil", tabEdge: 0.3, tabTextSize: 7, tabTextDepth: 0.1 }
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const [d] = analysis.diagnostics.filter((x) => x.severity === "error")
    expect(d.rule).toBe("bin.tabText")
    const repairs = (d.repairs ?? []).map((id) => analysis.repairs.find((r) => r.id === id)!)
    expect(repairs.map((r) => shownText(r.label))).toEqual(["Usar texto gravado"])
    expect(repairs[0].patch.set).toEqual({ tabTextMode: "engraved" })
    expect(binChecks({ ...p, tabTextMode: "engraved" })).toEqual([])
  })
})

describe("the compartment overlay with label text errors", () => {
  const mount = (p: BinParams) => {
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    return shouldMountCompartmentOverlay({ kind: "bin", solid: false, binOver: false, hasBinPreview: true, valid: false, labelTextOnly: labelTextOnlyErrors(analysis), mode: "select" })
  }

  it("stays while only a label text is wrong, not when the geometry is wrong too", () => {
    const glyph: BinParams = { ...DEFAULT_BIN, tabStyle: "full", tabText: "M3 ✓" }
    expect(labelTextOnlyErrors(analyze({ kind: "bin", params: glyph }, DEFAULT_BED_AREA))).toBe(true)
    expect(mount(glyph)).toBe(true)
    const both: BinParams = { ...glyph, floorFillet: 100 }
    const analysis = analyze({ kind: "bin", params: both }, DEFAULT_BED_AREA)
    expect(analysis.diagnostics.filter((d) => d.severity === "error").map((d) => d.rule)).toContain("bin.tray")
    expect(labelTextOnlyErrors(analysis)).toBe(false)
    expect(mount(both)).toBe(false)
    expect(labelTextOnlyErrors({ ...analysis, readiness: "pending", diagnostics: analysis.diagnostics.filter((d) => d.rule === "bin.tabText") })).toBe(false)
    expect(labelTextOnlyErrors(null)).toBe(false)
  })
})

describe("tab text mode through the history", () => {
  const start = (p: BinParams): State<BinParams> => ({ past: [], present: p, future: [], base: undefined, lastKey: undefined, lastAt: 0 })
  const set = (patch: Partial<BinParams>, at: number): Action<BinParams> => ({ type: "set", update: (p) => pruneCompartmentOverrides({ ...p, ...patch }), mergeKey: Object.keys(patch).join(), at })

  it("a mode change is one step; each mode keeps its own value; compartment texts are untouched", () => {
    const base: BinParams = { ...DEFAULT_BIN, tabStyle: "full", tabText: "M3", tabTextDepth: 0.5 }
    let s = historyReducer(start(base), set({ tabTextMode: "raised" }, 0))
    expect(s.past).toHaveLength(1)
    s = [set({ tabTextRelief: 0.3 }, 5000), set({ tabTextRelief: 0.25 }, 5100)].reduce(historyReducer<BinParams>, s)
    expect(s.past).toHaveLength(2)
    expect([s.present.tabTextMode, s.present.tabTextRelief, s.present.tabTextDepth]).toEqual(["raised", 0.25, 0.5])
    s = historyReducer(s, set({ tabTextMode: "engraved" }, 10000))
    expect([s.present.tabTextMode, s.present.tabTextRelief, s.present.tabTextDepth]).toEqual(["engraved", 0.25, 0.5])
    s = historyReducer(s, { type: "undo" })
    expect([s.present.tabTextMode, s.present.tabTextRelief]).toEqual(["raised", 0.25])
    s = historyReducer(s, { type: "undo" })
    s = historyReducer(s, { type: "undo" })
    expect(s.present).toBe(base)
    s = historyReducer(s, { type: "redo" })
    expect(s.present.tabTextMode).toBe("raised")
    expect(s.present.tabText).toBe("M3")
  })
})

describe("tab text overrides through the history", () => {
  const start = (p: BinParams): State<BinParams> => ({ past: [], present: p, future: [], base: undefined, lastKey: undefined, lastAt: 0 })
  const edit = (update: (p: BinParams) => BinParams, mergeKey?: string, at = 0): Action<BinParams> => ({ type: "set", update: (p) => pruneCompartmentOverrides(update(p)), mergeKey, at })

  it("typing merges into one step; removing the compartment prunes its text in the same step; undo/redo bring both", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const split = splitLeaf(withIds(LEAF), [], "x", 0, ctx)
    const [, right] = compartments(split, ctx)
    const base: BinParams = { ...DEFAULT_BIN, layout: split, tabStyle: "full" }
    const type = (t: string, at: number) => edit((p) => ({ ...p, tabTextOverrides: { ...p.tabTextOverrides, [right.id]: t } }), `tabTextOverrides.${right.id}`, at)
    let s = [type("Í", 0), type("Ím", 100), type("Íma", 200), type("Ímas", 300)].reduce(historyReducer<BinParams>, start(base))
    expect(s.past).toHaveLength(1)
    expect(s.present.tabTextOverrides).toEqual({ [right.id]: "Ímas" })
    s = historyReducer(s, edit((p) => ({ ...p, layout: removeWall(p.layout, [], 0, ctx) }), undefined, 5000))
    expect(s.present.tabTextOverrides).toEqual({})
    expect(s.past).toHaveLength(2)
    s = historyReducer(s, { type: "undo" })
    expect(s.present.layout).toBe(split)
    expect(s.present.tabTextOverrides).toEqual({ [right.id]: "Ímas" })
    s = historyReducer(s, { type: "redo" })
    expect(s.present.tabTextOverrides).toEqual({})
  })
})
