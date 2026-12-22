import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { errorText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, buildBin, type BinParams } from "@/tools/gridfinity/core/bin"
import type { Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"
import { runVaseSweep, sweepCase, type SweepResult } from "./vaseSweep"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function failure(p: BinParams, quality: "preview" | "export"): BuildError | null {
  try {
    buildPart(wasm, planJobs({ kind: "bin", params: p }, quality, 1).jobs[0])
    return null
  } catch (e) {
    if (e instanceof BuildError) return e
    throw e
  }
}
const both = (p: BinParams) => (["preview", "export"] as const).map((q) => failure(p, q)?.failure.rule ?? null)
const accepted = (p: BinParams) => !analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).diagnostics.some((d) => d.severity === "error")

function check(r: SweepResult) {
  expect(r.failures.map((f) => `#${f.case} ${f.what}: ${f.failure}`)).toEqual([])
  return r
}

describe("the review repros, in the worker", () => {
  it("2: a 1e-10 fine slit is refused before geometry (it failed the oracle at d4b0b19…c931642), so 'Usar fenda fina' is not offered; the offered repair builds", () => {
    const p: BinParams = { ...DEFAULT_BIN, vaseMode: true, vaseSlit: "visible", vaseVisibleSlitWidth: 90, vaseSliceWidth: 1e-10 }
    expect(both({ ...p, vaseSlit: "fine" })).toEqual(["worker.input.params", "worker.input.params"])
    expect(errorText(failure({ ...p, vaseSlit: "fine" }, "preview"))).toMatch(/pelo menos 0,001 mm/)
    const a = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    expect(a.repairs.map((r) => r.id)).toEqual(["bin.vaseVisibleSlitWidth=0.1", "bin.vaseMode.off"])
    for (const r of a.repairs) expect(both(applyPatch({ kind: "bin", params: p }, r.patch).params as BinParams), r.id).toEqual([null, null])
    expect(both({ ...p, vaseSlit: "fine", vaseSliceWidth: 0.001 })).toEqual([null, null])
  })

  it("final 5: a divider-free 2 × 1 vase with a stored 0,0005 mm gap is accepted and builds (it did at d4b0b19)", () => {
    const p: BinParams = { ...DEFAULT_BIN, vaseMode: true, vaseDividerGap: 0.0005 }
    expect(accepted(p)).toBe(true)
    expect(both(p)).toEqual([null, null])
  })

  it("3: ¼ × ¼, 2,35 mm extrusion: accepted and built (reach 5,0)", () => {
    const p: BinParams = { ...DEFAULT_BIN, vaseMode: true, cellsX: 0.25, cellsY: 0.25, footDivision: 4, vaseExtrusionWidth: 2.35 }
    expect(accepted(p)).toBe(true)
    expect(both(p)).toEqual([null, null])
  })

  it("4: gap limit 0,08 mm: the offered 0,04 builds", () => {
    const layout: Layout = {
      kind: "split",
      axis: "x",
      weights: [39.95, 39.95],
      children: [{ kind: "leaf" }, { kind: "split", axis: "y", weights: [36.77, 1.13], children: [{ kind: "leaf" }, { kind: "leaf" }] }],
    }
    const p: BinParams = { ...DEFAULT_BIN, vaseMode: true, layout, vaseDividerGap: 0.04 }
    expect(accepted(p)).toBe(true)
    expect(both(p)).toEqual([null, null])
  })

  it("sweep finds: a full-depth notch under a reduced lip (the cut crosses the lip ring), a zero-area sliver at the minimum lip's shelf", () => {
    for (const [i, patch] of [
      [76, {}],
      [209, { vaseDividerGap: 0.1 }],
      [308, { vaseDividerGap: 0.1 }],
    ] as const) {
      const p = { ...sweepCase(1, i), ...patch }
      expect(accepted(p), `#${i}`).toBe(true)
      expect(both(p), `#${i}`).toEqual([null, null])
    }
  })
})

