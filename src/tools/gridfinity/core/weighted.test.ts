import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BASEPLATE_BUILD, baseplateParamErrors, buildBaseplate, seatedFootZOnBaseplate, type BaseplateBuild } from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"

// Receiver (spec): 36.3 straight, 0.7 @45° to 37.7, 1.8 vertical, 2.15 @45° to 42, from 0.35 above the floor.
// Weighted: floor 6.4, pocket 21.4 × 4, slots 8.5 wide, 4.25 straight centred at 10, 2 deep,
// Ø8.5 round (reach 10 + 2.125 + 4.25 = 16.375). Holes (spec): Ø6.5 magnet 2.4 deep, Ø3 screw through, (±13, ±13).
const EPS = 1e-3
const F = 6.4

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = (m: Manifold) => (owned.push(m), m)
const plate = (patch: Partial<BaseplateBuild> = {}) =>
  own(buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1, style: "weighted", ...patch }, EXPORT_RESOLUTION))

interface Loop {
  area: number
  width: number
  depth: number
  centre: Vec2
}
function loops(cs: CrossSection): Loop[] {
  const out = cs.toPolygons().map((poly) => {
    let area = 0
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      area += (x * ny - nx * y) / 2
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    })
    return { area, width: x1 - x0, depth: y1 - y0, centre: [(x0 + x1) / 2, (y0 + y1) / 2] as Vec2 }
  })
  cs.delete()
  return out
}
const holes = (ls: Loop[]) => ls.filter((l) => l.area < 0).sort((a, b) => a.centre[0] - b.centre[0] || a.centre[1] - b.centre[1])

