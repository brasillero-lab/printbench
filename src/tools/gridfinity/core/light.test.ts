// Literals: receiver opening 36.3 (spec: 42 − 2 · (0.7 + 2.15)), holes at (±13, ±13), Ø6.5 magnet (spec);
// Skeleton: pad wall 2, corner radius 2, 1 mm least thickness; weighted floor 6.4, pocket 21.4 × 4,
// slots 8.5 / 4.25 / 2 at 10. Minimum wall 0.9 (two perimeters).
import type { CrossSection, Manifold, ManifoldToplevel, Vec3 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BASEPLATE_BUILD,
  baseplateMountHoles,
  baseplateParamErrors as baseplateParamErrorsMessages,
  buildBaseplate,
  cellCentre,
  lightSaving,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"

const baseplateParamErrors = (...args: Parameters<typeof baseplateParamErrorsMessages>) => baseplateParamErrorsMessages(...args).map((m) => messageText(m))

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: (Manifold | CrossSection)[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends Manifold | CrossSection>(m: T): T => (owned.push(m), m)
const plate = (patch: Partial<BaseplateBuild>): BaseplateBuild => ({ ...DEFAULT_BASEPLATE_BUILD, ...patch })
const whole = (p: BaseplateBuild, res: Resolution = EXPORT_RESOLUTION) => own(buildBaseplate(wasm, p, res))
const interVol = (a: Manifold, b: Manifold) => own(a.intersect(b)).volume()

function material(slice: CrossSection, x: number, y: number): boolean {
  const sq = own(wasm.CrossSection.square([0.02, 0.02], true))
  return own(slice.intersect(own(sq.translate([x, y])))).area() > 1e-6
}

const F = 6.4
const W1 = plate({ cellsX: 1, cellsY: 1, style: "weighted", magnetHoles: true, screwHoles: true, lightweight: true })

describe("Weighted cell: the floor cut through under the receiver, pads at the hole corners", () => {
  it("the cut: through from the bottom to the floor top, inside the 36.3 opening, pads of 3.25 + 2 about (±13, ±13)", () => {
    const m = whole(W1)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(5) // open through the floor, plus four through screw holes
    for (const z of [0.1, 3, F - 0.05]) {
      const s = own(m.slice(z))
      expect(material(s, 0, 0)).toBe(false)
      expect(material(s, 0, 18.1)).toBe(false)
      expect(material(s, 0, 18.2)).toBe(true)
      for (const [sx, sy] of [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        const at = (d: number) => [sx * (13 - d / Math.SQRT2), sy * (13 - d / Math.SQRT2)] as const
        expect(material(s, ...at(5.2))).toBe(true)
        expect(material(s, ...at(5.3))).toBe(false)
        // 13 − 5.25 = 7.75
        expect(material(s, sx * 7.8, sy * 15)).toBe(true)
        expect(material(s, sx * 7.7, sy * 15)).toBe(false)
        // Arm end corner (7.75, 18.15) is rounded R2.
        expect(material(s, sx * 7.7, sy * 18.1)).toBe(true)
        expect(material(s, sx * 5.7, sy * 18.1)).toBe(false)
      }
    }
  })

  it("the receiver above the floor is the solid Weighted plate's", () => {
    const light = whole(W1)
    const solid = whole({ ...W1, lightweight: false })
    for (const z of [0.2, 0.7, 2, 3.9, 4.999]) {
      const a = own(light.slice(F + z))
      const b = own(solid.slice(F + z))
      expect(Math.abs(a.area() - b.area())).toBeLessThan(1e-6)
      expect(own(a.subtract(b)).area() + own(b.subtract(a)).area()).toBeLessThan(1e-6)
    }
    const above = own(light.slice(F + 0.01))
    const below = own(light.slice(F - 0.01))
    expect(own(above.subtract(below)).area()).toBeLessThan(1e-6)
  })

  it("holes kept, with their walls: magnet Ø6.5 × 2.4 over 4 mm of pad, screw Ø3 through", () => {
    const m = whole(W1)
    const top = own(m.slice(F - 0.05))
    const low = own(m.slice(1))
    for (const [sx, sy] of [
      [1, 1],
      [-1, -1],
    ]) {
      expect(material(top, sx * 13, sy * 13)).toBe(false)
      expect(material(top, sx * (13 + 3.3), sy * 13)).toBe(true)
      // 3.25 + 1.95 solid
      expect(material(top, sx * (13 - 3.25 - 1.95), sy * 13)).toBe(true)
      expect(material(low, sx * 13, sy * 13)).toBe(false)
      expect(material(low, sx * (13 + 1.6), sy * 13)).toBe(true)
    }
    const under = own(m.slice(F - 2.4 - 0.05))
    expect(material(under, 13 + 1.6, 13)).toBe(true)
  })

  it("cells holding a mounting screw stay solid (as the pocket rule)", () => {
    const p = plate({ ...W1, cellsX: 2, mountStyle: "countersink", mountCells: "all", mountPadding: false })
    expect(baseplateParamErrors(p)).toEqual([])
    const m = whole(p)
    const s = own(m.slice(3))
    const [x, y] = cellCentre(p, 0)
    expect(material(s, x + 8, y)).toBe(true)
  })

  it("validation: wall ≥ the minimum wall, room for the cut, 1 mm under the magnet", () => {
    expect(baseplateParamErrors({ ...W1, lightWall: 0.8 })[0]).toMatch(/parede da base leve \(0,8 mm\) é mais fina que a parede mínima \(0,9 mm\)/)
    expect(baseplateParamErrors({ ...W1, lightWall: 8 })[0]).toMatch(/não abre vão/)
    expect(baseplateParamErrors({ ...W1, weightedFloor: 3.2 })[0]).toMatch(/sobrariam 0,8 mm sob o ímã, menos que o mínimo de 1 mm/)
    expect(baseplateParamErrors({ ...W1, weightedFloor: 3.4 })).toEqual([])
    expect(baseplateParamErrors({ ...W1, weightedFloor: 3.4, weightPocketDepth: 4 })).toEqual([])
    expect(baseplateParamErrors({ ...W1, lightweight: false, weightedFloor: 3.4 })[0]).toMatch(/bolso do peso/)
  })
})

describe("padding cut through", () => {
  // padding 12 on X sides, 13 on Y sides
  const PF = plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 110, lightweight: true })

  it("walls of 2 along the plate edge, the grid edge and every grid line; corners R2", () => {
    const m = whole(PF)
    expect(m.status()).toBe("NoError")
    const s = own(m.slice(2.5))
    expect(material(s, -42, -48.5)).toBe(false)
    expect(material(s, -42, -55 + 1.95)).toBe(true)
    expect(material(s, -42, -55 + 2.05)).toBe(false)
    expect(material(s, -42, -42 - 1.95)).toBe(true)
    expect(material(s, -42, -42 - 2.05)).toBe(false)
    for (const x of [-21, 21, -63]) {
      expect(material(s, x + 1.95, -48.5)).toBe(true)
      expect(material(s, x - 1.95, -48.5)).toBe(true)
      expect(material(s, x + 2.05, -48.5)).toBe(false)
    }
    expect(material(s, -69, -48.5)).toBe(false)
    const d = 4 - 2 // R4 corner offset inward by 2: an R2 arc about (−71, −51)
    expect(material(s, -71 - d / Math.SQRT2 + 0.05, -51 - d / Math.SQRT2 + 0.05)).toBe(false)
    expect(material(s, -71 - d / Math.SQRT2 - 0.05, -51 - d / Math.SQRT2 - 0.05)).toBe(true)
    const solid = whole({ ...PF, lightweight: false })
    for (const z of [0.2, 2, 4.9]) {
      const a = own(m.slice(z))
      const b = own(solid.slice(z))
      const box = own(wasm.CrossSection.square([126, 84], true))
      expect(own(own(a.intersect(box)).subtract(own(b.intersect(box)))).area()).toBeLessThan(1e-6)
      expect(own(own(b.intersect(box)).subtract(own(a.intersect(box)))).area()).toBeLessThan(1e-6)
    }
  })

  it("mounting holes in the padding keep a pad of head radius + 2", () => {
    const p = plate({ ...PF, mountStyle: "counterbore", mountPadding: true })
    expect(baseplateParamErrors(p)).toEqual([])
    const holes = baseplateMountHoles(p)
    expect(holes.length).toBeGreaterThan(0)
    const s = own(whole(p).slice(2.5))
    for (const h of holes) {
      // Counterbore Ø5.5
      const along = Math.abs(h.y) > 42 ? [1, 0] : [0, 1]
      expect(material(s, h.x + along[0] * 4.6, h.y + along[1] * 4.6)).toBe(true)
      expect(material(s, h.x + along[0] * 2.7, h.y + along[1] * 2.7)).toBe(false) // below the counterbore: the Ø3 shank
    }
  })

  it("a Frame without padding is unchanged", () => {
    const p = plate({ cellsX: 2, cellsY: 2, lightweight: true })
    expect(Math.abs(whole(p).volume() - whole({ ...p, lightweight: false }).volume())).toBeLessThan(1e-9)
  })
})

describe("seated bins", () => {
  const binAt = (cellsX: number, x: number, y: number, z: number) => {
    const b = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX, cellsY: 1, heightUnits: 2 }, PREVIEW_RESOLUTION))
    return own(b.translate([x, y, z] as Vec3))
  }
  for (const [name, p] of [
    ["Weighted light", plate({ cellsX: 3, cellsY: 2, style: "weighted", magnetHoles: true, lightweight: true })],
    ["Weighted light, irregular, padded", plate({ cellsX: 3, cellsY: 2, style: "weighted", magnetHoles: true, lightweight: true, offCells: [[2, 1]], fitWidth: 150, fitDepth: 110 })],
    ["Frame light, padded", plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 110, lightweight: true })],
  ] as [string, BaseplateBuild][]) {
    it(`${name}: 1×1 and 2×1 bins sit with intersection ≈ 0; 0.05 lower collides`, () => {
      const m = whole(p, PREVIEW_RESOLUTION)
      const [x, y] = cellCentre(p, 3 + 1)
      const z1 = seatedFootZOnBaseplate(p)
      expect(interVol(m, binAt(1, x, y, z1))).toBeLessThan(1e-4)
      expect(interVol(m, binAt(1, x, y, z1 - 0.05))).toBeGreaterThan(1e-3)
      const z2 = seatedFootZOnBaseplate(p, { cellsX: 2, cellsY: 1 })
      expect(interVol(m, binAt(2, x - 21, y, z2))).toBeLessThan(1e-4)
      expect(interVol(m, binAt(2, x - 21, y, z2 - 0.05))).toBeGreaterThan(1e-3)
    })
  }
})

