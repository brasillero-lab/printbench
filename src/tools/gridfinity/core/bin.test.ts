import { messageText } from "@/i18n/testing"
import { PartValidationError } from "./errors"
import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binEnvelope,
  binParamErrors as binParamMessages,
  buildBin,
  foot,
  cavityContext,
  dividerMaxTop,
  limitFloorToHeight,
  seatedFootZOnBin,
  type BinParams,
} from "./bin"
import {
  DEFAULT_FLOOR_TOP,
  DEFAULT_LIP_TIP_TRUNCATION,
  DEFAULT_MAGNET_HOLE_DEPTH,
  DEFAULT_SCREW_HOLE_DEPTH,
  DEFAULT_WALL_THICKNESS,
} from "./conventions"
import { LEAF, splitEqual, splitLeaf } from "./layout"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Expected values are literals from the spec (section at each use), never imported from spec.ts. EPS is a
// test-engine epsilon, not a printing tolerance. No cross-generator fixtures exist: fit is checked by
// intersecting our own parts.
const EPS = 1e-3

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

function make(patch: Partial<BinParams> = {}): Manifold {
  return own(buildBin(wasm, { ...DEFAULT_BIN, ...patch }, EXPORT_RESOLUTION))
}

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

const outerLoops = (ls: Loop[]) => ls.filter((l) => l.area > 0)
const holeLoops = (ls: Loop[]) =>
  ls.filter((l) => l.area < 0).sort((a, b) => a.centre[0] - b.centre[0] || a.centre[1] - b.centre[1])

/** w·d − (4 − π)·r²; identifies the corner radius. */
const roundedArea = (w: number, d: number, r: number) => w * d - (4 - Math.PI) * r * r

function cavityLoop(bin: Manifold, z: number): Loop {
  const ls = loops(bin.slice(z))
  expect(outerLoops(ls)).toHaveLength(1)
  const holes = holeLoops(ls)
  expect(holes).toHaveLength(1)
  return holes[0]
}

function overlap(a: Manifold, b: Manifold): number {
  const both = a.intersect(b)
  const v = both.volume()
  both.delete()
  return v
}

describe("foot", () => {
  // spec: 35.6/R0.8 at 0, 37.2/R1.6 at 0.8 and 2.6, 41.5/R3.75 at 4.75; both chamfers 45°.
  const published = [
    { z: 0, width: 35.6, radius: 0.8 },
    { z: 0.8, width: 37.2, radius: 1.6 },
    { z: 2.6, width: 37.2, radius: 1.6 },
    { z: 4.75, width: 41.5, radius: 3.75 },
  ]

  it("matches the published section widths and radii at each level", () => {
    const f = own(foot(wasm, EXPORT_RESOLUTION))
    expect(f.status()).toBe("NoError")
    for (const s of published) {
      // Slice just inside the solid; a 45° chamfer grows width by 2·Δz, radius by Δz.
      const z = Math.min(Math.max(s.z, EPS), 4.75 - EPS)
      const dz = s.z === 0.8 || s.z === 2.6 ? 0 : z - s.z
      const [l] = loops(f.slice(z))
      expect(l.width).toBeCloseTo(s.width + 2 * dz, 3)
      expect(l.depth).toBeCloseTo(s.width + 2 * dz, 3)
      expect(l.area).toBeCloseTo(roundedArea(s.width + 2 * dz, s.width + 2 * dz, s.radius + dz), 1)
    }
    const box = f.boundingBox()
    expect(box.min[2]).toBeCloseTo(0, 6)
    expect(box.max[2]).toBeCloseTo(4.75, 6) // spec: profile height 4.75
  })
})

describe("conventions", () => {
  it("default bin uses the recorded defaults", () => {
    expect(DEFAULT_WALL_THICKNESS).toBe(0.95)
    expect(DEFAULT_FLOOR_TOP).toBe(7)
    expect(DEFAULT_LIP_TIP_TRUNCATION).toBe(0.6)
    expect(DEFAULT_MAGNET_HOLE_DEPTH).toBe(2.4)
    expect(DEFAULT_SCREW_HOLE_DEPTH).toBe(6)
    expect(DEFAULT_BIN).toMatchObject({
      solid: false,
      lip: true,
      holes: "none",
      wallThickness: 0.95,
      floorTop: 7,
    })
  })
})

