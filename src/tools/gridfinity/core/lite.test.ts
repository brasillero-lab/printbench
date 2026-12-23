import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors as binParamMessages, buildBin, type BinParams } from "./bin"
import { DEFAULT_LITE_BOTTOM, DEFAULT_LITE_WALL } from "./conventions"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Lite base (not in the spec): feet become 0.95 shells over a 1 mm bottom; hole bosses radius + 0.95,
// depth + 1.9. Foot sections (spec): 35.6 (z 0), 37.2 (z 0.8–2.6), 41.5 (z 4.75); floor 7.
const D = 0.95
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = (m: Manifold) => (owned.push(m), m)
const params = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch })
const bin = (patch: Partial<BinParams>) => own(buildBin(wasm, params(patch), EXPORT_RESOLUTION))

interface Loop {
  area: number
  w: number
  d: number
  cx: number
  cy: number
}
function loops(m: Manifold, z: number): Loop[] {
  const cs = m.slice(z)
  const out = cs.toPolygons().map((poly) => {
    let a = 0
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      a += (x * ny - nx * y) / 2
    })
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    return { area: a, w: x1 - x0, d: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
  })
  cs.delete()
  return out
}
const outerArea = (m: Manifold, z: number) => loops(m, z).filter((l) => l.area > 0).reduce((a, l) => a + l.area, 0)
const holesAt = (m: Manifold, z: number) => loops(m, z).filter((l) => l.area < 0)
function inside(m: Manifold, probe: Manifold): number {
  const both = m.intersect(probe)
  const v = both.volume()
  both.delete()
  probe.delete()
  return v
}

describe("lite floor", () => {
  it("defaults; solid by default", () => {
    expect(DEFAULT_LITE_BOTTOM).toBe(1)
    expect(DEFAULT_LITE_WALL).toBe(0.95)
    expect(DEFAULT_BIN.floorStyle).toBe("solid")
  })

  it("the exterior is unchanged (the lite bin is inside the solid one, same outline at every height)", () => {
    const solid = bin({})
    const lite = bin({ floorStyle: "lite" })
    const extra = own(lite.subtract(solid))
    expect(extra.volume()).toBeLessThan(1e-6)
    for (const z of [0.01, 0.5, 0.9, 2, 3.5, 4.74, 4.76, 6, 6.99, 15]) expect(outerArea(lite, z)).toBeCloseTo(outerArea(solid, z), 6)
    const [a, b] = [lite.boundingBox(), solid.boundingBox()]
    expect(a.min).toEqual(b.min)
    expect(a.max).toEqual(b.max)
  })

  it("shell thicknesses: 1 mm bottom, 0.95 sides, ribs 0.5 + 2 × 0.95 between feet", () => {
    const m = bin({ floorStyle: "lite" })
    expect(holesAt(m, 0.99)).toHaveLength(0)
    for (const [z, foot] of [
      [1.01, 37.2],
      [2, 37.2],
      [3.5, 37.2 + 2 * 0.9],
      [4.7, 37.2 + 2 * 2.1],
    ] as const) {
      const hs = holesAt(m, z)
      expect(hs).toHaveLength(2)
      for (const h of hs) expect(h.w).toBeCloseTo(foot - 2 * D, 4)
    }
    // 41.5 − 1.9 wide on the 42 pitch
    const top = holesAt(m, 6)
    expect(top.map((h) => +h.cx.toFixed(6)).sort((a, b) => a - b)).toEqual([-21, 21])
    for (const h of top) expect(h.w).toBeCloseTo(41.5 - 2 * D, 6)
    expect(42 - top[0].w).toBeCloseTo(0.5 + 2 * D, 6)
    expect(holesAt(m, 7.5)).toHaveLength(1)
  })

  it("saves material: 2 × 1 × 3 lite vs solid floor", () => {
    const solid = bin({}).volume()
    const lite = bin({ floorStyle: "lite" }).volume()
    expect(lite / solid).toBeLessThan(0.4) // 9553 vs 26591 mm³ (−64 %)
    expect(lite).toBeGreaterThan(9000)
  })

  it("bosses around the holes: magnet Ø6.5 in a Ø8.4 boss up to 2.4 + 1.9", () => {
    const m = bin({ floorStyle: "lite", holes: "magnet" })
    const { Manifold } = wasm
    const site: [number, number] = [-21 + 13, 13]
    const ring = (z0: number, z1: number, r0: number, r1: number) => {
      const outer = Manifold.cylinder(z1 - z0, r1, r1, 96)
      const inner = Manifold.cylinder(z1 - z0, r0, r0, 96)
      const ring = outer.subtract(inner)
      outer.delete()
      inner.delete()
      const placed = ring.translate([site[0], site[1], z0])
      ring.delete()
      return placed
    }
    // Ring between the pocket (r 3.25) and the boss face (r 4.2) is solid up to 4.3.
    const full = ring(1.2, 4.25, 3.3, 4.15)
    const fullVolume = full.volume()
    expect(inside(m, full)).toBeCloseTo(fullVolume, 1)
    expect(inside(m, ring(4.35, 4.7, 0, 4.15))).toBeLessThan(1e-6)
    const pocket = holesAt(m, 1.5).filter((h) => Math.abs(h.cx - site[0]) < 1e-6 && Math.abs(h.cy - site[1]) < 1e-6)
    expect(pocket).toHaveLength(1)
    expect(pocket[0].w).toBeCloseTo(6.5, 6)
  })

  it("release slot and supportless bridging still cut, inside their bosses", () => {
    const p = params({ floorStyle: "lite", holes: "magnet+screw", magnetRelease: "outer", supportlessHoles: true })
    expect(binParamErrors(p)).toEqual([])
    const lite = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    const solid = own(buildBin(wasm, { ...p, floorStyle: "solid" }, EXPORT_RESOLUTION))
    for (const z of [0.3, 1.5, 2.5, 2.7]) {
      const a = holesAt(lite, z).filter((h) => h.w < 12)
      const b = holesAt(solid, z).filter((h) => h.w < 12)
      expect(a.map((h) => +h.area.toFixed(4)).sort()).toEqual(b.map((h) => +h.area.toFixed(4)).sort())
    }
    expect(lite.genus()).toBe(0)
  })

  it("no sealed voids; closed export mesh", () => {
    for (const patch of [
      { floorStyle: "lite" as const },
      { floorStyle: "lite" as const, holes: "magnet+screw" as const, magnetRelease: "outer" as const, supportlessHoles: true },
      { floorStyle: "lite" as const, cellsX: 1.5, footDivision: 2, holes: "magnet" as const },
    ]) {
      const m = bin(patch)
      const parts = m.decompose()
      expect(parts).toHaveLength(1)
      for (const q of parts) q.delete()
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(warning).toBeUndefined()
    }
  })

  it("dividers stand on the bottom inside the feet; sub-grid feet are hollow too", () => {
    const layout = { kind: "split" as const, axis: "x" as const, weights: [1, 2], children: [{ kind: "leaf" as const }, { kind: "leaf" as const }] }
    const m = bin({ cellsX: 1, floorStyle: "lite", layout })
    expect(holesAt(m, 1.5)).toHaveLength(2)
    expect(holesAt(m, 6)).toHaveLength(2)
    const half = bin({ cellsX: 1.5, footDivision: 2, floorStyle: "lite" })
    expect(holesAt(half, 2)).toHaveLength(6)
  })

  it("validation", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors(params({ floorStyle: "lite", ...patch }))
    expect(errs({})).toEqual([])
    expect(errs({ vaseMode: true }).join(" ")).toMatch(/piso leve/)
    expect(errs({ solid: true }).join(" ")).toMatch(/sólido/)
    expect(errs({ scoopStyle: "rounded" })).toEqual([])
    expect(errs({ liteBottom: 4.75 })).not.toHaveLength(0)
    expect(errs({ liteWall: 0 })).not.toHaveLength(0)
    expect(errs({ liteWall: 18.7 })).not.toHaveLength(0)
    expect(errs({ floorStyle: "hollow" as never })).not.toHaveLength(0)
    expect(errs({ holes: "screw" })).toEqual([])
    expect(errs({ holes: "screw", screwDepth: 12, heightUnits: 2, floorTop: 6 }).join(" ")).toMatch(/reforço/)
  })
})

