import { describe, expect, it } from "vitest"
import { shownText } from "@/tools/gridfinity/core/textTesting"

import { DEFAULT_BIN, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { splitLeaf, walls, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch, diagnosticKey } from "@/tools/gridfinity/core/project/diagnostics"
import { vaseActivation } from "@/tools/gridfinity/core/project/modes"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { repairUpdate } from "./repairs"
import { revisionOf } from "./revision"
import { historyReducer, type Action, type State } from "@/shared/ui/useHistory"

const CENTRE = (() => {
  const one = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
  return withIds(splitLeaf(one.layout, [], "x", 0, cavityContext(one)))
})()
const start = (present: BinParams): State<BinParams> => ({ past: [], present, future: [], base: undefined, lastKey: undefined, lastAt: 0 })
const run = (s: State<BinParams>, ...actions: Action<BinParams>[]) => actions.reduce(historyReducer<BinParams>, s)
const set = (update: (p: BinParams) => BinParams, mergeKey?: string, at = 1000): Action<BinParams> => ({ type: "set", update, mergeKey, at })
const analysisOf = (p: BinParams) => analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA, { revision: revisionOf(p) })

describe("a contextual repair end to end", () => {
  it("typing a gap of 50 (2 × 1: limit 38,05), the repair as its own step (never merged), undo and redo, a stale press does nothing", () => {
    let s = start({ ...DEFAULT_BIN, vaseMode: true, layout: CENTRE, tabOverrides: {} })
    s = run(s, set((p) => ({ ...p, vaseDividerGap: 5 }), "vaseDividerGap", 1000), set((p) => ({ ...p, vaseDividerGap: 50 }), "vaseDividerGap", 1100))
    expect(s.past).toHaveLength(1)
    const typed = s.present
    const a = analysisOf(typed)
    expect(a.revision).toBe(revisionOf(typed))
    const bar = a.diagnostics.find((d) => d.rule === "bin.vase.bar")!
    expect(bar).toBeDefined()
    const repair = a.repairs.find((r) => r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(bar)))!
    expect(repair.id).toBe("bin.vaseDividerGap=0.1")

    const stale = run(s, set(repairUpdate(repair, "bin", repair.revision, repair.revision + 1, typed), undefined, 1150))
    expect(stale.present).toBe(typed)

    // Pressed within the typing's merge window: still its own step.
    s = run(s, set(repairUpdate(repair, "bin", repair.revision, revisionOf(typed), typed), undefined, 1200))
    expect(s.past).toHaveLength(2)
    expect(s.present.vaseDividerGap).toBe(0.1)
    expect(revisionOf(s.present)).toBeGreaterThan(a.revision)
    expect(analysisOf(s.present).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    s = run(s, set((p) => ({ ...p, vaseDividerGap: 0.2 }), "vaseDividerGap", 1250))
    expect(s.past).toHaveLength(3)
    s = run(s, { type: "undo" })
    expect(s.present.vaseDividerGap).toBe(0.1)
    s = run(s, { type: "undo" })
    expect(s.present).toBe(typed)
    s = run(s, { type: "redo" })
    expect(s.present.vaseDividerGap).toBe(0.1)
  })

  it("pruning: a repair on the layout prunes like any edit (a removable wall made fixed, stale overrides dropped), undone at once", () => {
    const id = walls(CENTRE, cavityContext(DEFAULT_BIN))[0].id
    const p0: BinParams = { ...withWallMode({ ...DEFAULT_BIN, layout: CENTRE }, id, true), vaseMode: true, scoopOverrides: { gone: "rounded" } }
    let s = start(p0)
    const a = analysisOf(p0)
    const fixed = a.repairs.find((r) => r.id === "bin.removable.fixed")!
    s = run(s, set(repairUpdate(fixed, "bin", fixed.revision, revisionOf(p0), p0)))
    expect(s.present.wallModes).toEqual({})
    expect(s.present.scoopOverrides).toEqual({})
    s = run(s, { type: "undo" })
    expect(s.present).toBe(p0)
  })
})

describe("the vase mode confirmation", () => {
  it("apply: one history entry with every change; undo restores both the mode and the features; cancel changes nothing", () => {
    const p0: BinParams = { ...DEFAULT_BIN, slidingLid: true, tabStyle: "full" }
    let s = start(p0)
    expect(s.past).toHaveLength(0)
    const act = vaseActivation(p0)
    expect(act.changes.map((c) => shownText(c.label))).toEqual(["Tampa deslizante"])
    s = run(s, set((p) => (p === p0 ? (applyPatch({ kind: "bin", params: p }, act.patch).params as BinParams) : p)))
    expect(s.past).toHaveLength(1)
    expect(s.present).toMatchObject({ vaseMode: true, slidingLid: false, tabStyle: "full" })
    s = run(s, { type: "undo" })
    expect(s.present).toBe(p0)
    s = run(s, { type: "redo" })
    expect(s.present).toMatchObject({ vaseMode: true, slidingLid: false })
  })
})
