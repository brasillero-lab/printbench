import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import type { Affine } from "@/shared/geometry/stl"
import { DEFAULT_BIN, cavityContext, withWallMode, type BinParams } from "./bin"
import { LEAF, splitEqual, walls, withIds } from "./layout"
import { buildBinParts } from "./vase"

// Each object of a multi-object part exports at its own transform; STL merges them as placed.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const mat4 = (a: Affine) => [a[0], a[1], a[2], 0, a[3], a[4], a[5], 0, a[6], a[7], a[8], 0, a[9], a[10], a[11], 1] as const

function removable(p: BinParams, n = 2): BinParams {
  let q = { ...p, layout: splitEqual(withIds(LEAF), [], "x", n, cavityContext(p)) }
  for (const w of walls(q.layout, cavityContext(q))) q = withWallMode(q, w.id, true)
  return q
}

const CASES: [string, BinParams][] = [
  ["1×1, sliding lid + thumbscrews (review repro)", { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, slidingLid: true, thumbscrew: true }],
  ["3×2, sliding lid + thumbscrews + removable plates", removable({ ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 4, slidingLid: true, thumbscrew: true }, 3)],
  ["2×1, removable plates", removable({ ...DEFAULT_BIN, cellsX: 2 })],
  ["1×2, sliding lid", { ...DEFAULT_BIN, cellsX: 1, cellsY: 2, slidingLid: true }],
  ["vase 2×1, ½ feet", { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, vaseMode: true, footDivision: 2 }],
]

describe("multi-object exports: the placed objects never overlap, all on z = 0", () => {
  for (const [name, p] of CASES) {
    it(name, () => {
      const parts = buildBinParts(wasm, p, PREVIEW_RESOLUTION)
      const placed: Manifold[] = []
      try {
        expect(parts.length).toBeGreaterThan(1)
        for (const part of parts) placed.push(part.transform ? part.solid.transform(mat4(part.transform) as never) : part.solid.translate([0, 0, 0]))
        const boxes = placed.map((m) => m.boundingBox())
        for (const b of boxes) expect(b.min[2]).toBeCloseTo(0, 6)
        for (let i = 0; i < placed.length; i++) {
          for (let j = i + 1; j < placed.length; j++) {
            const [a, b] = [boxes[i], boxes[j]]
            const apart = [0, 1, 2].some((k) => a.max[k] <= b.min[k] + 1e-6 || b.max[k] <= a.min[k] + 1e-6)
            if (apart) continue
            const both = placed[i].intersect(placed[j])
            expect(both.volume(), `${parts[i].name} × ${parts[j].name}`).toBeLessThan(1e-6)
            both.delete()
          }
        }
      } finally {
        for (const m of placed) m.delete()
        for (const part of parts) part.solid.delete()
      }
    })
  }
})