describe("envelope", () => {
  it("2×1×3 with lip: 83.5 × 41.5 × (21 + 3.8)", () => {
    const bin = make({ cellsX: 2, cellsY: 1, heightUnits: 3 })
    expect(bin.status()).toBe("NoError")
    expect(bin.genus()).toBe(0)
    const { min, max } = bin.boundingBox()
    // Spec: 42·n − 0.5 per axis. Spec: 7N + lip; lip 4.4 truncated 0.6 (convention).
    expect(max[0] - min[0]).toBeCloseTo(83.5, 6)
    expect(max[1] - min[1]).toBeCloseTo(41.5, 6)
    expect(min[2]).toBeCloseTo(0, 6)
    expect(max[2]).toBeCloseTo(24.8, 6)
    expect(binEnvelope({ ...DEFAULT_BIN }).z).toBeCloseTo(24.8, 9)
    // spec: R3.75.
    const [outer] = outerLoops(loops(bin.slice(10)))
    expect(outer.area).toBeCloseTo(roundedArea(83.5, 41.5, 3.75), 1)
  })

  it("without the lip the top is 7N", () => {
    for (const solid of [false, true]) {
      const bin = make({ lip: false, solid, heightUnits: 4 })
      expect(bin.status()).toBe("NoError")
      expect(bin.genus()).toBe(0)
      expect(bin.boundingBox().max[2]).toBeCloseTo(28, 6) // spec: 7·4
    }
  })

  it("lip height follows the truncation parameter", () => {
    const bin = make({ lipTipTruncation: 0.3 })
    expect(bin.boundingBox().max[2]).toBeCloseTo(21 + 4.4 - 0.3, 6) // spec: ideal lip 4.4
  })

  it("keeps feet on the 42 mm pitch along X and Y", () => {
    const bin = make({ cellsX: 3, cellsY: 2, heightUnits: 2 })
    const feet = outerLoops(loops(bin.slice(EPS)))
    expect(feet).toHaveLength(6)
    const xs = [...new Set(feet.map((l) => +l.centre[0].toFixed(6)))].sort((a, b) => a - b)
    const ys = [...new Set(feet.map((l) => +l.centre[1].toFixed(6)))].sort((a, b) => a - b)
    expect(xs).toEqual([-42, 0, 42])
    expect(ys).toEqual([-21, 21])
    for (const f of feet) expect(f.width).toBeCloseTo(35.6 + 2 * EPS, 6) // separate bottom faces
  })
})

describe("cavity", () => {
  // 2×1 bin: 83.5 × 41.5 (spec).
  const W = 83.5
  const D = 41.5

  it("floor top is at z = 7 by default", () => {
    const bin = make()
    const below = loops(bin.slice(7 - EPS))
    expect(outerLoops(below)).toHaveLength(1)
    expect(holeLoops(below)).toHaveLength(0)
    cavityLoop(bin, 7 + EPS)
  })

  it("follows the floor parameter", () => {
    const bin = make({ floorTop: 9.5 })
    expect(holeLoops(loops(bin.slice(9.5 - EPS)))).toHaveLength(0)
    cavityLoop(bin, 9.5 + EPS)
  })

  it("walls are 0.95 thick with a derived R2.8 inner corner", () => {
    const bin = make()
    for (const z of [7 + EPS, 12, 19]) {
      const c = cavityLoop(bin, z)
      expect(c.width).toBeCloseTo(W - 1.9, 4)
      expect(c.depth).toBeCloseTo(D - 1.9, 4)
      expect(c.centre[0]).toBeCloseTo(0, 6)
      expect(c.centre[1]).toBeCloseTo(0, 6)
      // Inner radius 3.75 − 0.95 = 2.8.
      expect(-c.area).toBeCloseTo(roundedArea(W - 1.9, D - 1.9, 2.8), 1)
    }
  })

  it("wall thickness is a parameter", () => {
    const bin = make({ wallThickness: 1.6 })
    expect(cavityLoop(bin, 12).width).toBeCloseTo(W - 3.2, 4)
  })

  it("solid mode has no cavity below 7N", () => {
    const bin = make({ solid: true })
    for (const z of [5, 10, 20.9]) expect(holeLoops(loops(bin.slice(z)))).toHaveLength(0)
    // The lip pocket is still cut so another bin can stack on top.
    expect(cavityLoop(bin, 21 + EPS).width).toBeCloseTo(W - 5.2, 2)
  })
})

