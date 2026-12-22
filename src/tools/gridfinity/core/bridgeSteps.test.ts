import type { ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { bridgeSteps, planBridges } from "./bridgeSteps"
import { unsupported } from "./bridgeSteps.fixtures"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const square: Vec2[] = [[-9.8, -9.8], [9.8, -9.8], [9.8, 9.8], [-9.8, 9.8]]
const circle = (x: number, y: number, r: number) =>
  Array.from({ length: 48 }, (_, i): Vec2 => [x + r * Math.cos((i * Math.PI) / 24), y + r * Math.sin((i * Math.PI) / 24)])

/** mulberry32 */
function rng(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe("bridged steps around holes in a flat ceiling", () => {
  it("one Ø4 hole: two corners, the other corners up to the hole, then the last two sides", () => {
    const plan = planBridges(wasm, square, [circle(0, 0, 2)])
    expect(plan.map((l) => l.angle)).toEqual([45, 135, 45])
    // Half the 27.72 diagonal, then the hole's width less 0.05 on each side.
    expect(plan.map((l) => +l.span.toFixed(2))).toEqual([13.86, 13.86, 3.9])
    const areas = plan.map((l) =>
      scoped((s) => s.own(new wasm.CrossSection(l.open)).area())
    )
    expect(areas[0]).toBeCloseTo(288.12, 0)
    expect(areas[1]).toBeCloseTo(54.05, 0)
    expect(areas[2]).toBeCloseTo(15.21, 1)
  })

  it.each<[string, Vec2[][]]>([
    ["one", [circle(0, 0, 2)]],
    ["two on a diagonal", [circle(-4, -4, 2), circle(4, 4, 2)]],
    ["two anywhere", [circle(-4, 3, 1.5), circle(5, -2, 2)]],
    ["four", [circle(-5, -5, 1.5), circle(5, -5, 1.5), circle(5, 5, 1.5), circle(-5, 5, 1.5)]],
    ["one across the edge", [circle(9.5, 0, 2.5)]],
  ])("%s: every bridge line rests on the layer below at both ends", (_, holes) =>
    scoped((s) => {
      const block = s.own(s.own(wasm.Manifold.cube([30, 30, 8], true)).translate([0, 0, 4]))
      const recess = s.own(s.own(wasm.Manifold.cube([19.6, 19.6, 4], true)).translate([0, 0, 0]))
      const bores = holes.map((h) => s.own(s.own(s.own(new wasm.CrossSection([h])).extrude(12)).translate([0, 0, -2])))
      const steps = bridgeSteps(wasm, square, holes, 2, 0.2, s)
      const m = s.own(block.subtract(s.own(wasm.Manifold.union([recess, ...steps, ...bores]))))
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(holes.length)
      expect(isClosedManifold(exportMesh(m, wasm, "operations").mesh)).toBe(true)
      const { longest, loose, layers } = unsupported(m, 2, 0.2)
      expect(loose).toEqual([])
      expect(longest).toBeLessThan(16)
      expect(layers).toBeLessThanOrEqual(4)
    })
  )

  it("flags a plain ceiling with the same hole", () =>
    scoped((s) => {
      const block = s.own(s.own(wasm.Manifold.cube([30, 30, 8], true)).translate([0, 0, 4]))
      const recess = s.own(wasm.Manifold.cube([19.6, 19.6, 4], true))
      const bore = s.own(s.own(wasm.Manifold.cylinder(12, 2, 2, 48)).translate([0, 0, -2]))
      const m = s.own(block.subtract(s.own(recess.add(bore))))
      expect(unsupported(m, 2, 0.2).loose).not.toEqual([])
    }))

  it("random pairs and triples of holes: a plan always exists and the mesh stays closed", () => {
    const r = rng(7)
    for (let n = 0; n < 60; n++) {
      const placed: [number, number, number][] = []
      while (placed.length < 2 + (n % 2)) {
        const [x, y, radius] = [-8 + 16 * r(), -8 + 16 * r(), 1 + 1.5 * r()]
        if (placed.every(([a, b, c]) => Math.hypot(a - x, b - y) > c + radius + 2)) placed.push([x, y, radius])
      }
      const at = `#${n} ${JSON.stringify(placed)}`
      scoped((s) => {
        const holes = placed.map(([x, y, radius]) => circle(x, y, radius))
        const steps = bridgeSteps(wasm, square, holes, 2, 0.2, s)
        expect(steps.length, at).toBeGreaterThan(0)
        const block = s.own(wasm.Manifold.cube([30, 30, 8], true))
        const recess = s.own(wasm.Manifold.cube([19.6, 19.6, 12], true))
        const bores = holes.map((h) => s.own(s.own(s.own(new wasm.CrossSection([h])).extrude(12)).translate([0, 0, -6])))
        const m = s.own(block.subtract(s.own(wasm.Manifold.union([s.own(recess.translate([0, 0, -4])), ...steps, ...bores]))))
        expect(() => exportMesh(m, wasm, "operations"), at).not.toThrow()
        expect(m.genus(), at).toBe(placed.length)
      })
    }
  })
})
