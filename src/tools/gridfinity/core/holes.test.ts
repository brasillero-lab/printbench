import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binHoleSites, binParamErrors, buildBin, type BinParams } from "./bin"
import { buildBinParts } from "./vase"

// Spec: hole centres at (±13, ±13) from each cell centre, Ø6.5; 42 mm pitch (spec).
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})

function holeCentresAt(m: Manifold, z: number): [number, number][] {
  const cs: CrossSection = m.slice(z)
  const out = cs
    .toPolygons()
    .map((poly) => {
      let a = 0
      poly.forEach(([x, y], i) => {
        const [nx, ny] = poly[(i + 1) % poly.length]
        a += x * ny - nx * y
      })
      const xs = poly.map((v) => v[0])
      const ys = poly.map((v) => v[1])
      return { a, c: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] as [number, number] }
    })
    .filter((l) => l.a < 0)
    .map((l) => [+l.c[0].toFixed(6), +l.c[1].toFixed(6)] as [number, number])
    .sort((p, q) => p[0] - q[0] || p[1] - q[1])
  cs.delete()
  return out
}
const make = (patch: Partial<BinParams>) => {
  const m = buildBin(wasm, { ...DEFAULT_BIN, holes: "magnet", ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}

describe("corner-only holes", () => {
  it("2×1: exactly 4 holes, at the outer corners (±34, ±13)", () => {
    const m = make({ holeLayout: "corners" })
    expect(m.status()).toBe("NoError")
    expect(holeCentresAt(m, 0.5)).toEqual([
      [-34, -13],
      [-34, 13],
      [34, -13],
      [34, 13],
    ])
    expect(holeCentresAt(make({}), 0.5)).toHaveLength(8)
  })

  it("3×2: the outward hole of each corner cell; 1×1 keeps all four", () => {
    expect(holeCentresAt(make({ holeLayout: "corners", cellsX: 3, cellsY: 2 }), 0.5)).toEqual([
      [-55, -34],
      [-55, 34],
      [55, -34],
      [55, 34],
    ])
    expect(binHoleSites({ ...DEFAULT_BIN, holes: "magnet", holeLayout: "corners", cellsX: 1 })).toHaveLength(4)
    expect(binHoleSites({ ...DEFAULT_BIN, holes: "none", holeLayout: "corners" })).toEqual([])
  })

  it("applies to vase-mode feet", () => {
    const parts = buildBinParts(wasm, { ...DEFAULT_BIN, vaseMode: true, holes: "magnet", holeLayout: "corners" }, EXPORT_RESOLUTION)
    for (const p of parts) owned.push(p.solid)
    const [, left, right] = parts
    expect(holeCentresAt(left.solid, 0.5)).toEqual([
      [-34, -13],
      [-34, 13],
    ])
    expect(holeCentresAt(right.solid, 0.5)).toEqual([
      [34, -13],
      [34, 13],
    ])
  })

  it("validation", () => {
    expect(binParamErrors({ ...DEFAULT_BIN, holeLayout: "corners" })).toEqual([])
    expect(binParamErrors({ ...DEFAULT_BIN, holeLayout: "diagonal" as never })).not.toHaveLength(0)
  })
})
