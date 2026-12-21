import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors, buildBin, type BinParams } from "./bin"
import { DEFAULT_HOLE_BRIDGE_LAYER_HEIGHT } from "./conventions"

// Spec: Ø6.5 magnet over a coaxial Ø3 screw at (±13, ±13); magnet 2.4 deep, screw 6,
// bridge layer 0.2.
const MAG = 2.4
const L = 0.2

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const make = (patch: Partial<BinParams>) => {
  const m = buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, holes: "magnet+screw", ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}
function holeNE(m: Manifold, z: number): { w: number; d: number; cx: number; cy: number } | null {
  const cs = m.slice(z)
  const loops = cs.toPolygons().map((poly) => {
    let a = 0
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      a += x * ny - nx * y
    })
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    return { a, x0, y0, w: x1 - x0, d: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
  })
  cs.delete()
  const l = loops.find((l) => l.a < 0 && l.x0 > 0 && l.y0 > 0)
  return l ? { w: l.w, d: l.d, cx: l.cx, cy: l.cy } : null
}

describe("supportless magnet+screw hole top", () => {
  it("convention: 0.2 layer; off by default", () => {
    expect(DEFAULT_HOLE_BRIDGE_LAYER_HEIGHT).toBe(0.2)
    expect(DEFAULT_BIN.supportlessHoles).toBe(false)
  })

  it("layer by layer: Ø6.5 pocket, then a 3 mm strip, then only the Ø3 screw hole", () => {
    const m = make({ supportlessHoles: true })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const pocket = holeNE(m, MAG - 0.01)!
    expect([pocket.w, pocket.d]).toEqual([expect.closeTo(6.5, 6), expect.closeTo(6.5, 6)])
    const strip = holeNE(m, MAG + L / 2)!
    expect(strip.w).toBeCloseTo(6.5, 6)
    expect(strip.d).toBeCloseTo(3, 6)
    expect([strip.cx, strip.cy]).toEqual([expect.closeTo(13, 6), expect.closeTo(13, 6)])
    const screw = holeNE(m, MAG + 1.5 * L)!
    expect([screw.w, screw.d]).toEqual([expect.closeTo(3, 6), expect.closeTo(3, 6)])
    expect(holeNE(m, 5.9)!.w).toBeCloseTo(3, 6)
    expect(holeNE(m, 6.01)).toBeNull()
  })

  it("off: the pocket ceiling is flat (straight to the screw hole above 2.4)", () => {
    const m = make({})
    expect(holeNE(m, MAG + L / 2)!.w).toBeCloseTo(3, 6)
  })

  it("only for magnet+screw; validation", () => {
    const magnetOnly = make({ holes: "magnet", supportlessHoles: true })
    expect(holeNE(magnetOnly, MAG + L / 2)).toBeNull()
    expect(binParamErrors({ ...DEFAULT_BIN, holes: "magnet+screw", supportlessHoles: true })).toEqual([])
    expect(binParamErrors({ ...DEFAULT_BIN, holes: "magnet+screw", supportlessHoles: true, screwDepth: 2.7 })).not.toHaveLength(0)
    expect(binParamErrors({ ...DEFAULT_BIN, holes: "magnet+screw", supportlessHoles: true, holeBridgeLayer: 0 })).not.toHaveLength(0)
    const corners = make({ cellsX: 2, supportlessHoles: true, holeLayout: "corners", magnetRelease: "inner" })
    expect(corners.status()).toBe("NoError")
    expect(holeNE(corners, MAG + L / 2)!.d).toBeCloseTo(3, 6)
  })
})