describe("a full-height bar against the rim: seed 73, case 248", () => {
  it("2 × 2 × 6, accepted: builds at both qualities (2c04abc refused the export: worker.mesh.self-intersection at the 42 mm rim)", () => {
    const p = sweepCase(73, 248)
    expect(accepted(p)).toBe(true)
    expect(both(p)).toEqual([null, null])
  })
})

describe("flat-top lip notches: the notch pocket starts inside the lip column (P1b final)", () => {
  it("seed 1, case 12 (vase, 4 mm walls) and case 49 (vase and regular, walls off the grid) build at both qualities", () => {
    // The stored 50 mm gap is past the alternating bar's limit (half the span), so it builds with the default.
    const c12 = { ...sweepCase(1, 12), vaseDividerGap: 0.1 }
    expect(accepted(c12)).toBe(true)
    expect(both(c12)).toEqual([null, null])
    const c49 = sweepCase(1, 49)
    for (const p of [{ ...c49, vaseDividerGap: 0.1 }, { ...c49, vaseMode: false }]) {
      expect(accepted(p)).toBe(true)
      expect(both(p)).toEqual([null, null])
    }
  })

  it("the configurations that failed at d4b0b19 build now, regular and vase (1 × 2 flat-top notched, 2,6 mm walls; reduced lip)", () => {
    const cases: BinParams[] = [
      { ...DEFAULT_BIN, cellsX: 1, cellsY: 2, heightUnits: 2, lipNotches: true, wallThickness: 2.6 },
      { ...DEFAULT_BIN, cellsX: 1, cellsY: 2, heightUnits: 5, lipNotches: true, lipStyle: "reduced", wallThickness: 1.8 },
      { ...DEFAULT_BIN, vaseMode: true, cellsX: 1, cellsY: 2, heightUnits: 2, lipNotches: true, vaseExtrusionWidth: 1.5 },
      { ...DEFAULT_BIN, vaseMode: true, cellsX: 1, cellsY: 2, heightUnits: 3, lipNotches: true, lipStyle: "reduced", vaseExtrusionWidth: 0.9 },
    ]
    for (const p of cases) {
      expect(accepted(p)).toBe(true)
      expect(both(p), JSON.stringify({ v: p.vaseMode, s: p.lipStyle, t: p.wallThickness, e: p.vaseExtrusionWidth })).toEqual([null, null])
    }
  })

  it("the solid is unchanged: volumes equal to d4b0b19's (the added sliver lies inside the column)", () => {
    // Volumes from buildBin at export resolution with the notch pocket kept out of the lip column.
    const pins: [Partial<BinParams>, number][] = [
      [{ cellsX: 1, cellsY: 2, heightUnits: 2, lipStyle: "reduced", wallThickness: 0.95 }, 24731.060881781243],
      [{ cellsX: 1, cellsY: 2, heightUnits: 2, lipStyle: "normal", wallThickness: 2.6 }, 27365.397492727214],
      [{ cellsX: 2, cellsY: 2, heightUnits: 3, lipStyle: "reduced", wallThickness: 1.8 }, 53302.67181086411],
      [{ cellsX: 1, cellsY: 2, heightUnits: 3, lipStyle: "normal", wallThickness: 3.2 }, 33542.278174636456],
    ]
    for (const [patch, volume] of pins) {
      const b = buildBin(wasm, { ...DEFAULT_BIN, lipNotches: true, lipTop: "flat", ...patch }, EXPORT_RESOLUTION)
      try {
        expect(b.volume()).toBeCloseTo(volume, 6)
      } finally {
        b.delete()
      }
    }
  })
})

describe("seeded vase sweep: analysis accepts ⇒ the worker builds (no exemption)", () => {
  it("gate sample (seed 1, cases 0–19; deep runs 412 cases × 3 seeds)", () => {
    const r = check(runVaseSweep(wasm, 1, 0, 20))
    expect(r.accepted + r.repairsBuilt).toBeGreaterThan(5)
  })

  it("412 cases, seeds 1, 73 and 7", { tags: ["deep"] }, () => {
    for (const seed of [1, 73, 7]) {
      const r = check(runVaseSweep(wasm, seed, 0, 412))
      expect(r.accepted).toBeGreaterThan(50)
    }
  })
})