describe("stacking lip", () => {
  // 1×1×3: envelope 41.5 (spec), H = 21 (spec). spec lip, inward from the envelope: 2.6 at H, 1.9 from H+0.7
  // to H+2.5, 45° out to the tip at H+4.4. Openings 41.5 − 5.2 = 36.3 at H, 41.5 − 3.8 = 37.7 vertical,
  // 41.5 − 1.2 = 40.3 at the flat top H+3.8 (0.6 truncation, convention). Radii by inward offset of R3.75: 1.15, 1.85, 3.15.
  const H = 21
  const one = { cellsX: 1, cellsY: 1, heightUnits: 3 }
  let sharedOne: Manifold
  beforeAll(() => {
    sharedOne = buildBin(wasm, { ...DEFAULT_BIN, ...one }, EXPORT_RESOLUTION)
  })
  afterAll(() => {
    sharedOne?.delete()
  })

  it("receiving profile 0.7 @45°, 1.8 vertical, 1.9 @45°, starting at 7N", () => {
    const bin = sharedOne
    const cases: [number, number][] = [
      [H + EPS, 36.3 + 2 * EPS],
      [H + 0.35, 37.0],
      [H + 0.7 + EPS, 37.7],
      [H + 1.6, 37.7],
      [H + 2.5 - EPS, 37.7],
      [H + 3.2, 39.1],
      [H + 3.8 - EPS, 40.3 - 2 * EPS],
    ]
    for (const [z, width] of cases) {
      const c = cavityLoop(bin, z)
      expect(c.width).toBeCloseTo(width, 3)
      expect(c.depth).toBeCloseTo(width, 3)
    }
    expect(bin.boundingBox().max[2]).toBeCloseTo(H + 3.8, 6)
    expect(outerLoops(loops(bin.slice(H + 3.8 - EPS)))[0].width).toBeCloseTo(41.5, 6)
  })

  it("corner radii follow the offset rule: R1.15, R1.85, R3.15", () => {
    const bin = sharedOne
    const cases: [number, number, number][] = [
      [H + EPS, 36.3 + 2 * EPS, 1.15 + EPS],
      [H + 1.6, 37.7, 1.85],
      [H + 3.8 - EPS, 40.3 - 2 * EPS, 3.15 - EPS],
    ]
    for (const [z, w, r] of cases) {
      expect(-cavityLoop(bin, z).area).toBeCloseTo(roundedArea(w, w, r), 1)
    }
  })

  it("has a 45° support chamfer from the wall to the lip's inner edge", () => {
    const bin = sharedOne
    // Wall 0.95 → chamfer from H − (2.6 − 0.95) = H − 1.65 up to H.
    expect(cavityLoop(bin, H - 1.75).width).toBeCloseTo(41.5 - 1.9, 4)
    for (const dz of [0.4, 1.0, 1.6]) {
      expect(cavityLoop(bin, H - 1.65 + dz).width).toBeCloseTo(41.5 - 1.9 - 2 * dz, 3)
    }
    expect(cavityLoop(bin, H - EPS).width).toBeCloseTo(36.3 + 2 * EPS, 3)
  })

  it("thick walls (≥ lip depth) need no chamfer", () => {
    const bin = make({ ...one, wallThickness: 3 })
    expect(bin.status()).toBe("NoError")
    expect(bin.genus()).toBe(0)
    expect(cavityLoop(bin, H - EPS).width).toBeCloseTo(41.5 - 6, 4)
    expect(cavityLoop(bin, H + EPS).width).toBeCloseTo(36.3 + 2 * EPS, 3)
  })

  it("1 unit bin with the floor at 7: the cavity is the lip pocket", () => {
    const bin = make({ ...one, heightUnits: 1 })
    expect(bin.status()).toBe("NoError")
    expect(bin.boundingBox().max[2]).toBeCloseTo(7 + 3.8, 6)
    expect(holeLoops(loops(bin.slice(7 - EPS)))).toHaveLength(0)
    expect(cavityLoop(bin, 7 + EPS).width).toBeCloseTo(36.3 + 2 * EPS, 3)
  })

  // Hollow-bin stacking is covered in lip.test.ts; on a solid bin the foot rests on the pocket floor.
  it("on a solid bin the upper foot rests on the pocket floor at H", () => {
    const lower = make({ ...one, solid: true })
    const upper = make(one)
    expect(overlap(lower, own(upper.translate([0, 0, H])))).toBeLessThan(1e-3)
    expect(overlap(lower, own(upper.translate([0, 0, H - 0.05])))).toBeGreaterThan(1)
  })
})

