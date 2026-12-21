import { describe, expect, it } from "vitest"

import { DEFAULT_BASEPLATE, DEFAULT_BASEPLATE_BUILD } from "@/tools/gridfinity/core/baseplate"
import { buildSpec } from "./part"
import { snapshotPart } from "./snapshot"

describe("gridfinity bed area integration", () => {
  it("default baseplate builds use the shared default bed area (260 × 260 mm)", () => {
    expect([DEFAULT_BASEPLATE_BUILD.bedWidth, DEFAULT_BASEPLATE_BUILD.bedDepth]).toEqual([260, 260])
  })

  it("is not a part parameter: the build gets it, the saved part doesn't", () => {
    const stored = { kind: "baseplate" as const, params: { ...DEFAULT_BASEPLATE, cellsX: 6, cellsY: 4 } }
    expect(stored.params).not.toHaveProperty("bedWidth")
    const built = buildSpec(stored, { bedWidth: 220, bedDepth: 180 })
    expect(built.kind === "baseplate" && [built.params.bedWidth, built.params.bedDepth]).toEqual([220, 180])
    expect(snapshotPart(stored).params).not.toHaveProperty("bedWidth")
  })
})
