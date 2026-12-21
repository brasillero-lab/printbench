// The receiver's section heights are summed in the plate height's order, so a face is never an ulp off its neighbour.
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { DEFAULT_BASEPLATE_BUILD, baseplateHeight, receiverSections, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import { clipBottom } from "@/tools/gridfinity/core/clip"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"
import type { Quality } from "./protocol"
import { runBaseSweep, type BaseSweepResult } from "./baseSweep"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function check(r: BaseSweepResult) {
  expect(r.failures.map((f) => `#${f.case} ${f.what}: ${f.failure}`)).toEqual([])
  return r
}

function failure(p: BaseplateBuild, quality: Quality): string | null {
  try {
    for (const j of planJobs({ kind: "baseplate", params: p }, quality, 1).jobs) buildPart(wasm, j)
    return null
  } catch (e) {
    if (e instanceof BuildError) return e.failure.rule ?? e.failure.stage
    throw e
  }
}

describe("the sweep's repros (they failed at cd9760f with worker.mesh.watertight)", () => {
  // (7.1 + 4.65) + 6.45 = 18.2 against (6.45 + 7.1) + 4.65 = 18.200000000000003.
  const tall: BaseplateBuild = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1, style: "weighted", weightedFloor: 6.45, profileStart: 7.1, splitMode: "off" }
  // The clip's shelf (5 + 7.1) + 0.7 = 12.799999999999999 against the receiver's (7.1 + 0.7) + 5 = 12.8.
  const clips: BaseplateBuild = {
    ...DEFAULT_BASEPLATE_BUILD,
    cellsX: 2,
    cellsY: 2,
    style: "weighted",
    weightedFloor: 5,
    profileStart: 7.1,
    joinMethod: "clip",
    mountStyle: "countersink",
    mountCells: "corners",
    mountPadding: false,
    screwHoles: true,
    bedWidth: 60,
    bedDepth: 60,
  }

  it("build at both qualities", () => {
    for (const p of [tall, clips]) for (const q of ["preview", "export"] as const) expect(failure(p, q), q).toBeNull()
  })

  it("the receiver's heights are the plate's and the clip shelf's, exactly", () => {
    for (const [F, s] of [
      [6.45, 7.1],
      [5, 7.1],
      [7.05, 1],
      [6.4, 0.35],
    ]) {
      const p = { style: "weighted" as const, weightedFloor: F, profileStart: s }
      const z = receiverSections(s, F).map((x) => x.z)
      expect(z[z.length - 1]).toBe(baseplateHeight(p))
      expect(z[2]).toBe(clipBottom(p))
    }
  })
})

describe("seeded sweep: analysis accepts ⇒ worker builds", () => {
  it("gate: seed 1, 20 cases (deep runs 400 cases × 5 seeds)", { timeout: 60_000 }, () => {
    const r = check(runBaseSweep(wasm, 1, 0, 20))
    expect(r.accepted).toBeGreaterThan(1)
    expect(r.repairsBuilt).toBeGreaterThan(3)
  })

  for (const seed of [1, 2, 3, 7, 73]) {
    it(`deep: seed ${seed}, 400 cases`, { tags: ["deep"], timeout: 600_000 }, () => {
      check(runBaseSweep(wasm, seed, 0, 400))
    })
  }
})