describe("foot holes", () => {
  const holesAt = (bin: Manifold, z: number) => holeLoops(loops(bin.slice(z)))
  // spec: (±13, ±13) from each cell centre; cells at x = ±21 (spec).
  const centres2x1: Vec2[] = [
    [-34, -13], [-34, 13], [-8, -13], [-8, 13],
    [8, -13], [8, 13], [34, -13], [34, 13],
  ]

  it("magnet+screw: Ø6.5 × 2.4 over a coaxial Ø3 × 6", () => {
    const bin = make({ holes: "magnet+screw" })
    expect(bin.status()).toBe("NoError")
    expect(bin.genus()).toBe(0)

    const magnets = holesAt(bin, EPS)
    expect(magnets).toHaveLength(8)
    magnets.forEach((h, i) => {
      expect(h.width).toBeCloseTo(6.5, 6) // spec: magnet hole Ø6.5
      expect(h.depth).toBeCloseTo(6.5, 6)
      expect(h.centre[0]).toBeCloseTo(centres2x1[i][0], 6)
      expect(h.centre[1]).toBeCloseTo(centres2x1[i][1], 6)
    })
    expect(holesAt(bin, 2.4 - EPS)[0].width).toBeCloseTo(6.5, 6)

    const screws = holesAt(bin, 2.4 + EPS)
    expect(screws).toHaveLength(8)
    screws.forEach((h, i) => {
      expect(h.width).toBeCloseTo(3, 6) // spec: screw hole Ø3
      expect(h.centre[0]).toBeCloseTo(centres2x1[i][0], 6)
      expect(h.centre[1]).toBeCloseTo(centres2x1[i][1], 6)
    })
    expect(holesAt(bin, 6 - EPS)).toHaveLength(8)
    expect(holesAt(bin, 6 + EPS)).toHaveLength(0)
  })

  it("hole pattern is invariant under 90° rotation", () => {
    const bin = make({ holes: "magnet", cellsX: 2, cellsY: 2 })
    const pts = holesAt(bin, EPS).map((h) => h.centre)
    expect(pts).toHaveLength(16)
    const key = ([x, y]: Vec2) => `${x.toFixed(4)},${y.toFixed(4)}`
    const set = new Set(pts.map(key))
    for (const [x, y] of pts) expect(set.has(key([-y, x]))).toBe(true)
    for (const [x, y] of pts) {
      expect(Math.abs(Math.abs(x) - 21)).toBeCloseTo(13, 6)
      expect(Math.abs(Math.abs(y) - 21)).toBeCloseTo(13, 6)
    }
  })

  it("magnet only and screw only", () => {
    const magnet = make({ holes: "magnet" })
    expect(holesAt(magnet, EPS)).toHaveLength(8)
    expect(holesAt(magnet, 2.4 + EPS)).toHaveLength(0)
    const screw = make({ holes: "screw", cellsX: 1 })
    const s = holesAt(screw, EPS)
    expect(s).toHaveLength(4)
    for (const h of s) expect(h.width).toBeCloseTo(3, 6)
    expect(holesAt(screw, 6 + EPS)).toHaveLength(0)
  })

  it("depths are parameters", () => {
    const bin = make({ holes: "magnet+screw", magnetDepth: 3, screwDepth: 5 })
    expect(holesAt(bin, 3 - EPS)[0].width).toBeCloseTo(6.5, 6)
    expect(holesAt(bin, 3 + EPS)[0].width).toBeCloseTo(3, 6)
    expect(holesAt(bin, 5 + EPS)).toHaveLength(0)
  })

  it("never break into the cavity", () => {
    const bin = make({ holes: "magnet+screw", cellsX: 4, cellsY: 3, heightUnits: 6 })
    expect(bin.status()).toBe("NoError")
    expect(bin.genus()).toBe(0)
    const between = loops(bin.slice(6.5))
    expect(holeLoops(between)).toHaveLength(0)
    expect(outerLoops(between)).toHaveLength(1)
    const tooDeep = { ...DEFAULT_BIN, holes: "screw" as const, screwDepth: 7 }
    expect(binParamErrors(tooDeep)).not.toHaveLength(0)
    expect(() => buildBin(wasm, tooDeep, EXPORT_RESOLUTION)).toThrow(PartValidationError)
    try {
      buildBin(wasm, tooDeep, EXPORT_RESOLUTION)
    } catch (e) {
      expect((e as PartValidationError).messages.map((m) => messageText(m)).join(" ")).toMatch(/piso/)
      expect((e as PartValidationError).messages.map((m) => messageText(m, "en")).join(" ")).toMatch(/through the floor/)
    }
    expect(binParamErrors({ ...tooDeep, floorTop: 8 })).toEqual([])
    // Solid bins measure against 7N.
    expect(binParamErrors({ ...tooDeep, solid: true, screwDepth: 20.9 })).toEqual([])
    expect(binParamErrors({ ...tooDeep, solid: true, screwDepth: 21 })).not.toHaveLength(0)
  })
})

