/** The generator is wrapped so a bad body (a ring, or empty) reaches the worker's postconditions despite validation. */
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { errorText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { DEFAULT_BIN, type BinParams } from "@/tools/gridfinity/core/bin"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"
import type { PartSpec, Quality } from "./protocol"

const inject: { body: ((wasm: ManifoldToplevel) => Manifold) | null } = { body: null }

vi.mock("@/tools/gridfinity/core/vase", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/tools/gridfinity/core/vase")>()
  return {
    ...orig,
    buildBinParts: (wasm: ManifoldToplevel, p: BinParams, res: Parameters<typeof orig.buildBinParts>[2]) => {
      const parts = orig.buildBinParts(wasm, p, res)
      if (inject.body) {
        parts[0].solid.delete()
        parts[0] = { ...parts[0], solid: inject.body(wasm) }
      }
      return parts
    },
  }
})

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const VASE: PartSpec = { kind: "bin", params: { ...DEFAULT_BIN, vaseMode: true } }

function failureOf(part: PartSpec, quality: Quality): BuildError | null {
  const { jobs } = planJobs(part, quality, 1)
  try {
    buildPart(wasm, jobs[0])
    return null
  } catch (e) {
    if (e instanceof BuildError) return e
    throw e
  }
}

describe("vase body postconditions with an injected body", () => {
  it("a ring (the cut does not cross the wall): two contours, refused by the oracle at both qualities", () => {
    // 2 × 1 envelope (83.5 × 41.5) from the foot top to 24.8, hollowed above the 5.8 floor: every section a ring.
    inject.body = (w) => {
      // Each intermediate named: a chained cube().translate() would leak the cube.
      const outerBox = w.Manifold.cube([83.5, 41.5, 19.8], true)
      const innerBox = w.Manifold.cube([81.1, 39.1, 20], true)
      const outer = outerBox.translate([0, 0, 5 + 9.9])
      const inner = innerBox.translate([0, 0, 5.8 + 10])
      const ring = outer.subtract(inner)
      for (const m of [outerBox, innerBox, outer, inner]) m.delete()
      return ring
    }
    try {
      for (const quality of ["preview", "export"] as const) {
        const err = failureOf(VASE, quality)
        expect(err?.failure, quality).toMatchObject({ stage: "oracle", rule: "bin.vase.contour", role: "body", retryable: false })
        expect(errorText(err)).toMatch(/corpo \(modo vaso\)”: a seção do corpo a .* mm do fundo tem 2 contornos/)
      }
    } finally {
      inject.body = null
    }
  })

  it("an empty body next to good feet: refused by the solid guard", () => {
    inject.body = (w) => w.Manifold.cube([0, 0, 0])
    try {
      for (const quality of ["preview", "export"] as const) {
        const err = failureOf(VASE, quality)
        expect(err?.failure, quality).toMatchObject({ stage: "solid", role: "body", retryable: false })
      }
    } finally {
      inject.body = null
    }
  })

  it("the real body passes (control)", () => {
    for (const quality of ["preview", "export"] as const) expect(failureOf(VASE, quality), quality).toBeNull()
  })
})
