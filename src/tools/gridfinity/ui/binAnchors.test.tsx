import { renderToString as renderToStringRaw } from "react-dom/server"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"
import { describe, expect, it } from "vitest"

import { BinPanel } from "./BinPanel"
import { DiagnosticsContext, anchorId, type DiagnosticsUI } from "./diagnosticsContext"
import { DEFAULT_BIN, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { splitLeaf, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { fieldKey, type Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { binSweepCase } from "@/tools/gridfinity/worker/binSweep"

const renderToString = (el: ReactNode) => renderToStringRaw(<IntlProvider>{el}</IntlProvider>)

const ui = (analysis: Analysis): DiagnosticsUI => ({ analysis, focus: null, requestFocus: () => {}, claim: () => false, applyRepair: () => {}, leaveVase: () => {}, dragging: false })
const noop = () => {}

function unreachable(
  p: BinParams,
  selection: { kind: "compartment"; id: string } | null = null,
  analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
): string[] {
  const markup = renderToString(
    <DiagnosticsContext.Provider value={ui(analysis)}>
      <BinPanel params={p} onChange={noop} selection={selection} onSelect={noop} pocketSelection={null} onPocketSelect={noop} />
    </DiagnosticsContext.Provider>
  )
  const collapsed = [...markup.matchAll(/data-fields="([^"]*)"/g)].flatMap((m) => m[1].split(" "))
  return analysis.diagnostics
    .filter((d) => d.severity === "error" && d.fields.length)
    .map((d) => `${fieldKey(d.fields[0])} (${d.rule}#${d.instance})`)
    .filter((key) => {
      const field = key.split(" ")[0]
      return !markup.includes(`id="${anchorId(field)}"`) && !collapsed.includes(field)
    })
}

const ONE: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
const CENTRE = withIds(splitLeaf(ONE.layout, [], "x", 0, cavityContext(ONE)))

describe("every bin error with a field is reachable from the summary (P2 bin)", () => {
  it("the states whose control solid mode used to hide, and a few hand-made ones", () => {
    const states: [string, BinParams][] = [
      ["solid + sliding lid", { ...DEFAULT_BIN, solid: true, slidingLid: true }],
      ["solid + lite floor", { ...DEFAULT_BIN, solid: true, floorStyle: "lite" }],
      ["solid + tray", { ...DEFAULT_BIN, solid: true, floorFillet: 3 }],
      ["solid + minimum lip", { ...DEFAULT_BIN, solid: true, lipStyle: "minimum" }],
      ["lid + two cutouts", { ...DEFAULT_BIN, slidingLid: true, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...DEFAULT_WALL_CUTOUT, enabled: true }, left: { ...DEFAULT_WALL_CUTOUT, enabled: true } } }],
      ["thumbscrew roof", { ...ONE, thumbscrew: true, floorTop: 5.6 }],
      ["thumbscrew length", { ...ONE, thumbscrew: true, thumbscrewLength: 40 }],
      ["pocket over the holes", { ...ONE, holes: "screw", floorTop: 9, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 10, y: 10, depth: 3 }] }],
      ["divider too high", { ...ONE, layout: CENTRE, dividerLowered: true, dividerHeight: 40 }],
      ["custom divider fillet", { ...ONE, layout: CENTRE, dividerFilletMode: "custom", dividerFilletRadius: 9 }],
      ["ribs", { ...DEFAULT_BIN, holes: "magnet", magnetStyle: "ribs", magnetRibCount: 2 }],
      ["text depth", { ...DEFAULT_BIN, textFree: "A", textDepth: 0 }],
      ["lip truncation", { ...DEFAULT_BIN, lipTipTruncation: 5 }],
      ["internal height", { ...DEFAULT_BIN, heightMode: "internal", heightMm: -1 }],
      ["invalid tabSide with tabStyle=none", { ...DEFAULT_BIN, tabStyle: "none", tabSide: "up" as never }],
      ["invalid scoopSide with scoopStyle=none", { ...DEFAULT_BIN, scoopStyle: "none", scoopSide: "down" as never }],
      ["invalid tabSideOverrides", { ...DEFAULT_BIN, layout: CENTRE, tabSideOverrides: { c1: "up" as never } }],
      ["invalid scoopSideOverrides", { ...DEFAULT_BIN, layout: CENTRE, scoopSideOverrides: { c1: "down" as never } }],
      ["invalid tabSide in vase mode", { ...DEFAULT_BIN, vaseMode: true, tabSide: "up" as never }],
      ["invalid scoopSide in vase mode", { ...DEFAULT_BIN, vaseMode: true, scoopSide: "down" as never }],
      ["invalid tabSide in solid mode", { ...DEFAULT_BIN, solid: true, tabSide: "up" as never }],
      ["invalid scoopSideOverrides in solid mode", { ...DEFAULT_BIN, solid: true, scoopSideOverrides: { c1: "down" as never } }],
    ]
    for (const [name, p] of states) expect(unreachable(p), name).toEqual([])

    const tabGlobal = analyze({ kind: "bin", params: { ...DEFAULT_BIN, tabSide: "up" as never } }, DEFAULT_BED_AREA)
    expect(tabGlobal.diagnostics.find((d) => d.rule === "bin.tab")?.fields.map(fieldKey)).toEqual(["bin.tabSide"])
    const tabOver = analyze({ kind: "bin", params: { ...DEFAULT_BIN, tabSideOverrides: { c1: "up" as never } } }, DEFAULT_BED_AREA)
    expect(tabOver.diagnostics.find((d) => d.rule === "bin.tab")?.fields.map(fieldKey)).toEqual(["bin.tabSideOverrides"])
    const scoopGlobal = analyze({ kind: "bin", params: { ...DEFAULT_BIN, scoopSide: "down" as never } }, DEFAULT_BED_AREA)
    expect(scoopGlobal.diagnostics.find((d) => d.rule === "bin.scoop")?.fields.map(fieldKey)).toEqual(["bin.scoopSide"])
    const scoopOver = analyze({ kind: "bin", params: { ...DEFAULT_BIN, scoopSideOverrides: { c1: "down" as never } } }, DEFAULT_BED_AREA)
    expect(scoopOver.diagnostics.find((d) => d.rule === "bin.scoop")?.fields.map(fieldKey)).toEqual(["bin.scoopSideOverrides"])

    const selLayout = withIds(DEFAULT_BIN.layout)
    const sel = { kind: "compartment" as const, id: selLayout.id! }
    expect(unreachable({ ...DEFAULT_BIN, layout: selLayout, tabSideOverrides: null as never }, sel)).toEqual([])
    expect(unreachable({ ...DEFAULT_BIN, layout: selLayout, scoopSideOverrides: null as never }, sel)).toEqual([])
  })

  it("seeded sweep gate representatives covering every diagnostic rule, field, and mode across seeds 1 and 2", () => {
    const seen = new Set<string>()
    const coveredFields = new Set<string>()
    const bad: string[] = []
    for (const seed of [1, 2]) {
      for (let i = 0; i < 150; i++) {
        const p = binSweepCase(seed, i)
        const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
        const mode = `${p.solid ? "s" : "h"}${p.vaseMode ? "v" : "r"}`
        let addsCoverage = false
        for (const d of analysis.diagnostics) {
          if (d.severity !== "error" || !d.fields.length) continue
          const field = fieldKey(d.fields[0])
          coveredFields.add(field)
          const bucket = `${d.rule}|${field}|${mode}`
          if (!seen.has(bucket)) {
            seen.add(bucket)
            addsCoverage = true
          }
        }
        if (addsCoverage) bad.push(...unreachable(p, null, analysis).map((k) => `${seed}#${i} ${k}`))
      }
    }
    // Seed 2#101 exercises bin.plateNubHeight and must stay in the gate.
    expect(coveredFields.has("bin.plateNubHeight")).toBe(true)
    expect(bad).toEqual([])
  })

  it("seeded sweep states (seeds 1 and 2, 150 cases each)", { tags: ["deep"] }, () => {
    const bad: string[] = []
    for (const seed of [1, 2]) for (let i = 0; i < 150; i++) bad.push(...unreachable(binSweepCase(seed, i)).map((k) => `${seed}#${i} ${k}`))
    expect(bad).toEqual([])
  })
})
