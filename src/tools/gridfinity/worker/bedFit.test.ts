import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { thrownText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { DEFAULT_BASEPLATE_BUILD, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import { buildPart } from "./build"
import { checkBeds } from "./encode"
import { gatherParts, planJobs } from "./jobs"
import type { PartSpec } from "./protocol"
import { encodePartExport } from "./sets"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function exportParts(part: PartSpec) {
  const { jobs, slots } = planJobs(part, "export", 2)
  return gatherParts(part, "export", slots, jobs.map((j) => buildPart(wasm, j).parts), jobs)
}

describe("beds ZIP on the final list", () => {
  // Pieces 42 × 42 and 84 × 42 (spec: 42 mm cells).
  const at = (bedWidth: number, bedDepth: number): PartSpec => ({
    kind: "baseplate",
    params: { ...DEFAULT_BASEPLATE_BUILD, cellsX: 3, cellsY: 1, splitMode: "manual", cutsX: [1], cutsY: [], joinMethod: "none", bedWidth, bedDepth } as BaseplateBuild,
  })

  it("a piece larger than the bed: the ZIP is refused naming it, the single 3MF is written", () => {
    const part = at(60, 60)
    const parts = exportParts(part)
    expect(() => encodePartExport(part, parts, "beds", [60, 60])).toThrow(
      expect.objectContaining({
        failure: expect.objectContaining({
          stage: "encode",
          rule: "project.bed",
          retryable: false,
        }),
      })
    )
    expect(thrownText(() => encodePartExport(part, parts, "beds", [60, 60]))).toBe(
      "A peça “Base Gridfinity 3×1 — Base 2/2 (col 2, lin 1)” mede 84 × 42 mm e não cabe na mesa de 60 × 60 mm. Exporte sem separar por mesa (3MF único)."
    )
    expect(encodePartExport(part, parts, "3mf", [60, 60]).file.filename).toBe("baseplate-3x1.3mf")
  })

  it("every piece fits (turned when needed): the ZIP is written", () => {
    const part = at(50, 90)
    expect(encodePartExport(part, exportParts(part), "beds", [50, 90]).file.filename).toBe("baseplate-3x1-por-mesa.zip")
  })

  it("the check reads the placement as written: an object past the bed edge by more than 0.001 mm", () => {
    const tri = { positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]), indices: new Uint32Array([0, 1, 2]) }
    expect(() => checkBeds([{ name: "x", mesh: tri }], [10, 10])).not.toThrow()
    expect(() => checkBeds([{ name: "x", mesh: tri, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0.0009, 0, 0] }], [10, 10])).not.toThrow()
    expect(thrownText(() => checkBeds([{ name: "x", mesh: tri, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0.002, 0, 0] }], [10, 10]))).toMatch(/mede 10 × 10 mm/)
  })
})
