import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { contoursAt, filled, hasVertex } from "../test/slices"
import { buildPeg } from "./peg"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

function slice(offset: number) {
  return scoped((s) => {
    const m = s.own(buildPeg(wasm, offset, "export"))
    const cs = contoursAt(m, 1.1)
    expect(cs).toHaveLength(1)
    return cs
  })
}

// Peg (s, u): s along the board edge (x), u across the seam (y). Original CAD.
describe("edge peg", () => {
  it("follows the outline through the measured tangent points", () => {
    const cs = slice(0)
    const [c] = cs
    expect(c.min[0]).toBeCloseTo(-2.5, 6)
    expect(c.max[0]).toBeCloseTo(2.5, 6)
    expect(c.min[1]).toBeCloseTo(-5, 6)
    // 9.922715 long: the round end at −5, the V end's R0.5 fillets top out at 4.922715 (between polygon vertices).
    expect(Math.abs(c.max[1] - 4.922715)).toBeLessThan(1e-4)
    for (const [s, u] of [
      [2.5, -2.5],
      [2.5, -1.346292],
      [2.466667, -1.166786],
      [2.25, 0],
      [2.466667, 1.166786],
      [2.5, 1.346292],
      [2.5, 2.5],
      [0.688256, 4.903394],
      [0.088665, 4.614057],
      [0, 4.4],
      [0, -5],
    ]) {
      expect(hasVertex(cs, s, u)).toBe(true)
      expect(hasVertex(cs, -s, u)).toBe(true)
    }
    // 4.5 waist, and the V relief's apex 0.5 deep.
    expect([filled(cs, 2.2, 0), filled(cs, 2.3, 0)]).toEqual([true, false])
    expect([filled(cs, 0, 4.35), filled(cs, 0, 4.45)]).toEqual([true, false])
  })

  it("is a closed 2.2 mm slab of genus 0", () => {
    scoped((s) => {
      const m = s.own(buildPeg(wasm, 0, "export"))
      const b = m.boundingBox()
      expect(b.min[2]).toBe(0)
      expect(b.max[2]).toBeCloseTo(2.2, 6)
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(warning).toBeUndefined()
      expect(isClosedManifold(mesh)).toBe(true)
    })
  })

  // The offset rounds a polygonal outline, so its arcs land within 1e-4 of the true ones.
  it("offset moves the outline in its plane by the literal amount", () => {
    const tight = slice(0.05)[0]
    expect(tight.max[0] - tight.min[0]).toBeCloseTo(5.1, 3)
    expect(tight.min[1]).toBeCloseTo(-5.05, 3)
    const loose = slice(-0.1)
    expect(loose[0].max[0] - loose[0].min[0]).toBeCloseTo(4.8, 3)
    expect(loose[0].min[1]).toBeCloseTo(-4.9, 3)
    // The waist scallops grow to R3.35: half-width 5.5 − 3.35 = 2.15.
    expect([filled(loose, 2.13, 0), filled(loose, 2.17, 0)]).toEqual([true, false])
  })
})