describe("parameter validation", () => {
  const errs = (patch: Partial<BinParams>) => binParamErrors({ ...DEFAULT_BIN, ...patch })

  it("accepts the defaults", () => {
    expect(errs({})).toEqual([])
  })

  it("rejects bad sizes and walls", () => {
    expect(errs({ cellsX: 0 })).not.toHaveLength(0)
    expect(errs({ heightUnits: 2.5 })).not.toHaveLength(0)
    expect(errs({ wallThickness: 0 })).not.toHaveLength(0)
    expect(errs({ cellsX: 1, cellsY: 1, wallThickness: 20.75 })).toHaveLength(1)
    expect(errs({ cellsX: 1, cellsY: 1, wallThickness: 20.75, solid: true })).toEqual([])
    expect(errs({ wallThickness: Number.NaN })).not.toHaveLength(0)
  })

  it("keeps the floor between the foot and 7N", () => {
    expect(errs({ floorTop: 4.75 })).not.toHaveLength(0)
    expect(errs({ floorTop: 21.5 })).not.toHaveLength(0)
    expect(errs({ floorTop: 21 })).toEqual([]) // with lip: the floor is the pocket bottom
    expect(errs({ floorTop: 21, lip: false })).not.toHaveLength(0)
    expect(errs({ heightUnits: 1, lip: false })).not.toHaveLength(0)
  })

  it("limits a floor above 7N without changing the stored value", () => {
    const stored = { ...DEFAULT_BIN, heightUnits: 4, floorTop: 25 }
    expect(limitFloorToHeight(stored)).toEqual({ params: stored, floorLimited: false })
    const lowered = { ...stored, heightUnits: 3 }
    const { params, floorLimited } = limitFloorToHeight(lowered)
    expect(floorLimited).toBe(true)
    expect(params.floorTop).toBe(21)
    expect(lowered.floorTop).toBe(25)
    expect(binParamErrors(params)).toEqual([])
    expect(limitFloorToHeight({ ...lowered, solid: true }).floorLimited).toBe(false)
  })

  it("keeps the lip truncation inside the upper chamfer", () => {
    expect(errs({ lipTipTruncation: 0 })).not.toHaveLength(0)
    expect(errs({ lipTipTruncation: 1.9 })).toEqual([])
    expect(errs({ lipTipTruncation: 2 })).not.toHaveLength(0)
    expect(errs({ lipTipTruncation: 0, lip: false })).toEqual([])
  })
})

