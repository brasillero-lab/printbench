import type { Manifold } from "manifold-3d"
import { afterAll, describe, expect, it } from "vitest"

import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { xorVolume } from "@/shared/test/geometry"

import { baseplateErrors, buildBaseplateParts } from "./assembly"
import {
  baseplateSplit,
  buildBaseplate,
  disposePlateSolidCache,
  type BaseplateBuild,
  type PlateSolidCache,
} from "./baseplate"
import { setupJointTests, wasm, FRAME_7x3, TALL, VOL_EPS, cutterUnion, own, parts, plate, vol } from "./joints.fixtures"

setupJointTests()

const unsplit = new Map<string, Manifold>()
afterAll(() => {
  for (const m of unsplit.values()) m.delete()
  unsplit.clear()
})
function unsplitPlate(p: BaseplateBuild): Manifold {
  const key = JSON.stringify({ ...p, joinMethod: null, joinMax: null })
  let m = unsplit.get(key)
  if (!m) {
    m = buildBaseplate(wasm, p, PREVIEW_RESOLUTION)
    unsplit.set(key, m)
  }
  return m
}

// 3 × 3 cut at x = 2 has the same seam and per-method joint kinds and counts as the auto-split 7 × 3, at 9 cells instead of 21.
const WEIGHTED_3x3 = { cellsX: 3, cellsY: 3, style: "weighted" as const, magnetHoles: true, splitMode: "manual" as const, cutsX: [2], cutsY: [] }

describe("split pieces reassemble into the unsplit plate", () => {
  const cases: [string, Partial<BaseplateBuild>][] = [
    ["frame, no joint", { ...FRAME_7x3, joinMethod: "none" }],
    ["frame, auto (clip)", FRAME_7x3],
    ["padded frame, butterfly in the padding", { ...FRAME_7x3, fitDepth: 160, joinMethod: "butterfly" }],
    ["frame, pins", { ...FRAME_7x3, joinMethod: "pins" }],
    ["tall frame, screws", { ...FRAME_7x3, ...TALL, joinMethod: "screws", screwsPerCell: 2 }],
    ["weighted, auto (butterfly)", WEIGHTED_3x3],
    ["weighted, clip", { ...WEIGHTED_3x3, joinMethod: "clip" }],
    ["weighted, pins", { ...WEIGHTED_3x3, joinMethod: "pins", screwHoles: true }],
    ["weighted, screws", { ...WEIGHTED_3x3, joinMethod: "screws", weightPocketDepth: 5.1 }],
    ["weighted, mounted corners", { ...WEIGHTED_3x3, mountStyle: "countersink", mountCells: "corners", mountPadding: false }],
    ["padded, start/end", { ...FRAME_7x3, fitWidth: 330, fitDepth: 150, alignX: "start", alignY: "end", mountStyle: "counterbore" }],
    ["padded, end/start, butterfly", { ...FRAME_7x3, fitWidth: 330, fitDepth: 150, alignX: "end", alignY: "start", joinMethod: "butterfly" }],
    ["padded weighted, centred, 2 × 2 pieces", { ...WEIGHTED_3x3, cellsX: 4, cellsY: 4, cutsX: [2], cutsY: [2], fitWidth: 194, fitDepth: 194 }],
  ]
  for (const [name, patch] of cases) {
    it(name, () => {
      const p = plate(patch)
      expect(baseplateErrors(p)).toEqual([])
      const ps = parts(p)
      const pieces = ps.filter((x) => x.role === "piece").map((x) => x.solid)
      expect(pieces.length).toBe(baseplateSplit(p).pieces.length)
      expect(pieces.length).toBeGreaterThan(1)
      for (const m of pieces) {
        expect(m.status()).toBe("NoError")
        const comps = m.decompose()
        expect(comps).toHaveLength(1)
        for (const c of comps) c.delete()
      }
      const whole = unsplitPlate(p)
      const joined = own(wasm.Manifold.union(pieces))
      const cut = cutterUnion(p, PREVIEW_RESOLUTION)
      // joined = whole − joint pockets
      const expected = cut ? own(whole.subtract(cut)) : whole
      expect(xorVolume(joined, expected)).toBeLessThan(VOL_EPS)
      expect(Math.abs(vol(joined) - pieces.reduce((s, m) => s + vol(m), 0))).toBeLessThan(VOL_EPS)
      const pocket = vol(whole) - vol(expected)
      if (p.joinMethod === "none") expect(cut).toBeNull()
      else expect(pocket).toBeGreaterThan(1)
    })
  }

  it("the cached plate (connectors and split changed in between) builds the same pieces", () => {
    const cache: PlateSolidCache = {}
    try {
      const base = { cellsX: 3, cellsY: 2, style: "weighted" as const, magnetHoles: true, splitMode: "manual" as const }
      const variants = [
        plate({ ...base, cutsX: [2], cutsY: [] }),
        plate({ ...base, joinMethod: "pins", cutsX: [1, 2], cutsY: [] }),
        plate({ ...base, joinMethod: "clip", joinMax: 2, cutsX: [1], cutsY: [1] }),
        plate({ ...base, joinMethod: "clip", joinMax: 2, cutsX: [1], cutsY: [1], clipClearance: 0.12, clipAperto: 0.36 }),
        plate({ ...base, joinMethod: "clip", joinMax: 2, cutsX: [1], cutsY: [1] }),
      ]
      const baselines = new Map<string, ReturnType<typeof buildBaseplateParts>>()
      for (const preview of [false, true]) {
        for (const p of variants) {
          const a = buildBaseplateParts(wasm, p, PREVIEW_RESOLUTION, { cache, preview })
          for (const x of a) own(x.solid)
          const key = `${JSON.stringify(p)}:${preview}`
          let b = baselines.get(key)
          if (!b) {
            b = buildBaseplateParts(wasm, p, PREVIEW_RESOLUTION, { preview })
            for (const x of b) own(x.solid)
            baselines.set(key, b)
          }
          expect(a.map((part) => part.key).sort()).toEqual(b.map((part) => part.key).sort())
          const byKey = new Map(b.map((part) => [part.key, part]))
          for (const piece of a) {
            const expected = byKey.get(piece.key)!
            expect(piece.name).toBe(expected.name)
            expect(piece.role).toBe(expected.role)
            expect(xorVolume(piece.solid, expected.solid), piece.key).toBeLessThan(1e-6)
          }
        }
      }
      expect(cache.entries?.size).toBeGreaterThan(0)
      expect(cache.clips?.size).toBeGreaterThan(0)
    } finally {
      disposePlateSolidCache(cache)
    }
  }, 60000)
})

/** Polygon loops of a slice; outer boundaries have positive area. */
