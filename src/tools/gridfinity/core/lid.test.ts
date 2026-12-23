import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { loftSections, roundedPrism } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, buildBin, footRecess, seatedFootZOnBin, type BinParams } from "./bin"
import {
  DEFAULT_LID,
  buildLid,
  lidCells,
  lidErrors as lidErrorsMessages,
  lidFootWall,
  lidMagnetCentres,
  lidMagnetMinBottom,
  lidSummary as lidSummaryMessages,
  lidTopZ,
  seatedFootZOnLid,
  type LidParams,
} from "./lid"

const lidSummary = (...args: Parameters<typeof lidSummaryMessages>) => lidSummaryMessages(...args).map((m) => messageText(m))

const lidErrors = (...args: Parameters<typeof lidErrorsMessages>) => lidErrorsMessages(...args).map((m) => messageText(m))

// The spec has no lid; literals from spec interfaces:
// - feet spec (35.6 R0.8 at 0; 37.2 R1.6 at 0.8–2.6; 41.5 R3.75 at 4.75): seat at 7N − 0.35, 20.65 on a 3-unit bin;
// - receiver spec (0.7 @45°, 1.8 vertical, 2.15 @45°), 0.35 above the floor at 7 (1-unit lid); top cut
//   0.6 lower like the lip: 7 + 0.35 + 3.8 = 11.15, rim 0.6;
// - magnets spec: Ø6.5 at (±13, ±13), 2.4 deep.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = (m: Manifold) => {
  owned.push(m)
  return m
}
const lid = (patch: Partial<LidParams> = {}, res = EXPORT_RESOLUTION) => own(buildLid(wasm, { ...DEFAULT_LID, ...patch }, res))
const bin = (patch: Partial<BinParams> = {}) => own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, ...patch }, EXPORT_RESOLUTION))
function overlap(a: Manifold, b: Manifold, d: [number, number, number]): number {
  const moved = b.translate(d)
  const both = a.intersect(moved)
  const v = both.volume()
  moved.delete()
  both.delete()
  return v
}
function sliceBounds(m: Manifold, z: number) {
  const cs = m.slice(z)
  const b = cs.bounds()
  cs.delete()
  return b
}
function material(m: Manifold, z: number, x0: number, y0: number, x1: number, y1: number): number {
  const slice = m.slice(z)
  const square = wasm.CrossSection.square([x1 - x0, y1 - y0])
  const probe = square.translate([x0, y0]) as CrossSection
  const both = slice.intersect(probe)
  const a = both.area()
  for (const c of [slice, square, probe, both]) c.delete()
  return a
}
// Literal spec values, independent of our foot code.
function specFootBin(): Manifold {
  const footSolid = loftSections(
    wasm,
    [
      { z: 0, width: 35.6, depth: 35.6, radius: 0.8 },
      { z: 0.8, width: 37.2, depth: 37.2, radius: 1.6 },
      { z: 2.6, width: 37.2, depth: 37.2, radius: 1.6 },
      { z: 4.75, width: 41.5, depth: 41.5, radius: 3.75 },
    ],
    EXPORT_RESOLUTION
  )
  const body = roundedPrism(wasm, 41.5, 41.5, 3.75, 4.75, 12, EXPORT_RESOLUTION)
  const all = footSolid.add(body)
  footSolid.delete()
  body.delete()
  return own(all)
}

