import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { cleanPath, exportMesh, meshDefects, toMeshData } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { buildTray } from "./tray"
import { DEFAULT_TRAY } from "./params"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

function sliceMetrics(m: Manifold, z: number) {
  return scoped((s) => {
    const cs = s.own(m.slice(z))
    const b = cs.bounds()
    return { area: cs.area(), min: b.min, max: b.max, numContours: cs.numContour() }
  })
}

function halfWidthAtYZ(m: Manifold, y: number, z: number): number {
  return scoped((s) => {
    const cs = s.own(m.slice(z))
    const strip = s.own(wasm.CrossSection.square([500, 0.02], true))
    const placed = s.own(strip.translate([0, y]))
    const cut = s.own(cs.intersect(placed))
    const b = cut.bounds()
    return (b.max[0] - b.min[0]) / 2
  })
}

function holeRadiusAt(m: Manifold, cy: number, z: number): number {
  return scoped((s) => {
    const cs = s.own(m.slice(z))
    const box = s.own(wasm.CrossSection.square([110, 0.02], true))
    const placed = s.own(box.translate([0, cy]))
    const hole = s.own(placed.subtract(cs))
    const b = hole.bounds()
    return (b.max[0] - b.min[0]) / 2
  })
}

describe("sofa tray geometry", () => {
  it("builds the default 2-cup 120×200×8 tray with exact slices, R4 corners, grooves, cups and chamfer", () => {
    scoped((s) => {
      const tray = s.own(buildTray(wasm, DEFAULT_TRAY, "export"))
      expect(tray.status()).toBe("NoError")
      expect(tray.genus()).toBe(0)
      const shells = tray.decompose()
      try {
        expect(shells.length).toBe(1)
      } finally {
        for (const sh of shells) sh.delete()
      }

      // Sketch: Sofa cup holder.scad:6-8.
      const bb = tray.boundingBox()
      expect(bb.min[0]).toBeCloseTo(-60, 4) // sketch
      expect(bb.max[0]).toBeCloseTo(60, 4) // sketch
      expect(bb.min[1]).toBeCloseTo(-100, 4) // sketch
      expect(bb.max[1]).toBeCloseTo(100, 4) // sketch
      expect(bb.min[2]).toBeCloseTo(0, 4) // design
      expect(bb.max[2]).toBeCloseTo(8, 4) // sketch

      // R4 corners (sketch): 120·200 − (4 − π)·4² = 23986.26548 mm².
      const low = sliceMetrics(tray, 1.0)
      expect(low.numContours).toBe(1)
      expect(low.min[0]).toBeCloseTo(-60, 4) // sketch
      expect(low.max[0]).toBeCloseTo(60, 4) // sketch
      expect(low.min[1]).toBeCloseTo(-100, 4) // sketch
      expect(low.max[1]).toBeCloseTo(100, 4) // sketch
      expect(low.area).toBeCloseTo(23986.265, 0) // sketch: R4 rounded rect

      // Sketch: mouth z = 2..6, depth 1.5 at z = 4, closed 2 mm end lands.
      expect(halfWidthAtYZ(tray, 0, 1.9)).toBeCloseTo(60, 3) // below groove mouth z = 2
      expect(halfWidthAtYZ(tray, 0, 3.0)).toBeCloseTo(59.25, 3) // halfway into 1.5 mm groove
      expect(halfWidthAtYZ(tray, 0, 4.0)).toBeCloseTo(58.5, 3) // apex at z = 4 (60 - 1.5)
      expect(halfWidthAtYZ(tray, 0, 5.0)).toBeCloseTo(59.25, 3) // upper V slope
      expect(halfWidthAtYZ(tray, 0, 6.1)).toBeCloseTo(60, 3) // above groove mouth z = 6
      // Groove spans |y| ≤ 98 (200/2 − 2).
      expect(halfWidthAtYZ(tray, 95, 4.0)).toBeCloseTo(58.5, 3) // inside groove (straight wall, y < 96)
      // In the end land, inside the R4 corner: x = 56 + √(16 − 2.5²) = 59.1225.
      expect(halfWidthAtYZ(tray, 98.5, 4.0)).toBeCloseTo(59.1225, 2) // sketch: closed end land

      // Design: exactly 2 mm deep, floor at z = 6.
      const belowFloor = sliceMetrics(tray, 5.95)
      expect(belowFloor.numContours).toBe(1) // solid floor, no cup holes yet
      const aboveFloor = sliceMetrics(tray, 6.05)
      expect(aboveFloor.numContours).toBe(3) // outer contour + 2 cup recesses

      // Sketch: Ø85 at Y = ±47.5.
      expect(holeRadiusAt(tray, -47.5, 6.5)).toBeCloseTo(42.5, 2) // sketch: Ø85
      expect(holeRadiusAt(tray, 47.5, 6.5)).toBeCloseTo(42.5, 2) // sketch: Ø85

      // Sketch: R1 round-over → Ø87 at the top (at z = 7.99 the arc has already dropped ~0.14 mm).
      expect(holeRadiusAt(tray, -47.5, 7.9999)).toBeCloseTo(43.5, 2) // sketch: Ø87 mouth
      expect(holeRadiusAt(tray, 47.5, 7.9999)).toBeCloseTo(43.5, 2) // sketch: Ø87 mouth

      // Design: 0.5 mm 45° top chamfer, z = 7.5..8.0.
      expect(halfWidthAtYZ(tray, 0, 7.5)).toBeCloseTo(60, 3) // chamfer starts at z = 7.5
      expect(halfWidthAtYZ(tray, 0, 7.75)).toBeCloseTo(59.75, 3) // halfway up 0.5 mm chamfer
      expect(halfWidthAtYZ(tray, 0, 7.99)).toBeCloseTo(59.51, 3) // top face inset 0.5 mm (width 119)

      const raw = toMeshData(tray)
      expect(cleanPath(raw, tray.volume())).toBe("fast")
      const exported = exportMesh(tray, wasm, "operations", true)
      expect(exported.warning).toBeUndefined()
      expect(meshDefects(exported.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
    })
  })

  it("supports 0 cups and 4 cups (120×390) with strict certification", () => {
    scoped((s) => {
      const plain = s.own(buildTray(wasm, { ...DEFAULT_TRAY, cupCount: 0 }, "preview"))
      expect(plain.status()).toBe("NoError")
      expect(plain.genus()).toBe(0)
      expect(sliceMetrics(plain, 7.0).numContours).toBe(1) // no cups
      expect(meshDefects(exportMesh(plain, wasm, "operations", true).mesh)).toEqual({ zeroArea: 0, badEdges: 0 })

      const fourCup = s.own(buildTray(wasm, { ...DEFAULT_TRAY, length: 390, cupCount: 4 }, "preview"))
      expect(fourCup.status()).toBe("NoError")
      expect(fourCup.genus()).toBe(0)
      expect(sliceMetrics(fourCup, 6.5).numContours).toBe(5) // outer + 4 cups
      expect(meshDefects(exportMesh(fourCup, wasm, "operations", true).mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
    })
  })

  it("deep: tray sweep across cup counts and resolutions", { tags: ["deep"] }, () => {
    const cases = [
      { ...DEFAULT_TRAY, width: 40, length: 20, cupCount: 0, cupDiameter: 30, cupDepth: 2 },
      { ...DEFAULT_TRAY, width: 90, length: 100, cupCount: 1, cupDiameter: 85, cupDepth: 2 },
      { ...DEFAULT_TRAY, width: 120, length: 200, cupCount: 2, cupDiameter: 85, cupDepth: 4 },
      { ...DEFAULT_TRAY, width: 120, length: 300, cupCount: 3, cupDiameter: 85, cupDepth: 1.2 },
      { ...DEFAULT_TRAY, width: 120, length: 390, cupCount: 4, cupDiameter: 85, cupDepth: 2 },
    ]
    for (const q of ["preview", "export"] as const) {
      for (const p of cases) {
        scoped((s) => {
          const m = s.own(buildTray(wasm, p, q))
          expect(m.status()).toBe("NoError")
          expect(m.genus()).toBe(0)
          const res = exportMesh(m, wasm, "operations", true)
          expect(res.warning).toBeUndefined()
          expect(meshDefects(res.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
        })
      }
    }
  })
})
