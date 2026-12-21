import { describe, expect, it } from "vitest"

import { DEFAULT_BIN, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { repairUpdate } from "./repairs"
import { revisionOf } from "./revision"
import { historyReducer, type Action, type State } from "@/shared/ui/useHistory"

const start = (present: BinParams): State<BinParams> => ({ past: [], present, future: [], base: undefined, lastKey: undefined, lastAt: 0 })
const run = (s: State<BinParams>, ...actions: Action<BinParams>[]) => actions.reduce(historyReducer<BinParams>, s)
const set = (update: (p: BinParams) => BinParams, mergeKey?: string, at = 1000): Action<BinParams> => ({ type: "set", update, mergeKey, at })
const analysisOf = (p: BinParams, lastEdited?: string) => analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA, { revision: revisionOf(p), ...(lastEdited ? { lastEdited } : {}) })
const errors = (p: BinParams) => analysisOf(p).diagnostics.filter((d) => d.severity === "error")

describe("a bin repair end to end", () => {
  it("a cutout turned on under a sliding lid: the named cutout off is its own step; undo, redo; a stale press does nothing", () => {
    let s = start({ ...DEFAULT_BIN, slidingLid: true })
    s = run(s, set((p) => ({ ...p, wallCutouts: { ...p.wallCutouts, front: { ...DEFAULT_WALL_CUTOUT, enabled: true } } }), "wallCutouts.front.enabled", 1000))
    const typed = s.present
    const a = analysisOf(typed, "bin.wallCutouts")
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.slidingLid.off", "bin.wallCutouts.off:front"])
    const off = a.repairs[1]
    expect(run(s, set(repairUpdate(off, "bin", off.revision, off.revision + 1, typed), undefined, 1100)).present).toBe(typed)
    s = run(s, set(repairUpdate(off, "bin", off.revision, revisionOf(typed), typed), undefined, 1100))
    expect(s.past).toHaveLength(2)
    expect(s.present.wallCutouts.front.enabled).toBe(false)
    expect(s.present.wallCutouts.front.width).toBe(DEFAULT_WALL_CUTOUT.width)
    expect(s.present.slidingLid).toBe(true)
    expect(errors(s.present)).toEqual([])
    s = run(s, { type: "undo" })
    expect(s.present).toBe(typed)
    s = run(s, { type: "redo" })
    expect(s.present.wallCutouts.front.enabled).toBe(false)
  })

  it("a compartment's label tab off (an override) when a cutout reaches it: one step, undone at once", () => {
    const p0: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, tabStyle: "full", wallCutouts: { ...DEFAULT_BIN.wallCutouts, back: { ...DEFAULT_WALL_CUTOUT, enabled: true } } }
    let s = start(p0)
    const a = analysisOf(p0)
    const tab = a.repairs.find((r) => r.id.startsWith("bin.tab.none:"))!
    expect(tab).toBeDefined()
    s = run(s, set(repairUpdate(tab, "bin", tab.revision, revisionOf(p0), p0)))
    expect(Object.values(s.present.tabOverrides)).toEqual(["none"])
    expect(s.present.tabStyle).toBe("full")
    expect(errors(s.present)).toEqual([])
    s = run(s, { type: "undo" })
    expect(s.present).toBe(p0)
  })
})