describe("seating (decision 2026-11-17)", () => {
  // Derived by hand from spec literals.
  it("stacked on a hollow bin with lip: 7N − 0.35", () => {
    expect(seatedFootZOnBin({ ...DEFAULT_BIN })).toBeCloseTo(21 - 0.35, 6)
    expect(seatedFootZOnBin({ ...DEFAULT_BIN, heightUnits: 5, cellsX: 3 })).toBeCloseTo(35 - 0.35, 6)
  })
  it("solid, floor at 7N, or thick wall: 7N", () => {
    expect(seatedFootZOnBin({ ...DEFAULT_BIN, solid: true })).toBeCloseTo(21, 6)
    expect(seatedFootZOnBin({ ...DEFAULT_BIN, floorTop: 21 })).toBeCloseTo(21, 6)
    expect(seatedFootZOnBin({ ...DEFAULT_BIN, wallThickness: 3 })).toBeCloseTo(21, 6)
    expect(seatedFootZOnBin({ ...DEFAULT_BIN, lip: false, solid: true })).toBeCloseTo(21, 6)
  })
  it("without a lip a hollow bin swallows the foot down to the upper chamfer", () => {
    // Cavity 41.5 − 1.9 = 39.6; foot reaches 39.6 at z_f = 2.6 + (39.6 − 37.2)/2 = 3.8.
    expect(seatedFootZOnBin({ ...DEFAULT_BIN, lip: false })).toBeCloseTo(21 - 3.8, 6)
  })
})