describe("lid conventions and shape", () => {
  it("defaults: receiver on top, floor 7 (1-unit lid), start 0.35, cut 0.6, magnets 2.4 deep", () => {
    expect(DEFAULT_LID).toMatchObject({ top: "receiver", floorTop: 7, profileStart: 0.35, topTruncation: 0.6, magnets: true, magnetDepth: 2.4 })
    expect(lidTopZ(DEFAULT_LID)).toBeCloseTo(11.15, 9)
    expect(lidTopZ({ ...DEFAULT_LID, top: "flat" })).toBe(7)
  })

  it("2×1: closed solid, 83.5 × 41.5 × 11.15, receiver slices at the key levels", () => {
    const m = lid()
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const b = m.boundingBox()
    expect(b.max[0] - b.min[0]).toBeCloseTo(83.5, 6)
    expect(b.max[1] - b.min[1]).toBeCloseTo(41.5, 6)
    expect(b.max[2]).toBeCloseTo(11.15, 6)
    const bottom = sliceBounds(m, 0.001)
    expect(bottom.max[1] - bottom.min[1]).toBeCloseTo(35.6 + 0.002, 2)
    // Left cell (x = −21) across y: 36.3 below the start (7 … 7.35), 37.7 on the vertical (8.05 … 9.85),
    // 41.5 − 2·0.6 at the top.
    const pocketWidth = (z: number) => {
      const full = 41.5
      const solid = material(m, z, -21 - 0.05, -30, -21 + 0.05, 30) / 0.1
      return full - solid
    }
    expect(pocketWidth(7.2)).toBeCloseTo(36.3, 2)
    expect(pocketWidth(9)).toBeCloseTo(37.7, 2)
    expect(pocketWidth(11.1)).toBeCloseTo(42 - 2 * (2.15 - (11.1 - 7.35 - 2.5)), 2)
    expect(material(m, 11.14, -20, -20.75, -19.9, -19)).toBeCloseTo(0.1 * 0.6 + 0.1 * 0.01, 2)
  })

  it("magnets: Ø6.5 at (±13, ±13) of each cell, 2.4 below the floor", () => {
    expect(lidMagnetCentres(DEFAULT_LID)).toHaveLength(8)
    const withMagnets = lid()
    const without = lid({ magnets: false })
    const hole = (Math.PI * 6.5 * 6.5) / 4
    const at = (m: Manifold, z: number) => material(m, z, -50, -30, 50, 30)
    // 6 mm: inside the holes (4.6 … 7); 4.5: below them.
    expect((at(without, 6) - at(withMagnets, 6)) / hole).toBeCloseTo(8, 1)
    expect(at(without, 4.5) - at(withMagnets, 4.5)).toBeCloseTo(0, 6)
    expect(material(withMagnets, 6, -8.1, 12.9, -7.9, 13.1)).toBeCloseTo(0, 6)
    expect(material(without, 6, -8.1, 12.9, -7.9, 13.1)).toBeCloseTo(0.04, 6)
  })

  it("flat top: feet and a solid block up to the top", () => {
    const m = lid({ top: "flat", floorTop: 7 })
    expect(m.genus()).toBe(0)
    expect(m.boundingBox().max[2]).toBeCloseTo(7, 9)
    expect(material(m, 6.9, -40, -20, 40, 20)).toBeCloseTo(80 * 40, 3)
  })

  it("export topology: closed, welded, no zero-area triangles (receiver, flat, sub-grid)", () => {
    for (const patch of [{}, { top: "flat" as const }, { cellsX: 1.5, footDivision: 2, floorTop: 7.2 }]) {
      const { mesh } = exportMesh(lid(patch), wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(zeroAreaCount(mesh)).toBe(0)
    }
  })
})

describe("lid seated on a bin, every lip style", () => {
  // 7N − 0.35 = 20.65
  const styles: { name: string; patch: Partial<BinParams> }[] = [
    { name: "normal, plano", patch: {} },
    { name: "normal, arredondado", patch: { lipTop: "rounded" } },
    { name: "reduzido", patch: { lipStyle: "reduced" } },
    { name: "mínimo", patch: { lipStyle: "minimum" } },
    { name: "normal com entalhes", patch: { lipNotches: true } },
  ]
  for (const { name, patch } of styles) {
    it(`${name}: seat 20.65, touching there, collides 0.05 lower and 0.3 to the side`, () => {
      const lower = bin(patch)
      const l = lid({ cellsX: 1, cellsY: 1 })
      expect(seatedFootZOnBin({ ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, ...patch })).toBeCloseTo(20.65, 6)
      expect(overlap(lower, l, [0, 0, 20.65])).toBeLessThan(1e-3)
      expect(overlap(lower, l, [0, 0, 20.6])).toBeGreaterThan(0.05)
      expect(overlap(lower, l, [0.3, 0, 20.65])).toBeGreaterThan(0.05)
      expect(overlap(lower, l, [0, -0.3, 20.65])).toBeGreaterThan(0.05)
    })
  }

  it("a 2×1 lid on a 2×1 bin, and a 2×1 lid with ½ feet: same seat", () => {
    const lower = bin({ cellsX: 2 })
    for (const patch of [{}, { footDivision: 2, floorTop: 7.5, magnets: false }]) {
      const l = lid(patch)
      expect(overlap(lower, l, [0, 0, 20.65])).toBeLessThan(1e-3)
      expect(overlap(lower, l, [0, 0, 20.6])).toBeGreaterThan(0.05)
    }
  })
})

describe("bin stacked on the lid's receiver", () => {
  it("seat: the floor (7) for 1×1 and multi-cell bins", () => {
    expect(seatedFootZOnLid(DEFAULT_LID)).toBeCloseTo(7, 6)
    expect(seatedFootZOnLid(DEFAULT_LID, { cellsX: 2, cellsY: 1 })).toBeCloseTo(7, 6)
    expect(seatedFootZOnLid({ ...DEFAULT_LID, top: "flat" })).toBe(7)
  })

  it("1×1 bins on each cell of a 2×1 lid, and a spec-nominal foot: touching at 7, collide 0.05 lower and 0.3 to the side", () => {
    const l = lid()
    const upper = bin()
    const nominal = specFootBin()
    for (const x of [-21, 21]) {
      for (const b of [upper, nominal]) {
        expect(overlap(l, b, [x, 0, 7])).toBeLessThan(1e-3)
        expect(overlap(l, b, [x, 0, 6.95])).toBeGreaterThan(0.05)
        expect(overlap(l, b, [x + 0.3, 0, 7.1])).toBeGreaterThan(0.05)
        expect(overlap(l, b, [x, 0.3, 7.1])).toBeGreaterThan(0.05)
      }
    }
  })

  it("the receiver's upper chamfer bears on the foot's: 0.04 to the side collides at 7, not 0.1 higher", () => {
    // Coincident chamfers at the seat, 0.1 apart horizontally 0.1 higher.
    const l = lid({ cellsX: 1, cellsY: 1 })
    const b = specFootBin()
    expect(overlap(l, b, [0.04, 0, 7])).toBeGreaterThan(0.05)
    expect(overlap(l, b, [0.04, 0, 7.1])).toBeLessThan(1e-3)
  })

  it("a 2×1 bin on a 2×1 lid: touching at 7, its underside clears the ridge (top 11.15 < 7 + 4.75)", () => {
    const l = lid()
    const upper = bin({ cellsX: 2 })
    expect(overlap(l, upper, [0, 0, 7])).toBeLessThan(1e-3)
    expect(overlap(l, upper, [0, 0, 6.95])).toBeGreaterThan(0.05)
  })

  it("sub-grid: a 1.5×1 lid (½ feet) takes a 1×1 bin in its whole cell and a 0.5×1 bin (½ feet) in its half cell", () => {
    const p = { cellsX: 1.5, footDivision: 2, floorTop: 7.2, magnets: false }
    const l = lid(p)
    const cells = lidCells({ ...DEFAULT_LID, ...p })
    expect(cells.map((c) => [c.x, c.sx])).toEqual([
      [-10.5, 1],
      [21, 0.5],
    ])
    const one = bin()
    const half = bin({ cellsX: 0.5, footDivision: 2 })
    expect(overlap(l, one, [-10.5, 0, 7.2])).toBeLessThan(1e-3)
    expect(overlap(l, one, [-10.5, 0, 7.15])).toBeGreaterThan(0.05)
    expect(overlap(l, half, [21, 0, 7.2])).toBeLessThan(1e-3)
    expect(overlap(l, half, [21, 0, 7.15])).toBeGreaterThan(0.05)
    expect(overlap(l, half, [21.3, 0, 7.3])).toBeGreaterThan(0.05)
  })

  it("a stack: bin, lid, bin — the lid on the lower bin's lip, the upper bin in the lid's receiver", () => {
    const lower = bin()
    const l = lid({ cellsX: 1, cellsY: 1 })
    const upper = bin()
    const lidAt = moved(l, [0, 0, 20.65])
    expect(overlap(lower, lidAt, [0, 0, 0])).toBeLessThan(1e-3)
    // 20.65 + 7
    expect(overlap(lidAt, upper, [0, 0, 27.65])).toBeLessThan(1e-3)
    expect(overlap(lower, upper, [0, 0, 27.65])).toBeLessThan(1e-3)
  })
})

function moved(m: Manifold, v: [number, number, number]) {
  return own(m.translate(v))
}

describe("lid validation", () => {
  it("receiver floor: the wall to the lid's own foot must be ≥ 0.9; 3.05 is the lowest (2.8 leaves 0.65)", () => {
    // Pocket half-width 18.15 at the floor; foot chamfer 18.6 + (z − 2.6): wall 0.45 + floor − 2.6.
    expect(lidFootWall({ ...DEFAULT_LID, floorTop: 3.05 })).toBeCloseTo(0.9, 9)
    expect(lidFootWall({ ...DEFAULT_LID, floorTop: 2.8 })).toBeCloseTo(0.65, 9)
    expect(lidErrors({ ...DEFAULT_LID, floorTop: 3.05, magnets: false })).toEqual([])
    expect(lidErrors({ ...DEFAULT_LID, floorTop: 3.0 }).join()).toContain("parede")
    const low = lid({ floorTop: 3.05, cellsX: 1, cellsY: 1, magnets: false })
    expect(low.genus()).toBe(0)
    expect(material(low, 3.1, -25, -25, 25, 25)).toBeGreaterThan(0)
    expect(sliceBounds(low, 3.5).max[0]).toBeCloseTo(18.6 + 0.9, 3)
  })

  it("magnet holes keep 0.9 of skin under them: inside a foot, or over the gap between sub-grid feet", () => {
    // hole r 3.25 at 13 is 1.55 inside the 35.6 foot bottom; skin ≥ 0.9
    expect(lidMagnetMinBottom(DEFAULT_LID)).toBeCloseTo(0.9, 9)
    expect(lidErrors({ ...DEFAULT_LID, floorTop: 3.05, magnetDepth: 3.04 }).join()).toContain("fundo")
    expect(lidErrors({ ...DEFAULT_LID, floorTop: 3.3 })).toEqual([])
    expect(lidErrors({ ...DEFAULT_LID, floorTop: 3.29 }).join()).toContain("fundo")
    // ½: 2.5 off its half-foot's centre, 1.55 inside it: skin 0.9.
    expect(lidMagnetMinBottom({ ...DEFAULT_LID, footDivision: 2 })).toBeCloseTo(0.9, 9)
    expect(lidErrors({ ...DEFAULT_LID, footDivision: 2, floorTop: 7 })).toEqual([])
    // ⅓: 1 off a 14 foot; 0.9 around the hole where its corner radius reaches 2.15 (z = 3.15).
    expect(lidMagnetMinBottom({ ...DEFAULT_LID, footDivision: 3 })).toBeCloseTo(3.15, 6)
    // ¼: the hole straddles two feet, so its floor is the block: 4.75 + 0.9.
    expect(lidMagnetMinBottom({ ...DEFAULT_LID, footDivision: 4 })).toBeCloseTo(5.65, 9)
    expect(lidErrors({ ...DEFAULT_LID, cellsX: 1, cellsY: 1, footDivision: 4, floorTop: 7.15 }).join()).toContain("vão")
    expect(lidErrors({ ...DEFAULT_LID, cellsX: 1, cellsY: 1, footDivision: 4, floorTop: 8.05 })).toEqual([])
    const quarter = lid({ cellsX: 1, cellsY: 1, footDivision: 4, floorTop: 8.05 })
    // gap from 10.5 ± 2.85; solid from 4.75 to 5.65
    expect(material(quarter, 5.2, 12.9, 12.9, 13.1, 13.1)).toBeCloseTo(0.04, 6)
    expect(material(quarter, 5.8, 12.9, 12.9, 13.1, 13.1)).toBeCloseTo(0, 6)
    expect(lidErrors({ ...DEFAULT_LID, cellsX: 0.5, cellsY: 1, footDivision: 2, floorTop: 5.65 })).toEqual([])
    expect(lidErrors({ ...DEFAULT_LID, footDivision: 2, floorTop: 5.6, magnets: false }).join()).toContain("vãos")
    // Validation must not lay out the cells.
    expect(lidErrors({ ...DEFAULT_LID, cellsX: 2 ** 32 })).toEqual([])
    expect(lidSummary({ ...DEFAULT_LID, cellsX: 2 ** 32 }).length).toBeGreaterThan(1)
  })

  it("sizes on the sub-grid, truncation keeps the vertical, flat top ties the feet", () => {
    expect(lidErrors({ ...DEFAULT_LID, cellsX: 1.5 }).join()).toContain("inteiros")
    expect(lidErrors({ ...DEFAULT_LID, cellsX: 1.5, footDivision: 2, floorTop: 7.15 })).toEqual([])
    expect(lidErrors({ ...DEFAULT_LID, topTruncation: 1.95 }).join()).toContain("vertical")
    expect(lidErrors({ ...DEFAULT_LID, topTruncation: 1.9 })).toEqual([])
    expect(lidErrors({ ...DEFAULT_LID, top: "flat", floorTop: 5.6 }).join()).toContain("unir")
    expect(lidErrors({ ...DEFAULT_LID, top: "flat", floorTop: 5.65 })).toEqual([])
  })

  it("summary names the seats", () => {
    expect(lidSummary(DEFAULT_LID).join(" ")).toContain("6,65")
    expect(lidSummary({ ...DEFAULT_LID, top: "flat" }).join(" ")).toContain("Nada trava")
    expect(messageText(lidSummaryMessages({ ...DEFAULT_LID, top: "flat" })[1], "en")).toMatch(/^Flat top .* Nothing locks a bin on top\.$/)
    expect(messageText(lidErrorsMessages({ ...DEFAULT_LID, topTruncation: 1.95 })[0], "en")).toMatch(/top cut must be between 0 \(exclusive\) and/)
  })

  it("preview builds too", () => {
    expect(lid({}, PREVIEW_RESOLUTION).status()).toBe("NoError")
  })
})

describe("recessed feet", () => {
  it.each([
    // Per foot: opening at the bed, width just under the roof, depth, feet per cell.
    [1, 27.6, 19.62, 4, 1],
    [2, 6.6, 0.62, 3, 4],
  ])("division %i removes only the recess, and the export stays closed", (footDivision, open, roof, depth, feet) => {
    for (const top of ["receiver", "flat"] as const) {
      const plain = lid({ footDivision, top })
      const m = lid({ footDivision, top, footStyle: "recessed" })
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const added = own(m.subtract(plain))
      expect(added.volume()).toBeCloseTo(0, 6)
      const removed = own(plain.subtract(m))
      for (const [z, width] of [[0, open], [depth - 0.01, roof]]) {
        const cs = removed.slice(z)
        expect(cs.numContour()).toBe(2 * feet)
        expect(cs.area()).toBeCloseTo(2 * feet * width ** 2, 3)
        cs.delete()
      }
      expect(removed.boundingBox().max[2]).toBeCloseTo(depth, 6)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(warning).toBeUndefined()
      expect(isClosedManifold(mesh)).toBe(true)
    }
  })

  it("seats on a bin at 20.65 and collides 0.05 lower", () => {
    const below = bin()
    const m = lid({ cellsX: 1, footStyle: "recessed" })
    expect(overlap(below, m, [0, 0, 20.65])).toBeLessThan(1e-3)
    expect(overlap(below, m, [0, 0, 20.6])).toBeGreaterThan(0.05)
  })

  it.each([
    [1, 0, 4.2],
    [2, 10.5, 3.9],
  ])("division %i: the lowest magnet hole keeps 0.9 mm to the recess", (footDivision, foot, bottom) => {
    const p: LidParams = { ...DEFAULT_LID, footDivision, footStyle: "recessed" }
    expect(lidMagnetMinBottom(p)).toBeCloseTo(bottom, 2)
    const recess = own(own(footRecess(wasm, EXPORT_RESOLUTION, footDivision)).translate([foot, foot, 0]))
    const hole = own(own(wasm.Manifold.cylinder(2.4, 3.25, 3.25, 128)).translate([13, 13, lidMagnetMinBottom(p)]))
    expect(hole.minGap(recess, 2)).toBeCloseTo(0.9, 3)
    expect(lidErrors({ ...p, magnetDepth: 7 - bottom - 0.01 })).toEqual([])
    expect(lidErrors({ ...p, magnetDepth: 7 - bottom + 0.01 }).join()).toContain("rebaixo")
  })
})
