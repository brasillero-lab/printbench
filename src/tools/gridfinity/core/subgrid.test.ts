import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, seatedFootZOnBaseplate } from "./baseplate"
import { DEFAULT_BIN, binHoleSites, binParamErrors, buildBin, foot, footCentres, seatedFootZOnBin, type BinParams } from "./bin"
import { halfCellLines } from "./layout"

// Sub-grid feet: the spec foot (35.6 / 37.2 / 41.5) with every width
// reduced by 42 − 42/k; k = 2: 14.6 / 16.2 / 20.5. Holes 8 mm in from the bin's grid edges (spec).
const EPS = 1e-3

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = (m: Manifold) => (owned.push(m), m)
const bin = (patch: Partial<BinParams>) => own(buildBin(wasm, { ...DEFAULT_BIN, ...patch }, EXPORT_RESOLUTION))

interface Loop {
  area: number
  w: number
  cx: number
  cy: number
}
function loops(cs: CrossSection): Loop[] {
  const out = cs.toPolygons().map((poly) => {
    let a = 0
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      a += (x * ny - nx * y) / 2
    })
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    return { area: a, w: Math.max(...xs) - Math.min(...xs), cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 }
  })
  cs.delete()
  return out
}
const roundedArea = (w: number, r: number) => w * w - (4 - Math.PI) * r * r
function overlap(a: Manifold, b: Manifold, dx: number, dy: number, dz: number): number {
  const moved = b.translate([dx, dy, dz])
  const both = a.intersect(moved)
  const v = both.volume()
  moved.delete()
  both.delete()
  return v
}