describe("internal walls (dividers)", () => {
  // 2×1×3 bin: cavity 83.5 − 1.9 = 81.6 by 41.5 − 1.9 = 39.6 (spec + 0.95 wall).
  // Divider 1.2 (convention). Top = stacked foot seat 21 − 0.35 = 20.65 (lip on).
  const base = { ...DEFAULT_BIN }
  const ctx = cavityContext(base)
  const halves = splitLeaf(LEAF, [], "x", 0, ctx)
  let sharedHalves: Manifold
  beforeAll(() => {
    sharedHalves = buildBin(wasm, { ...DEFAULT_BIN, layout: halves }, EXPORT_RESOLUTION)
  })
  afterAll(() => {
    sharedHalves?.delete()
  })

  it("default divider thickness and max height", () => {
    expect(DEFAULT_BIN.dividerThickness).toBe(1.2)
    expect(dividerMaxTop(base)).toBeCloseTo(20.65, 6)
    expect(dividerMaxTop({ ...base, lip: false })).toBeCloseTo(21, 6)
  })

  it("one wall splits the cavity into two 40.2 compartments", () => {
    const bin = sharedHalves
    expect(bin.status()).toBe("NoError")
    expect(bin.genus()).toBe(0)
    const ls = loops(bin.slice(12))
    expect(outerLoops(ls)).toHaveLength(1)
    const comps = holeLoops(ls)
    expect(comps).toHaveLength(2)
    for (const c of comps) {
      expect(c.width).toBeCloseTo((81.6 - 1.2) / 2, 4)
      expect(c.depth).toBeCloseTo(39.6, 4)
    }
    expect(comps[0].centre[0]).toBeCloseTo(-(0.6 + 20.1), 4)
    expect(comps[1].centre[0]).toBeCloseTo(0.6 + 20.1, 4)
    const gap = comps[1].centre[0] - comps[1].width / 2 - (comps[0].centre[0] + comps[0].width / 2)
    expect(gap).toBeCloseTo(1.2, 4)
  })

  it("walls stop at the max height (stacked foot seat)", () => {
    const bin = sharedHalves
    expect(holeLoops(loops(bin.slice(20.65 - EPS)))).toHaveLength(2)
    expect(holeLoops(loops(bin.slice(20.65 + EPS)))).toHaveLength(1)
  })

  it("lowered walls stop at floor + height", () => {
    const bin = make({ layout: halves, dividerLowered: true, dividerHeight: 8 })
    expect(holeLoops(loops(bin.slice(15 - EPS)))).toHaveLength(2)
    expect(holeLoops(loops(bin.slice(15 + EPS)))).toHaveLength(1)
  })

  it("T-junctions and a 3×4 grid: compartments, no change to the exterior", () => {
    let l = splitLeaf(LEAF, [], "x", 0, ctx)
    l = splitLeaf(l, [1], "y", 0, ctx)
    const tee = make({ layout: l })
    const comps = holeLoops(loops(tee.slice(12)))
    expect(comps).toHaveLength(3)
    // Right column: two compartments 40.2 × (39.6 − 1.2)/2.
    const right = comps.filter((c) => c.centre[0] > 0)
    for (const c of right) {
      expect(c.width).toBeCloseTo(40.2, 4)
      expect(c.depth).toBeCloseTo(19.2, 4)
    }

    const grid = splitEqual(splitEqual(LEAF, [], "x", 3, ctx), [0], "y", 4, ctx)
    const plain = make()
    const walled = make({ layout: grid })
    expect(walled.status()).toBe("NoError")
    expect(walled.genus()).toBe(0)
    const a = plain.boundingBox()
    const b = walled.boundingBox()
    for (let i = 0; i < 3; i++) {
      expect(b.min[i]).toBeCloseTo(a.min[i], 9)
      expect(b.max[i]).toBeCloseTo(a.max[i], 9)
    }
    for (const z of [EPS, 3, 6, 10, 20, 22, 24.7]) {
      const o1 = outerLoops(loops(plain.slice(z)))
      const o2 = outerLoops(loops(walled.slice(z)))
      expect(o2.length).toBe(o1.length)
      o1.forEach((o, i) => expect(o2[i].area).toBeCloseTo(o.area, 6))
    }
  })

  it("validates thickness, height and fit", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors({ ...base, layout: halves, ...patch })
    expect(errs({})).toEqual([])
    expect(errs({ dividerThickness: 0 })).not.toHaveLength(0)
    expect(errs({ dividerLowered: true, dividerHeight: 13.65 })).toEqual([])
    expect(errs({ dividerLowered: true, dividerHeight: 13.7 })).not.toHaveLength(0)
    expect(errs({ dividerLowered: true, dividerHeight: 0 })).not.toHaveLength(0)
    expect(errs({ floorTop: 21 })).not.toHaveLength(0) // no room above the floor
    expect(errs({ dividerThickness: 100 })).not.toHaveLength(0) // does not fit
    expect(errs({ solid: true })).toEqual([]) // ignored when solid
    expect(errs({ layout: { kind: "split", axis: "x", weights: [1], children: [LEAF] } })).not.toHaveLength(0)
    // Malformed numbers never reach the geometry as NaN.
    expect(errs({ layout: { kind: "split", axis: "x", weights: [1e308, 1e308], children: [LEAF, LEAF] } })).toEqual([])
    expect(errs({ layout: { kind: "split", axis: "x", weights: [1, Infinity], children: [LEAF, LEAF] } })).not.toHaveLength(0)
    expect(errs({ dividerThickness: Number.NaN })).not.toHaveLength(0)
    expect(errs({ dividerThickness: Infinity })).not.toHaveLength(0)
    expect(errs({ dividerLowered: true, dividerHeight: Number.NaN })).not.toHaveLength(0)
  })
})