describe("lite floor and the release slot", () => {
  it("auto points outward with the lite floor, inward otherwise", () => {
    const at = (floorStyle: "solid" | "lite") => {
      const m = buildBin(wasm, params({ cellsX: 1, holes: "magnet", magnetRelease: "auto", floorStyle }), EXPORT_RESOLUTION)
      owned.push(m)
      const h = holesAt(m, 0.3).find((l) => Math.abs(l.cx - 13) < 4 && Math.abs(l.cy - 13) < 4)!
      return Math.sign(h.cx - 13)
    }
    expect(at("solid")).toBe(-1)
    expect(at("lite")).toBe(1)
  })
})

describe("lite shell thickness", () => {
  it("is horizontal: 0.95 across the vertical faces, 0.95/√2 normal to the 45° chamfers", () => {
    const m = own(buildBin(wasm, params({ cellsX: 1, floorStyle: "lite" }), EXPORT_RESOLUTION))
    // Upper chamfer (z 2.6 → 4.75): both faces at 45°, 0.95 apart horizontally.
    const width = (z: number, sign: 1 | -1) => {
      const ls = loops(m, z).filter((l) => Math.sign(l.area) === sign)
      return Math.max(...ls.map((l) => l.w))
    }
    const [z1, z2] = [3.2, 4.2]
    const outerSlope = (width(z2, 1) - width(z1, 1)) / 2 / (z2 - z1)
    const innerSlope = (width(z2, -1) - width(z1, -1)) / 2 / (z2 - z1)
    expect(outerSlope).toBeCloseTo(1, 6)
    expect(innerSlope).toBeCloseTo(1, 6)
    const horizontal = (width(z1, 1) - width(z1, -1)) / 2
    expect(horizontal).toBeCloseTo(D, 6)
    const normal = horizontal * Math.cos(Math.atan(outerSlope))
    expect(normal).toBeCloseTo(D / Math.SQRT2, 6)
    expect(normal).toBeCloseTo(0.672, 3)
    expect((width(2, 1) - width(2, -1)) / 2).toBeCloseTo(D, 6)
  })
})
