import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors, buildBin, type BinParams } from "./bin"
import { DEFAULT_MAGNET_RELEASE_LENGTH, DEFAULT_MAGNET_RELEASE_WIDTH } from "./conventions"
import { buildBinParts } from "./vase"

// 1×1, magnet holes Ø6.5 at (±13, ±13) (spec), depth 2.4. Release slot: width 2, tip at 3.25 + 1.5 + 1
// = 5.75 from the hole centre; far top edge rounded with radius min(2.4, 2.5) = 2.4.
const R = 3.25
const REACH = R + 1.5 + 1
const RHO = 2.4
const S2 = Math.SQRT2

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const make = (patch: Partial<BinParams>) => {
  const m = buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, holes: "magnet", ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}

interface Loop {
  area: number
  x0: number
  x1: number
  y0: number
  y1: number
}
function loopsAt(m: Manifold, z: number): Loop[] {
  const cs = m.slice(z)
  const out = cs.toPolygons().map((poly) => {
    let a = 0
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      a += (x * ny - nx * y) / 2
    })
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    return { area: a, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
  })
  cs.delete()
  return out
}
const holeNE = (m: Manifold, z: number) => loopsAt(m, z).find((l) => l.area < 0 && l.x0 > 0 && l.y0 > 0)!

describe("magnet release slot", () => {
  it("defaults; off by default", () => {
    expect([DEFAULT_MAGNET_RELEASE_WIDTH, DEFAULT_MAGNET_RELEASE_LENGTH]).toEqual([2, 1.5])
    expect(DEFAULT_BIN.magnetRelease).toBe("off")
    const plain = holeNE(make({}), 0.1)
    expect(plain.x1 - plain.x0).toBeCloseTo(6.5, 6)
  })

  it("outer: along the diagonal toward the cell corner, round end at 5.75", () => {
    const m = make({ magnetRelease: "outer" })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const l = holeNE(m, 0.01)
    // End round of radius 1 centred 4.75 along the diagonal.
    const tipAxis = 13 + (REACH - 1) / S2 + 1
    expect(l.x1).toBeCloseTo(tipAxis, 2)
    expect(l.y1).toBeCloseTo(tipAxis, 2)
    expect(l.x0).toBeCloseTo(13 - R, 3) // the magnet circle on the other side
    expect(tipAxis).toBeLessThan(17.8) // inside the 35.6 foot bottom
  })

  it("inner (and auto) point toward the cell centre", () => {
    for (const mode of ["inner", "auto"] as const) {
      const l = holeNE(make({ magnetRelease: mode }), 0.01)
      expect(l.x0).toBeCloseTo(13 - ((REACH - 1) / S2 + 1), 2)
      expect(l.x1).toBeCloseTo(13 + R, 3)
    }
  })

  it("ramps up to the bottom face at the tip; no slot above the magnet depth", () => {
    const m = make({ magnetRelease: "outer" })
    // At z the slot reaches u = REACH − ρ + √(ρ² − z²) along the diagonal;
    // the outer corner of its square end is (u + w/2)/√2 past the centre.
    const z = 2.3
    const u = REACH - RHO + Math.sqrt(RHO * RHO - z * z)
    expect(holeNE(m, z).x1).toBeCloseTo(13 + (u + 1) / S2, 2)
    expect(loopsAt(m, 2.4 + 0.01).filter((l) => l.area < 0)).toHaveLength(0)
  })

  it("leaves the foot outline, the screw hole and the cavity alone", () => {
    const plain = make({ holes: "magnet+screw" })
    const slotted = make({ holes: "magnet+screw", magnetRelease: "outer" })
    for (const z of [0.01, 1, 2]) {
      const a = loopsAt(plain, z).filter((l) => l.area > 0).reduce((s, l) => s + l.area, 0)
      const b = loopsAt(slotted, z).filter((l) => l.area > 0).reduce((s, l) => s + l.area, 0)
      expect(b).toBeCloseTo(a, 6)
    }
    const screw = holeNE(slotted, 3)
    expect(screw.x1 - screw.x0).toBeCloseTo(3, 6)
    expect(slotted.genus()).toBe(0)
  })

  it("follows corner-only holes and vase feet", () => {
    const m = make({ cellsX: 2, holeLayout: "corners", magnetRelease: "outer" })
    expect(holeNE(m, 0.01).x1).toBeCloseTo(21 + 13 + (REACH - 1) / S2 + 1, 2)
    const parts = buildBinParts(wasm, { ...DEFAULT_BIN, cellsX: 1, vaseMode: true, holes: "magnet", magnetRelease: "outer" }, EXPORT_RESOLUTION)
    for (const p of parts) owned.push(p.solid)
    expect(holeNE(parts[1].solid, 0.01).x1).toBeCloseTo(13 + (REACH - 1) / S2 + 1, 2)
  })

  it("validation: only with magnets, and never out through the foot face", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, holes: "magnet", ...patch })
    expect(errs({ magnetRelease: "outer" })).toEqual([])
    expect(errs({ magnetRelease: "outer", magnetReleaseWidth: 3 })).not.toHaveLength(0) // 17.9 > 17.8
    expect(errs({ magnetRelease: "inner", magnetReleaseWidth: 3 })).toEqual([]) // inward never exits
    expect(errs({ magnetRelease: "outer", magnetReleaseLength: 0 })).not.toHaveLength(0)
    expect(errs({ magnetRelease: "sideways" as never })).not.toHaveLength(0)
    expect(binParamErrors({ ...DEFAULT_BIN, holes: "screw", magnetRelease: "outer" })).toEqual([])
  })
})
