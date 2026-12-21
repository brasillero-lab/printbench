import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, buildBin, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { LEAF, splitLeaf, walls, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { removableSweepCase, runBinSweep } from "./binSweep"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const failure = (p: BinParams, quality: "preview" | "export"): string | null => {
  try {
    for (const job of planJobs({ kind: "bin", params: p }, quality, 1).jobs) buildPart(wasm, job)
    return null
  } catch (e) {
    if (e instanceof BuildError) return e.failure.rule ?? "unknown"
    throw e
  }
}
const accepted = (p: BinParams) => !analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).diagnostics.some((d) => d.severity === "error")
const sweepCase = (seed: number, i: number, repair?: string): BinParams => {
  const p = removableSweepCase(seed, i)
  if (!repair) return p
  const r = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).repairs.find((x) => x.id === repair)
  if (!r) throw new Error(`${seed}#${i}: no repair ${repair}`)
  return applyPatch({ kind: "bin", params: p }, r.patch).params as BinParams
}

// Centred removable divider, 2 × 2 × 4, R0.8 tray, divider 0.800001 high, both clearances 0: a wall strip meeting the compartments' air on a face writes faces twice.
const centred = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, floorFillet: 0.8, dividerLowered: true, dividerHeight: 0.800001, plateWidthClearance: 0, plateLengthClearance: 0 }
  const layout = withIds(splitLeaf(LEAF, [], "x", 0, cavityContext(p)))
  return withWallMode({ ...p, layout }, walls(layout, cavityContext(p))[0].id, true)
})()

/** Each a mechanism: a T rail fillet's keep-out 1e-9 past the rail's (7#52); a plate ending on a fixed divider (19#45, 7#11); no width clearance at a T (7#0); a stop's face (7#115); no length clearance at a T (11#18); the slot ending on the fillet's top under a scoop chamfer (7#28). */
const PINS: [string, BinParams][] = [
  ["7#52: a T rail fillet the rail's whole length, R6 tray", sweepCase(7, 52)],
  ["19#45 (rail fillets off): a plate ending on a fixed divider", sweepCase(19, 45, "bin.railFilletMode=off")],
  ["7#11 (the other wall fixed): two plates ending on a fixed divider, R6", sweepCase(7, 11, "bin.wallModes.fixed:c4")],
  ["7#0: a T with no width clearance, R0.5", sweepCase(7, 0)],
  ["7#115: a stop, no width clearance", sweepCase(7, 115)],
  ["11#18: a T with no length clearance", sweepCase(11, 18)],
  ["7#28 (cutout off): a T, chamfered scoops against the stem, divider lowered", sweepCase(7, 28, "bin.dividerCutouts.off:c4")],
]

// Full-height divider, 2 × 1 × 4, R2, rail fillets off, no width clearance: a sheet on x = 0.6 from z 9 up if the plate's line opens only by the wall's strip.
const fullHeight = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 2, railFilletMode: "off", plateWidthClearance: 0 }
  const layout = withIds(splitLeaf(LEAF, [], "x", 0, cavityContext(p)))
  return withWallMode({ ...p, layout }, walls(layout, cavityContext(p))[0].id, true)
})()

describe("removable plates over a rounded floor: the review's cases build at both qualities", () => {
  it.each(["preview", "export"] as const)("no width clearance under a full-height divider (%s)", { timeout: 60_000 }, (q) => {
    expect(accepted(fullHeight)).toBe(true)
    expect(failure(fullHeight, q)).toBeNull()
  })
  it.each(["preview", "export"] as const)("blocker 1, a centred plate with no clearances (%s)", { timeout: 60_000 }, (q) => {
    expect(accepted(centred)).toBe(true)
    expect(failure(centred, q)).toBeNull()
  })
  it.each([["preview", PREVIEW_RESOLUTION], ["export", EXPORT_RESOLUTION]] as const)("19#26: the rounded cavity and mould share the 6.88 mm floor (%s)", { timeout: 60000 }, (q, res) => {
    const p = sweepCase(19, 26)
    expect(accepted(p)).toBe(true)
    expect(failure(p, q)).toBeNull()
    scoped((s) => {
      const body = s.own(buildBin(wasm, p, res))
      const { mesh, warning } = exportMesh(body, wasm, "mesh")
      expect({ closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ closed: true, zero: 0, warning: undefined })
    })
  })
  it.each(PINS)("%s", { timeout: 120_000 }, (_, p) => {
    expect(accepted(p)).toBe(true)
    expect([failure(p, "preview"), failure(p, "export")]).toEqual([null, null])
  })
})

describe("removable plates over a rounded floor, the randomized sweep", () => {
  // ~15 s alone.
  it("gate sample (seed 7, cases 0–19), no exemption", { timeout: 120_000 }, () => {
    const r = runBinSweep(wasm, 7, 0, 20, ["preview", "export"], removableSweepCase)
    expect(r.failures.map((f) => `7#${f.case} ${f.what} ${f.rule}`)).toEqual([])
    expect(r.accepted + r.repairsBuilt).toBeGreaterThan(15)
  })
  it.each([7, 11, 19, 23, 31])("seed %i, cases 0–199: no accepted case or verified repair fails (deep)", { tags: ["deep"], timeout: 1_800_000 }, (seed) => {
    const r = runBinSweep(wasm, seed, 0, 200, ["preview", "export"], removableSweepCase)
    expect(r.accepted + r.repairsBuilt).toBeGreaterThan(150)
    expect(r.failures.map((f) => `${seed}#${f.case} ${f.what} ${f.rule}`)).toEqual([])
  })
})