describe("weighted baseplate (Weighted defaults)", () => {
  it("total height 6.4 + 5 = 11.4; frame stays the default", () => {
    expect(DEFAULT_BASEPLATE_BUILD.style).toBe("frame")
    const m = plate()
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0) // blind pockets below, blind receiver above
    const b = m.boundingBox()
    expect(b.max[0] - b.min[0]).toBeCloseTo(42, 6)
    expect(b.max[2]).toBeCloseTo(11.4, 6)
  })

  it("the receiver above the floor is the Frame's, shifted up by 6.4", () => {
    const w = plate()
    const f = own(buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION))
    for (const [z, width] of [
      [0.1, 36.3],
      [0.35 + EPS, 36.3 + 2 * EPS],
      [0.7, 37.0],
      [1.05 + EPS, 37.7],
      [2.85 - EPS, 37.7],
      [3.9, 39.8],
      [5 - EPS, 42 - 2 * EPS],
    ] as const) {
      const [ow] = holes(loops(w.slice(F + z)))
      const [of] = holes(loops(f.slice(z)))
      expect(ow.width).toBeCloseTo(width, 3)
      expect(ow.width).toBeCloseTo(of.width, 6)
      expect(-ow.area).toBeCloseTo(-of.area, 3)
    }
  })

  it("has a solid floor between the pocket and the receiver", () => {
    const m = plate()
    for (const z of [4.5, 6.3]) expect(holes(loops(m.slice(z)))).toHaveLength(0)
  })

  it("weight pocket 21.4 × 4 and four rounded slots 2 deep, from the bottom", () => {
    const m = plate()
    const [pocket] = holes(loops(m.slice(3)))
    expect(pocket.width).toBeCloseTo(21.4, 6)
    expect(pocket.depth).toBeCloseTo(21.4, 6)
    expect(holes(loops(m.slice(4 + EPS)))).toHaveLength(0)
    const [cross] = holes(loops(m.slice(1)))
    expect(cross.width).toBeCloseTo(2 * 16.375, 3)
    expect(cross.depth).toBeCloseTo(2 * 16.375, 3)
    expect(holes(loops(m.slice(2 + EPS)))[0].width).toBeCloseTo(21.4, 6)
  })

  it("magnet holes Ø6.5 × 2.4 under the floor top; screw holes Ø3 through", () => {
    const m = plate({ magnetHoles: true, screwHoles: true })
    expect(m.status()).toBe("NoError")
    const expected = [
      [-13, -13],
      [-13, 13],
      [13, -13],
      [13, 13],
    ]
    const mag = holes(loops(m.slice(F - EPS)))
    expect(mag).toHaveLength(4)
    mag.forEach((h, i) => {
      expect(h.width).toBeCloseTo(6.5, 6)
      expect(h.centre[0]).toBeCloseTo(expected[i][0], 6)
      expect(h.centre[1]).toBeCloseTo(expected[i][1], 6)
    })
    // Magnet bottom at 6.4 − 2.4 = 4.0, where the pocket ends too.
    expect(holes(loops(m.slice(4 + EPS))).filter((h) => Math.abs(h.width - 6.5) < 1e-6)).toHaveLength(4)
    const below = holes(loops(m.slice(4 - EPS)))
    expect(below.filter((h) => Math.abs(h.width - 6.5) < 1e-6)).toHaveLength(0)
    const screws = below.filter((h) => Math.abs(h.width - 3) < 1e-6)
    expect(screws).toHaveLength(4)
    screws.forEach((h, i) => {
      expect(h.centre[0]).toBeCloseTo(expected[i][0], 6)
      expect(h.centre[1]).toBeCloseTo(expected[i][1], 6)
    })
    const bottom = holes(loops(m.slice(0.5)))
    expect(bottom.filter((h) => Math.abs(h.width - 3) < 1e-6)).toHaveLength(4)
    expect(m.genus()).toBe(4)
  })

  it("drawer fit and alignment work with the weighted style", () => {
    for (const align of ["start", "end"] as const) {
      const m = own(
        buildBaseplate(
          wasm,
          { ...DEFAULT_BASEPLATE_BUILD, style: "weighted", magnetHoles: true, fitWidth: 150, fitDepth: 100, alignX: align, alignY: align },
          EXPORT_RESOLUTION
        )
      )
      expect(m.status()).toBe("NoError")
      const b = m.boundingBox()
      expect(b.max[0] - b.min[0]).toBeCloseTo(150, 6)
      expect(b.max[2]).toBeCloseTo(11.4, 6)
      const pockets = holes(loops(m.slice(3))).filter((h) => Math.abs(h.width - 21.4) < 1e-6)
      expect(pockets).toHaveLength(6)
      const xs = pockets.map((h) => h.centre[0])
      if (align === "start") expect(Math.min(...xs)).toBeCloseTo(-75 + 21, 6)
      else expect(Math.max(...xs)).toBeCloseTo(75 - 21, 6)
    }
  })

  it("seats a bin on the floor: 6.4 (1×1) and 6.65 (multi-cell, on the ridges)", () => {
    const p = { ...DEFAULT_BASEPLATE_BUILD, style: "weighted" as const }
    expect(seatedFootZOnBaseplate(p)).toBeCloseTo(F, 6)
    expect(seatedFootZOnBaseplate(p, { cellsX: 2, cellsY: 1 })).toBeCloseTo(11.4 - 4.75, 6)
    for (const [cells, plateCells] of [
      [1, 1],
      [2, 2],
    ] as const) {
      const bin = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: cells, cellsY: 1 }, EXPORT_RESOLUTION))
      const base = plate({ cellsX: plateCells, cellsY: 1, magnetHoles: true })
      const seat = seatedFootZOnBaseplate(p, { cellsX: cells, cellsY: 1 })
      const at = (z: number) => {
        const placed = bin.translate([0, 0, z])
        const both = base.intersect(placed)
        const v = both.volume()
        placed.delete()
        both.delete()
        return v
      }
      expect(at(seat)).toBeLessThan(1e-3)
      expect(at(seat - 0.05)).toBeGreaterThan(0.1)
    }
  })

  // The pocket corner (10.7, 10.7) is √(2 · 2.3²) = 3.2527 from the magnet centre (13, 13), at the hole bottom's height.
  it("exports a valid closed mesh (pocket corner 0.0027 mm from the magnet hole)", () => {
    expect(Math.hypot(13 - 10.7, 13 - 10.7) - 3.25).toBeCloseTo(0.0027, 4)
    const m = plate({ magnetHoles: true, screwHoles: true, cellsX: 2 })
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()
  })

  it("validates the floor against pockets and holes", () => {
    const errs = (patch: Partial<BaseplateBuild>) => baseplateParamErrors({ ...DEFAULT_BASEPLATE_BUILD, style: "weighted", ...patch })
    expect(errs({})).toEqual([])
    expect(errs({ magnetHoles: true })).toEqual([])
    expect(errs({ magnetHoles: true, magnetDepth: 6.4 })).not.toHaveLength(0)
    expect(errs({ weightPocketDepth: 7 })).not.toHaveLength(0)
    expect(errs({ weightedFloor: 0 })).not.toHaveLength(0)
    expect(errs({ style: "solid" as never })).not.toHaveLength(0)
    expect(JSON.parse(JSON.stringify(DEFAULT_BASEPLATE_BUILD))).toEqual(DEFAULT_BASEPLATE_BUILD)
  })
})