describe("material saved", () => {
  for (const [name, p] of [
    ["1×1 Weighted", plate({ cellsX: 1, cellsY: 1, style: "weighted", lightweight: true })],
    ["3×2 Weighted with magnets", plate({ cellsX: 3, cellsY: 2, style: "weighted", magnetHoles: true, lightweight: true })],
    ["3×2 Frame in 150 × 110", plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 110, lightweight: true })],
    ["3×2 Weighted, L, in 150 × 110, mounting", plate({ cellsX: 3, cellsY: 2, style: "weighted", magnetHoles: true, lightweight: true, offCells: [[2, 1]], fitWidth: 150, fitDepth: 110, mountStyle: "countersink", mountCells: "corners" })],
  ] as [string, BaseplateBuild][]) {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      it(`${name} (${res.arcStepDeg}°): the reported saving is the real difference`, () => {
        const light = whole(p, res).volume()
        const solid = whole({ ...p, lightweight: false }, res).volume()
        const saved = lightSaving(wasm, p, res, baseplateMountHoles(p))
        expect(saved).toBeGreaterThan(0)
        expect(Math.abs(solid - light - saved)).toBeLessThan(1e-2)
      })
    }
  }

  it("published numbers (export resolution): 1×1 Weighted −34.7 %, 3×2 Frame in 150 × 110 −45.9 %", () => {
    const a = plate({ cellsX: 1, cellsY: 1, style: "weighted", lightweight: true })
    const b = plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 110, lightweight: true })
    const pct = (p: BaseplateBuild) => 1 - whole(p).volume() / whole({ ...p, lightweight: false }).volume()
    expect(pct(a)).toBeCloseTo(0.347, 3)
    expect(pct(b)).toBeCloseTo(0.459, 3)
  })
})

describe("material saved when cutters overlap", () => {
  // A 35 mm pocket reaches the magnet holes at (±13, ±13); a 3 mm magnet goes down to 3.4, into the 4 mm pocket.
  for (const patch of [
    { weightPocketSize: 35, magnetDepth: 3 },
    { weightPocketSize: 35, weightPocketDepth: 5.5 },
    { weightPocketSize: 35, magnetDepth: 3, screwHoles: true },
    { weightedFloor: 3.4 },
  ]) {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      it(`${JSON.stringify(patch)} (${res.arcStepDeg}°): reported = measured`, () => {
        const p = plate({ cellsX: 1, cellsY: 1, style: "weighted", magnetHoles: true, lightweight: true, ...patch })
        const solid = { ...p, lightweight: false }
        expect(baseplateParamErrors(p)).toEqual([])
        const measured = baseplateParamErrors(solid).length ? null : whole(solid, res).volume() - whole(p, res).volume()
        const saved = lightSaving(wasm, p, res, baseplateMountHoles(p))
        if (measured === null) expect(saved).toBeGreaterThan(0)
        else expect(Math.abs(saved - measured)).toBeLessThan(1e-2)
      })
    }
  }
})
