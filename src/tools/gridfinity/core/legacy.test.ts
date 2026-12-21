// Pins every exported part's volume, genus, bounds and slices to numbers stored from 09bb91c (export resolution), which
// the shared buildPlateSolid tests cannot catch; regenerate only on purpose. The spring clip changed clips and their
// pockets on purpose, so the clip row compares only the pieces below the shelf, apart from the seam chamfers.
import { readFileSync } from "node:fs"
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { buildBaseplateParts } from "./assembly"
import { DEFAULT_BASEPLATE_BUILD, type BaseplateBuild } from "./baseplate"

interface Stored {
  name: string
  role: string
  volume: number
  genus: number
  min: number[]
  max: number[]
  slices: { z: number; area: number; width: number | null; depth: number | null }[]
}
const fixture = JSON.parse(readFileSync(new URL("./fixtures/rect-plates-09bb91c.json", import.meta.url), "utf8")) as {
  commit: string
  resolution: { arcStepDeg: number }
  plates: { name: string; parts: Stored[] }[]
}

const FIXTURE_PLATES: [string, Record<string, unknown>][] = [
  ["Frame 3×2", { cellsX: 3, cellsY: 2 }],
  ["Frame 4×3 in 190 × 150, start / end", { cellsX: 4, cellsY: 3, fitWidth: 190, fitDepth: 150, alignX: "start", alignY: "end" }],
  ["Weighted 3×2, magnets and screws", { cellsX: 3, cellsY: 2, style: "weighted", magnetHoles: true, screwHoles: true }],
  ["Weighted 4×3 in 190 × 150, split 2 / 1, butterflies", { cellsX: 4, cellsY: 3, fitWidth: 190, fitDepth: 150, style: "weighted", magnetHoles: true, splitMode: "manual", cutsX: [2], cutsY: [1], joinMethod: "butterfly" }],
  ["Frame 6×2, split 2 / 4, clips", { cellsX: 6, cellsY: 2, splitMode: "manual", cutsX: [2, 4], cutsY: [], joinMethod: "clip" }],
  ["Weighted 2×2 in 110 × 110, countersinks in the corner cells and the padding", { cellsX: 2, cellsY: 2, fitWidth: 110, fitDepth: 110, style: "weighted", mountStyle: "countersink", mountCells: "corners", mountPadding: true }],
]
const CLIP_ROWS = new Set(["Frame 6×2, split 2 / 4, clips"])
const clipUnchanged = (z: number) => z >= 0.32 && z < 1.05

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

describe(`rectangular plates equal the pre-block-4 build (${fixture.commit})`, () => {
  it("the fixture lists these plates at export resolution", () => {
    // minSegment only shapes the bin lip's top fillet, not plates.
    expect(fixture.resolution.arcStepDeg).toBe(EXPORT_RESOLUTION.arcStepDeg)
    expect(fixture.plates.map((p) => p.name).sort()).toEqual(FIXTURE_PLATES.map(([n]) => n).sort())
  })

  for (const [name, patch] of FIXTURE_PLATES) {
    it(name, () => {
      const clipRow = CLIP_ROWS.has(name)
      const stored = fixture.plates.find((p) => p.name === name)!.parts.filter((x) => !clipRow || x.role === "piece")
      const parts = buildBaseplateParts(wasm, { ...DEFAULT_BASEPLATE_BUILD, ...patch } as BaseplateBuild, EXPORT_RESOLUTION)
      try {
        const compared = parts.filter((x) => !clipRow || x.role === "piece")
        expect(compared.map((x) => x.name).sort()).toEqual(stored.map((x) => x.name).sort())
        const byName = new Map(stored.map((x) => [x.name, x]))
        for (const x of compared) {
          const s = byName.get(x.name)!
          expect(x.role, x.name).toBe(s.role)
          if (!clipRow) expect(Math.abs(x.solid.volume() - s.volume), `${x.name} volume`).toBeLessThan(1e-4)
          expect(x.solid.genus(), `${x.name} genus`).toBe(s.genus)
          const b = x.solid.boundingBox()
          for (let k = 0; k < 3; k++) {
            expect(b.min[k]).toBeCloseTo(s.min[k], 6)
            expect(b.max[k]).toBeCloseTo(s.max[k], 6)
          }
          for (const sl of s.slices) {
            if (clipRow && !clipUnchanged(sl.z)) continue
            const cs = x.solid.slice(sl.z)
            try {
              const bb = cs.bounds()
              expect(Math.abs(cs.area() - sl.area), `${x.name} area at ${sl.z}`).toBeLessThan(1e-4)
              if (sl.width !== null) {
                expect(bb.max[0] - bb.min[0]).toBeCloseTo(sl.width, 6)
                expect(bb.max[1] - bb.min[1]).toBeCloseTo(sl.depth!, 6)
              }
            } finally {
              cs.delete()
            }
          }
        }
      } finally {
        for (const x of parts) x.solid.delete()
      }
    })
  }
})