describe("sub-grid feet", () => {
  it("half foot: widths 14.6 / 16.2 / 20.5 with the spec radii", () => {
    const f = own(foot(wasm, EXPORT_RESOLUTION, 2))
    expect(f.status()).toBe("NoError")
    for (const [z, w, r] of [
      [EPS, 14.6 + 2 * EPS, 0.8 + EPS],
      [1.7, 16.2, 1.6],
      [4.75 - EPS, 20.5 - 2 * EPS, 3.75 - EPS],
    ] as const) {
      const [l] = loops(f.slice(z))
      expect(l.w).toBeCloseTo(w, 3)
      expect(l.area).toBeCloseTo(roundedArea(w, r), 1)
    }
    // 10.0 top, 4.1 bottom.
    const q = own(foot(wasm, EXPORT_RESOLUTION, 4))
    expect(loops(q.slice(EPS))[0].w).toBeCloseTo(4.1 + 2 * EPS, 3)
    expect(loops(q.slice(4.75 - EPS))[0].w).toBeCloseTo(10 - 2 * EPS, 3)
  })

  it("1.5 × 1 bin with half feet: 62.5 × 41.5, 3 × 2 feet on the 21 mm pitch", () => {
    const m = bin({ cellsX: 1.5, cellsY: 1, footDivision: 2 })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const b = m.boundingBox()
    expect(b.max[0] - b.min[0]).toBeCloseTo(62.5, 6)
    expect(b.max[1] - b.min[1]).toBeCloseTo(41.5, 6)
    const feet = loops(m.slice(EPS)).filter((l) => l.area > 0)
    expect(feet).toHaveLength(6)
    const xs = [...new Set(feet.map((l) => +l.cx.toFixed(6)))].sort((a, c) => a - c)
    expect(xs).toEqual([-21, 0, 21])
    expect(footCentres({ cellsX: 1.5, cellsY: 1, footDivision: 2 })).toHaveLength(6)
  })

  it("holes: forced to the four corners, 8 mm in from the grid edges, inside the half feet", () => {
    const p = { ...DEFAULT_BIN, cellsX: 1.5, cellsY: 1, footDivision: 2, holes: "magnet" as const, holeLayout: "all" as const }
    expect(binHoleSites(p).map((s) => [s.x, s.y])).toEqual([
      [-23.5, -13],
      [-23.5, 13],
      [23.5, -13],
      [23.5, 13],
    ])
    const m = bin(p)
    const holes = loops(m.slice(0.5)).filter((l) => l.area < 0)
    expect(holes).toHaveLength(4)
    for (const h of holes) expect(h.w).toBeCloseTo(6.5, 6)
    expect(loops(m.slice(0.5)).filter((l) => l.area > 0)).toHaveLength(6)
    // 2.5 from the half-foot centre.
    expect(binParamErrors({ ...p, magnetRelease: "outer" })).toEqual([])
    expect(bin({ ...p, magnetRelease: "outer" }).status()).toBe("NoError")
  })

  it("validation: 1/k steps, holes only where they fit (vase mode too: combinations.test.ts)", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, ...patch })
    expect(errs({ cellsX: 1.5, footDivision: 2 })).toEqual([])
    expect(errs({ cellsX: 1.5 })).not.toHaveLength(0)
    expect(errs({ cellsX: 1.25, footDivision: 2 })).not.toHaveLength(0)
    expect(errs({ cellsX: 4 / 3, footDivision: 3 })).toEqual([])
    expect(errs({ cellsX: 0.5, cellsY: 0.5, footDivision: 2 })).toEqual([])
    expect(errs({ footDivision: 5 })).not.toHaveLength(0)
    expect(errs({ footDivision: 3, holes: "magnet" })).not.toHaveLength(0)
    expect(errs({ footDivision: 4, holes: "screw" })).not.toHaveLength(0)
    expect(errs({ footDivision: 3, holes: "screw" })).toEqual([])
    expect(errs({ footDivision: 2, vaseMode: true })).toEqual([])
    expect(errs({ footDivision: 3, vaseMode: true, holes: "magnet" })).not.toHaveLength(0)
  })

  it("divider snap lines follow the foot pitch (21 / k)", () => {
    expect(halfCellLines(3, 21)).toEqual([-31.5, -21, -10.5, 0, 10.5, 21, 31.5])
  })

  it("seats on a Frame and a Weighted plate (real intersection ≈ 0)", () => {
    const m = bin({ cellsX: 1.5, cellsY: 1, footDivision: 2 })
    for (const style of ["frame", "weighted"] as const) {
      const plateParams = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, cellsY: 1, style }
      const plate = own(buildBaseplate(wasm, plateParams, EXPORT_RESOLUTION))
      const seat = seatedFootZOnBaseplate(plateParams, { cellsX: 1.5, cellsY: 1 })
      expect(seat).toBeCloseTo(style === "frame" ? 0.25 : 6.65, 6)
      expect(overlap(plate, m, -10.5, 0, seat)).toBeLessThan(1e-3)
      expect(overlap(plate, m, -10.5, 0, seat - 0.05)).toBeGreaterThan(0.1)
    }
    const one = bin({ cellsX: 1, cellsY: 1, footDivision: 2 })
    const plate = own(buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION))
    expect(overlap(plate, one, 0, 0, 0)).toBeLessThan(1e-3)
    expect(overlap(plate, one, 0, 0, -0.05)).toBeGreaterThan(0.1)
  })

  it("stacks on a regular bin and a regular bin stacks on it", () => {
    const half = bin({ cellsX: 1, cellsY: 1, footDivision: 2 })
    const whole = bin({ cellsX: 1, cellsY: 1 })
    for (const [lower, upper] of [
      [whole, half],
      [half, whole],
    ] as const) {
      const seat = seatedFootZOnBin({ ...DEFAULT_BIN, cellsX: 1 })
      expect(seat).toBeCloseTo(21 - 0.35, 6)
      expect(overlap(lower, upper, 0, 0, seat)).toBeLessThan(1e-3)
      expect(overlap(lower, upper, 0, 0, seat - 0.05)).toBeGreaterThan(0.1)
    }
  })
})
