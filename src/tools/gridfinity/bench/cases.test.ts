import { beforeAll, describe, expect, it } from "vitest"

import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { binBottomText, binPatternCounts, binPatternPlan, binTabText, binPockets, binRemovable, binScoops, cavityContext, enabledDividerCutouts, thumbscrewSites } from "@/tools/gridfinity/core/bin"
import { compartments } from "@/tools/gridfinity/core/layout"
import { trayScoopNear } from "@/tools/gridfinity/core/pockets"
import { lidCells, lidMagnetCentres } from "@/tools/gridfinity/core/lid"
import { vaseInsertFeet } from "@/tools/gridfinity/core/vase"
import { partErrors } from "@/tools/gridfinity/core/project/part"
import type { PartSpec } from "@/tools/gridfinity/worker/protocol"
import { setTotals } from "@/tools/gridfinity/core/project/set"
import { planSetExport } from "@/tools/gridfinity/worker/sets"
import { BUDGETS, METRICS, SET_BUDGETS } from "./budgets"
import { loadAllFonts } from "@/shared/text/fonts"
import { BENCH_CASES, BENCH_SETS } from "./cases"

beforeAll(loadAllFonts)

const errors = (s: PartSpec) => partErrors(s)

describe("benchmark cases", () => {
  it.each(BENCH_CASES.map((c) => [c.id, c] as const))("%s and its edit are valid and differ", (_, c) => {
    expect(errors(c.part)).toEqual([])
    expect(errors(c.edited)).toEqual([])
    expect(c.edited).not.toEqual(c.part)
  })

  it("every case has a budget, and every budget a case", () => {
    expect(Object.keys(BUDGETS).sort()).toEqual(BENCH_CASES.map((c) => c.id).sort())
    for (const b of Object.values(BUDGETS)) for (const m of METRICS) expect(b[m]).toBeGreaterThan(0)
  })

  it("bins have what the labels say", () => {
    const get = (id: string) => BENCH_CASES.find((c) => c.id === id)!.part
    const heavy = get("bin-heavy")
    if (heavy.kind !== "bin") throw new Error()
    expect(compartments(heavy.params.layout, cavityContext(heavy.params))).toHaveLength(12)
    const patterns = get("bin-heavy-patterns")
    if (patterns.kind !== "bin") throw new Error()
    expect(binPatternCounts(patterns.params)).toEqual({ walls: 72, dividers: 45, floor: 96 })
    const dense = get("bin-heavy-patterns-dense")
    if (dense.kind !== "bin") throw new Error()
    expect(binPatternPlan(dense.params).reduce((n, f) => n + f.layout.holes.length, 0)).toBe(1495)
    const removable = get("bin-removable")
    if (removable.kind !== "bin") throw new Error()
    const plan = binRemovable(removable.params)
    // 3 plates along X crossing 2 rows and the 2 x-walls: crossings exist.
    expect(plan.plates.some((pl) => pl.lowNotches.length + pl.highNotches.length > 0)).toBe(true)
    const extras = get("bin-removable-extras")
    if (extras.kind !== "bin") throw new Error()
    const ex = binRemovable(extras.params)
    // T junctions (channels on plates), nubs, a notch in each of the 3 column plates.
    expect(ex.channels.filter((ch) => ch.owner !== null)).toHaveLength(6)
    expect(extras.params.plateNubs).toBe(true)
    expect(enabledDividerCutouts(extras.params).filter((n) => n.plate)).toHaveLength(3)
    const liteScoops = get("bin-lite-scoops")
    if (liteScoops.kind !== "bin") throw new Error()
    expect(liteScoops.params.floorStyle).toBe("lite")
    expect(binScoops(liteScoops.params).scoops).toHaveLength(12)
    const trayScoops = get("bin-tray-scoops")
    if (trayScoops.kind !== "bin") throw new Error()
    // R5 scoops rise past the R2 tray's top: their own prism, unioned.
    expect(trayScoops.params.floorFillet).toBe(2)
    expect(binScoops(trayScoops.params).scoops.map((s) => s.radius)).toEqual(Array(12).fill(5))
    expect(trayScoopNear("rounded", 5, 2)).toBe(false)
    const near = get("bin-tray-scoops-near")
    if (near.kind !== "bin") throw new Error()
    expect(near.params.floorFillet).toBe(5)
    expect(binScoops(near.params).scoops.map((s) => s.radius)).toEqual(Array(12).fill(5))
    expect(trayScoopNear("rounded", 5, 5)).toBe(true)
    const liteRemovable = get("bin-lite-removable")
    if (liteRemovable.kind !== "bin") throw new Error()
    expect(liteRemovable.params.floorStyle).toBe("lite")
    expect(binRemovable(liteRemovable.params).plates.length).toBe(plan.plates.length)
    const tabText = get("bin-heavy-tab-text")
    if (tabText.kind !== "bin") throw new Error()
    const labels = binTabText(tabText.params).labels
    expect(labels).toHaveLength(12)
    expect(new Set(labels.map((l) => l.text)).size).toBe(12)
    const text = get("bin-heavy-text")
    if (text.kind !== "bin") throw new Error()
    expect(binBottomText(text.params).plan?.lines).toEqual(["4×3×6", "Parafusos M"])
    const screw = get("bin-thumbscrew")
    if (screw.kind !== "bin") throw new Error()
    expect(thumbscrewSites(screw.params)).toHaveLength(12)
    const lip = get("bin-heavy-lip")
    if (lip.kind !== "bin") throw new Error()
    expect([lip.params.lipTop, lip.params.lipNotches, lip.params.cellsX, lip.params.cellsY]).toEqual(["rounded", true, 4, 3])
    const vaseQuarter = get("bin-vase-quarter")
    if (vaseQuarter.kind !== "bin") throw new Error()
    expect(vaseInsertFeet(vaseQuarter.params)).toHaveLength(192)
    const sliding = get("bin-sliding-lid")
    if (sliding.kind !== "bin") throw new Error()
    expect(sliding.params.slidingLid).toBe(true)
    expect(compartments(sliding.params.layout, cavityContext(sliding.params))).toHaveLength(12)
    const pockets = get("bin-pockets")
    if (pockets.kind !== "bin") throw new Error()
    const placed = binPockets(pockets.params)
    expect(placed).toHaveLength(48)
    expect(placed.every((q) => q.shape.catalogId === "battery-aaa" && q.shape.finger === "notch")).toBe(true)
    const lid = get("lid-receiver")
    if (lid.kind !== "lid") throw new Error()
    expect(lidCells(lid.params)).toHaveLength(12)
    expect(lidMagnetCentres(lid.params)).toHaveLength(48)
  })

  it("split plates are 2 × 2 on the 260 mm bed with printed connectors", () => {
    for (const id of ["plate-weighted-split", "plate-frame-clips"]) {
      const s = BENCH_CASES.find((c) => c.id === id)!.part
      if (s.kind !== "baseplate") throw new Error()
      const sum = baseplateSummary(s.params)
      expect(sum.plan.pieces).toHaveLength(4)
      expect(sum.printed).toBeGreaterThan(0)
    }
  })

  it("the drawer set: the split plate plus 12 kinds of bins, 30 bins filling its 80 cells, 48 objects, every set with a budget", () => {
    expect(Object.keys(SET_BUDGETS).sort()).toEqual(BENCH_SETS.map((c) => c.id).sort())
    const s = BENCH_SETS.find((c) => c.id === "set-drawer")!.set
    const plan = planSetExport(s, DEFAULT_BED_AREA, 4)
    expect(plan.errors).toEqual([])
    expect(plan.distinct).toHaveLength(13)
    const bins = s.entries.filter((e) => e.part.kind === "bin")
    expect(bins).toHaveLength(12)
    expect(bins.reduce((n, e) => n + e.quantity, 0)).toBe(30)
    expect(bins.reduce((n, e) => n + (e.part.kind === "bin" ? e.quantity * e.part.params.cellsX * e.part.params.cellsY : 0), 0)).toBe(80)
    // 4 pieces + 14 butterflies + 30 bins.
    expect(setTotals(s, DEFAULT_BED_AREA).objects).toBe(48)
  })
})
