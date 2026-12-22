/** With the generator's validation mocked away, the oracle on the built solid still refuses the repros on export. */
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { listText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { DEFAULT_BASEPLATE_BUILD, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"
import type { PartSpec, Quality } from "./protocol"

const bypass = { on: false }
vi.mock("@/tools/gridfinity/core/weightedChecks", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/tools/gridfinity/core/weightedChecks")>()
  return { ...orig, weightedSeatErrors: (p: Parameters<typeof orig.weightedSeatErrors>[0]) => (bypass.on ? [] : orig.weightedSeatErrors(p)) }
})

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const W1: BaseplateBuild = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1, style: "weighted", magnetHoles: true, splitMode: "off" }
const plate = (p: Partial<BaseplateBuild>): PartSpec => ({ kind: "baseplate", params: { ...W1, ...p } })

function failures(part: PartSpec, quality: Quality, workers = 1): (BuildError | null)[] {
  const { jobs } = planJobs(part, quality, workers)
  return jobs.map((job) => {
    try {
      buildPart(wasm, job)
      return null
    } catch (e) {
      if (e instanceof BuildError) return e
      throw e
    }
  })
}

describe("Weighted seat oracle in the worker", () => {
  beforeEach(() => {
    bypass.on = true
  })

  it("the generator refuses the repros first, with the analysis' text (input, not retryable)", () => {
    bypass.on = false
    const [f] = failures(plate({ weightPocketSize: 30, weightPocketDepth: 4.5 }), "preview")
    expect(f?.failure).toMatchObject({ stage: "input", retryable: false })
    expect(listText(f!.failure.messages)).toBe("O bolso do peso abre o fundo de 4 furos de ímã.")
    const [g] = failures(plate({ magnetDepth: 6.3, magnetChamfer: 6.2 }), "export")
    expect(listText(g!.failure.messages)).toMatch(/atravessa a lateral da base na célula \[1, 1\]/)
  })

  it("export: the repros fail at the oracle stage, naming the piece and the cell; the controls build", () => {
    for (const p of [{ magnetChamfer: 0.4, weightPocketDepth: 6.2 }, { weightPocketSize: 30, weightPocketDepth: 4.5 }, { magnetDepth: 6.3, magnetChamfer: 6.2 }]) {
      const [f] = failures(plate(p), "export")
      expect(f?.failure).toMatchObject({ stage: "oracle", rule: "baseplate.weighted.seat", retryable: false })
      expect(listText(f!.failure.messages)).toMatch(/célula 1, 1/)
    }
    expect(failures(plate({}), "export")).toEqual([null])
    expect(failures(plate({ magnetChamfer: 0.8, screwHoles: true }), "export")).toEqual([null])
  })

  it("preview leaves the seats to the analysis (no sections): the repro previews", () => {
    expect(failures(plate({ weightPocketSize: 30, weightPocketDepth: 4.5 }), "preview")).toEqual([null])
  })

  it("a split plate checks each piece on its own share (2 × 2 on a 50 mm bed, 4 workers)", () => {
    const part = plate({ cellsX: 2, cellsY: 2, splitMode: "auto", bedWidth: 50, bedDepth: 50, weightPocketSize: 30, weightPocketDepth: 4.5, joinMethod: "none" })
    const out = failures(part, "export", 4)
    expect(out.length).toBe(4)
    expect(out.every((f) => f?.failure.stage === "oracle")).toBe(true)
    expect(failures(plate({ cellsX: 2, cellsY: 2, splitMode: "auto", bedWidth: 50, bedDepth: 50, joinMethod: "none" }), "export", 4)).toEqual([null, null, null, null])
  })
})
