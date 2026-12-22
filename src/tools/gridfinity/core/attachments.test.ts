import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { scoped } from "@/shared/geometry/scope"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binHoleSites, binParamErrors as binParamMessages, buildBin, type BinParams } from "./bin"
import { buildBinParts } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// spec: foot bottom face 35.6 wide, R0.8 (42/k feet: 35.6 − (42 − 42/k)); spec: holes Ø6.5 / Ø3;
// Release slot: width 2, length 1.5.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const bin = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, cellsX: 1, ...patch })
const errs = (patch: Partial<BinParams>) => binParamErrors(bin(patch))
const holeLoops = (m: Manifold, z: number) => {
  const cs = m.slice(z)
  const out = cs.toPolygons().filter((poly) => {
    let a = 0
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      a += x * ny - nx * y
    })
    return a < 0
  })
  cs.delete()
  return out
}

describe("hole footprints", () => {
  it("overlapping holes on minimal fractional bins are refused", () => {
    // ½ × ½ with half feet: four Ø6.5 pockets at (±2.5, ±2.5), 5 apart.
    expect(binHoleSites(bin({ cellsX: 0.5, cellsY: 0.5, footDivision: 2, holes: "magnet" })).map((s) => [s.x, s.y])).toContainEqual([2.5, 2.5])
    expect(errs({ cellsX: 0.5, cellsY: 0.5, footDivision: 2, holes: "magnet" }).join(" ")).toMatch(/sobrepõem/)
    // Ø3 screws there are 5 apart: they fit.
    expect(errs({ cellsX: 0.5, cellsY: 0.5, footDivision: 2, holes: "screw" })).toEqual([])
    // ⅓ × ⅓ with third feet: screws at (±1, ±1), 2 apart.
    expect(errs({ cellsX: 1 / 3, cellsY: 1 / 3, footDivision: 3, holes: "screw" }).join(" ")).toMatch(/sobrepõem/)
    expect(errs({ cellsX: 1 / 3, cellsY: 1, footDivision: 3, holes: "screw" }).join(" ")).toMatch(/sobrepõem/)
    // ⅔ × ⅔: screws 6 from the centre, 1 off their foot centre: inside.
    expect(errs({ cellsX: 2 / 3, cellsY: 2 / 3, footDivision: 3, holes: "screw" })).toEqual([])
    expect(errs({ cellsX: 1, cellsY: 1, footDivision: 2, holes: "magnet+screw", magnetRelease: "outer" })).toEqual([])
  })

  it("accepted fractional holes are cut as separate pockets inside their feet", () => {
    const m = buildBin(wasm, bin({ cellsX: 2 / 3, cellsY: 2 / 3, footDivision: 3, holes: "screw" }), EXPORT_RESOLUTION)
    owned.push(m)
    const holes = holeLoops(m, 0.5)
    expect(holes).toHaveLength(4)
    for (const h of holes) {
      const xs = h.map((v) => v[0])
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3, 6)
    }
  })

  it("release slots: the whole footprint inside the foot face, rounded corners included", () => {
    expect(errs({ holes: "magnet", magnetRelease: "outer" })).toEqual([])
    expect(errs({ holes: "magnet", magnetRelease: "inner" })).toEqual([])
    // Inner, length 40: out through the far side of the foot.
    expect(errs({ holes: "magnet", magnetRelease: "inner", magnetReleaseLength: 40 }).join(" ")).toMatch(/face de baixo/)
    // Tip (17.60, 17.60), r 0.1: inside the straight bounds but 0.84 from the R0.8 corner centre (17, 17).
    expect(errs({ holes: "magnet", magnetRelease: "outer", magnetReleaseWidth: 0.2, magnetReleaseLength: 3.25 }).join(" ")).toMatch(
      /face de baixo/
    )
    expect(errs({ holes: "magnet", magnetRelease: "inner", magnetReleaseLength: 12 })).toEqual([])
    expect(errs({ holes: "magnet", magnetRelease: "inner", magnetReleaseLength: 16 }).join(" ")).toMatch(/encosta/)
  })

  it("cutters that touch up to rounding are refused; a real gap passes and stays separate", () => {
    // Tips at (±1, ±1), r 1: 5e-13 short of 12√2 − 3.25 still touches only thanks to the numeric margin.
    const touching = 12 * Math.SQRT2 - 3.25
    expect(errs({ holes: "magnet", magnetRelease: "inner", magnetReleaseLength: touching - 5e-13 }).join(" ")).toMatch(/encosta/)
    expect(errs({ holes: "magnet", magnetRelease: "inner", magnetReleaseLength: touching })).not.toEqual([])
    const ok = bin({ holes: "magnet", magnetRelease: "inner", magnetReleaseLength: touching - 0.01 })
    expect(binParamErrors(ok)).toEqual([])
    const m = buildBin(wasm, ok, EXPORT_RESOLUTION)
    owned.push(m)
    expect(holeLoops(m, 0.5)).toHaveLength(4)
  })

  it("containment allows for the faceted foot corner at the coarsest resolution", () => {
    // Tip disc reaches 0.7 − δ + 0.1 from the R0.8 corner centre; the preview polygon (9 segments per corner) sits
    // 0.8 · (1 − cos 5°) ≈ 0.00304 inside the arc, so δ = 0.001 pokes out and δ = 0.01 passes.
    const len = (delta: number) => 4 * Math.SQRT2 + 0.7 - 3.25 - delta
    const slot = (delta: number) => bin({ holes: "magnet", magnetRelease: "outer", magnetReleaseWidth: 0.2, magnetReleaseLength: len(delta) })
    expect(binParamErrors(slot(0.001)).join(" ")).toMatch(/face de baixo/)
    expect(binParamErrors(slot(0.01))).toEqual([])
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const outerArea = (q: BinParams) => {
        const m = buildBin(wasm, q, res)
        owned.push(m)
        const cs = m.slice(0.01)
        const area = Math.max(...cs.toPolygons().map((poly) => poly.reduce((a, [x, y], i) => a + (x * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * y) / 2, 0)))
        cs.delete()
        return area
      }
      expect(outerArea(slot(0.01))).toBeCloseTo(outerArea(bin({ holes: "magnet" })), 9)
    }
  })

  it("vase mode checks the inserts' attachments on the real parameters", () => {
    const vase = (patch: Partial<BinParams>) => errs({ vaseMode: true, ...patch })
    expect(vase({ holes: "magnet", magnetRelease: "outer" })).toEqual([])
    expect(vase({ holes: "magnet", magnetRelease: "outer", magnetReleaseWidth: 10 }).join(" ")).toMatch(/face de baixo/)
    expect(vase({ holes: "magnet+screw", supportlessHoles: true, screwDepth: 2.7 }).join(" ")).toMatch(/sem suporte/)
    expect(vase({ holes: "magnet+screw", supportlessHoles: true, screwDepth: 4 })).toEqual([])
    expect(() => buildBinParts(wasm, bin({ vaseMode: true, holes: "magnet", magnetRelease: "outer", magnetReleaseWidth: 10 }), EXPORT_RESOLUTION)).toThrow()
  })
})

describe("scope", () => {
  it("deletes everything it owns when the work throws, and keeps the result otherwise", () => {
    const deleted: string[] = []
    const thing = (name: string) => ({ name, delete: () => deleted.push(name) })
    expect(() =>
      scoped((s) => {
        s.own(thing("a"))
        s.own(thing("b"))
        throw new Error("boom")
      })
    ).toThrow("boom")
    expect(deleted).toEqual(["b", "a"])
    deleted.length = 0
    const kept = scoped((s) => {
      s.own(thing("c"))
      return s.keep(s.own(thing("d")))
    })
    expect(kept.name).toBe("d")
    expect(deleted).toEqual(["c"])
  })
})
