import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { loftSections, roundedPrism, type Resolution, type Section } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BASEPLATE_BUILD,
  baseplateCellCentres,
  baseplateEnvelope,
  baseplateParamErrors,
  buildBaseplate,
  FIT_EPS,
  maxCellsFor,
  receiverSections,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import { DEFAULT_BIN, buildBin, foot } from "./bin"
import { DEFAULT_BASEPLATE_HEIGHT, DEFAULT_BASEPLATE_PROFILE_START } from "./conventions"

// Expected values are literals from the spec (section at each use), never imported from spec.ts.
// Test-engine epsilon, not a printing tolerance.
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

function make(patch: Partial<BaseplateBuild> = {}): Manifold {
  const m = buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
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
const openings = (ls: Loop[]) =>
  ls.filter((l) => l.area < 0).sort((a, b) => a.centre[0] - b.centre[0] || a.centre[1] - b.centre[1])

/** w·d − (4 − π)·r² */
const roundedArea = (w: number, d: number, r: number) => w * d - (4 - Math.PI) * r * r

describe("conventions", () => {
  it("frame height 5 = profile start 0.35 + 4.65", () => {
    expect(DEFAULT_BASEPLATE_PROFILE_START).toBe(0.35)
    expect(DEFAULT_BASEPLATE_HEIGHT).toBe(5)
    expect(baseplateEnvelope(DEFAULT_BASEPLATE_BUILD).z).toBeCloseTo(DEFAULT_BASEPLATE_HEIGHT, 9)
    expect(JSON.parse(JSON.stringify(DEFAULT_BASEPLATE_BUILD))).toEqual(DEFAULT_BASEPLATE_BUILD)
  })
})

describe("frame baseplate", () => {
  it("1×1: 42 × 42 × 5, R4 outer corners, one through opening", () => {
    const m = make({ cellsX: 1, cellsY: 1 })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(1)
    const { min, max } = m.boundingBox()
    expect(max[0] - min[0]).toBeCloseTo(42, 6)
    expect(max[1] - min[1]).toBeCloseTo(42, 6)
    expect(min[2]).toBeCloseTo(0, 6)
    expect(max[2]).toBeCloseTo(5, 6)
    const [outer] = outerLoops(loops(m.slice(2)))
    expect(outer.area).toBeCloseTo(roundedArea(42, 42, 4), 1)
  })

  it("n×m: envelope 42n × 42m, genus = number of cells", () => {
    const m = make({ cellsX: 3, cellsY: 2 })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(6)
    const { min, max } = m.boundingBox()
    expect(max[0] - min[0]).toBeCloseTo(126, 6)
    expect(max[1] - min[1]).toBeCloseTo(84, 6)
    expect(max[2]).toBeCloseTo(5, 6)
    const [outer] = outerLoops(loops(m.slice(2)))
    expect(outer.area).toBeCloseTo(roundedArea(126, 84, 4), 1)
  })

  it("receiver insets follow 0.7 @45°, 1.8 vertical, 2.15 @45° from z = 0.35", () => {
    const m = make({ cellsX: 2, cellsY: 2 })
    const cases: [number, number][] = [
      [0.35 + EPS, 2.85 - EPS],
      [0.7, 2.85 - 0.35],
      [1.05 + EPS, 2.15],
      [1.95, 2.15],
      [2.85 - EPS, 2.15],
      [3.9, 2.15 - 1.05],
      [5 - EPS, EPS],
    ]
    for (const [z, inset] of cases) {
      const ops = openings(loops(m.slice(z)))
      expect(ops).toHaveLength(4)
      for (const o of ops) {
        expect(o.width).toBeCloseTo(42 - 2 * inset, 3)
        expect(o.depth).toBeCloseTo(42 - 2 * inset, 3)
      }
    }
    // 4 − 2.15 = 1.85 (offset rule).
    const [o] = openings(loops(m.slice(1.95)))
    expect(-o.area).toBeCloseTo(roundedArea(37.7, 37.7, 1.85), 1)
  })

  it("is open at the bottom: one 36.3 opening per cell on the 42 mm pitch", () => {
    const m = make({ cellsX: 3, cellsY: 2 })
    const ops = openings(loops(m.slice(0.1)))
    expect(ops).toHaveLength(6)
    for (const o of ops) {
      expect(o.width).toBeCloseTo(36.3, 6)
      expect(o.depth).toBeCloseTo(36.3, 6)
      expect(-o.area).toBeCloseTo(roundedArea(36.3, 36.3, 1.15), 1)
    }
    const xs = [...new Set(ops.map((o) => +o.centre[0].toFixed(6)))].sort((a, b) => a - b)
    const ys = [...new Set(ops.map((o) => +o.centre[1].toFixed(6)))].sort((a, b) => a - b)
    expect(xs).toEqual([-42, 0, 42])
    expect(ys).toEqual([-21, 21])
    expect(xs[1] - xs[0]).toBeCloseTo(42, 6) // spec: 42 mm cells
  })

  it("cells meet in knife-edge ridges at the top", () => {
    const m = make({ cellsX: 2, cellsY: 1 })
    const ops = openings(loops(m.slice(5 - EPS)))
    expect(ops).toHaveLength(2)
    expect(ops[1].centre[0] - ops[0].centre[0] - ops[0].width).toBeCloseTo(2 * EPS, 4)
  })
})

describe("fit to a drawer", () => {
  it("pads the plate out to the fit size, centred by default", () => {
    const m = make({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100 })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(6)
    const { min, max } = m.boundingBox()
    expect(max[0] - min[0]).toBeCloseTo(150, 6)
    expect(max[1] - min[1]).toBeCloseTo(100, 6)
    const [outer] = outerLoops(loops(m.slice(2)))
    expect(outer.area).toBeCloseTo(roundedArea(150, 100, 4), 1)
    const top = outerLoops(loops(m.slice(5 - EPS)))
    expect(top).toHaveLength(1)
    expect(top[0].width).toBeCloseTo(150, 6)
    expect(top[0].depth).toBeCloseTo(100, 6)
    const xs = openings(loops(m.slice(0.1))).map((o) => o.centre[0])
    expect(Math.min(...xs)).toBeCloseTo(-42, 6)
    expect(Math.max(...xs)).toBeCloseTo(42, 6)
  })

  it("aligns the grid to start / end per axis", () => {
    const p = { cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100 }
    const centres = (patch: Partial<BaseplateBuild>) => {
      const ops = openings(loops(make({ ...p, ...patch }).slice(0.1)))
      return {
        x: [Math.min(...ops.map((o) => o.centre[0])), Math.max(...ops.map((o) => o.centre[0]))],
        y: [Math.min(...ops.map((o) => o.centre[1])), Math.max(...ops.map((o) => o.centre[1]))],
      }
    }
    const a = centres({ alignX: "start", alignY: "end" })
    expect(a.x[0]).toBeCloseTo(-75 + 21, 6) // first cell touches −X edge
    expect(a.y[1]).toBeCloseTo(50 - 21, 6) // last cell touches +Y edge
    const b = centres({ alignX: "end", alignY: "start" })
    expect(b.x[1]).toBeCloseTo(75 - 21, 6)
    expect(b.y[0]).toBeCloseTo(-50 + 21, 6)
    expect(a.x[1] - a.x[0]).toBeCloseTo(84, 6)
  })

  it("pads one axis only", () => {
    const env = baseplateEnvelope({ ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, fitWidth: 100 })
    expect(env.x).toBe(100)
    expect(env.y).toBe(84)
    const m = make({ cellsX: 2, fitWidth: 100, alignX: "end" })
    expect(m.status()).toBe("NoError")
    expect(baseplateCellCentres({ ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, fitWidth: 100, alignX: "end" })[0][0]).toBeCloseTo(
      50 - 42 - 21,
      9
    )
  })

  it("validates the fit size and suggests the max cell count", () => {
    const errs = (patch: Partial<BaseplateBuild>) => baseplateParamErrors({ ...DEFAULT_BASEPLATE_BUILD, ...patch }).map((m) => messageText(m))
    expect(errs({})).toEqual([])
    expect(errs({ cellsX: 3, fitWidth: 125.9 })).toHaveLength(1)
    expect(errs({ cellsX: 3, fitWidth: 126 })).toEqual([])
    expect(errs({ cellsY: 2, fitDepth: 50 })[0]).toMatch(/máximo 1/)
    expect(errs({ cellsX: 0 })).not.toHaveLength(0)
    expect(errs({ profileStart: -0.1 })).not.toHaveLength(0)
    // Alignment only matters with a drawer fit on that axis.
    expect(errs({ alignX: "middle" as never, fitWidth: 200 })).not.toHaveLength(0)
    expect(errs({ alignX: "middle" as never })).toEqual([])
    expect(maxCellsFor(0)).toBe(0)
    expect(maxCellsFor(41.9)).toBe(0)
    expect(maxCellsFor(84)).toBe(2)
    expect(maxCellsFor(83.99999999999)).toBe(2)
    expect(maxCellsFor(500)).toBe(11)
  })
})

describe("bin foot in the receiver", () => {
  function at(sections: readonly Section[], z: number) {
    for (let i = 0; i < sections.length - 1; i++) {
      const a = sections[i]
      const b = sections[i + 1]
      if (z >= a.z && z <= b.z) {
        const t = b.z === a.z ? 0 : (z - a.z) / (b.z - a.z)
        return { width: a.width + t * (b.width - a.width), radius: a.radius + t * (b.radius - a.radius) }
      }
    }
    throw new Error(`z ${z} outside sections`)
  }
  const diagonal = (w: number, r: number) => (w / 2 - r) * Math.SQRT2 + r

  // spec: 35.6/R0.8 → 37.2/R1.6 (0.8, 2.6) → 41.5/R3.75 (4.75).
  const FOOT: Section[] = [
    { z: 0, width: 35.6, depth: 35.6, radius: 0.8 },
    { z: 0.8, width: 37.2, depth: 37.2, radius: 1.6 },
    { z: 2.6, width: 37.2, depth: 37.2, radius: 1.6 },
    { z: 4.75, width: 41.5, depth: 41.5, radius: 3.75 },
  ]
  // spec from z = 0.35 (convention): inset 2.85 → 2.15 (0.7 @45°) → 2.15 (1.8 vertical) → 0 (2.15 @45°) from the
  // 42 mm R4 cell; radii 4 − inset (offset rule).
  const RECEIVER: Section[] = [
    { z: 0, width: 36.3, depth: 36.3, radius: 1.15 },
    { z: 0.35, width: 36.3, depth: 36.3, radius: 1.15 },
    { z: 1.05, width: 37.7, depth: 37.7, radius: 1.85 },
    { z: 2.85, width: 37.7, depth: 37.7, radius: 1.85 },
    { z: 5, width: 42, depth: 42, radius: 4 },
  ]

  it("receiverSections matches the published profile", () => {
    const got = receiverSections(0.35)
    expect(got).toHaveLength(RECEIVER.length)
    got.forEach((g, i) => {
      for (const k of ["z", "width", "depth", "radius"] as const) expect(g[k]).toBeCloseTo(RECEIVER[i][k], 9)
    })
  })

  function minClearance(seat: number) {
    const foot = FOOT.map((s) => ({ ...s, z: s.z + seat }))
    const recv = RECEIVER
    const z0 = Math.max(seat, 0)
    const z1 = Math.min(seat + 4.75, 5)
    let side = Infinity
    let diag = Infinity
    const zs = [...foot.map((s) => s.z), ...recv.map((s) => s.z)].filter((z) => z >= z0 && z <= z1)
    for (let i = 0; i <= 2000; i++) zs.push(z0 + ((z1 - z0) * i) / 2000)
    for (const z of zs) {
      const f = at(foot, z)
      const r = at(recv, z)
      side = Math.min(side, (r.width - f.width) / 2)
      diag = Math.min(diag, diagonal(r.width, r.radius) - diagonal(f.width, f.radius))
    }
    return { side, diag }
  }

  function overlapVolume(seat: number) {
    const plate = make({ cellsX: 1, cellsY: 1 })
    const f = foot(wasm, EXPORT_RESOLUTION)
    const seated = f.translate([0, 0, seat])
    const both = plate.intersect(seated)
    const v = both.volume()
    for (const m of [f, seated, both]) m.delete()
    return v
  }

  // The spec leaves vertical seating undocumented: assume the foot bottom at the profile start, z = 0.35.
  it("clears the receiver at every level with the foot bottom at z = 0.35", () => {
    const { side, diag } = minClearance(0.35)
    expect(side).toBeGreaterThanOrEqual(0)
    expect(diag).toBeGreaterThanOrEqual(0)
    expect(side).toBeCloseTo(0.25, 9)
    expect(overlapVolume(0.35)).toBeLessThan(1e-6)
  })

  // Both 45° faces of the foot coincide with the receiver's at foot bottom z = 0: clearance 0 there, negative lower.
  it("seatedFootZOnBaseplate: z = 0 by default, profile start − 0.35 above that", () => {
    expect(seatedFootZOnBaseplate()).toBeCloseTo(0, 9)
    expect(seatedFootZOnBaseplate({ profileStart: 1 })).toBeCloseTo(0.65, 6)
    expect(seatedFootZOnBaseplate({ profileStart: 0 })).toBe(0) // drawer floor
  })

  it("comes to rest on the 45° faces with the foot bottom at z = 0", () => {
    const rest = minClearance(0)
    expect(rest.side).toBeCloseTo(0, 9)
    expect(rest.diag).toBeCloseTo(0, 9)
    expect(overlapVolume(0)).toBeLessThan(1e-3)
    expect(minClearance(-0.05).side).toBeLessThan(0)
    expect(overlapVolume(-0.05)).toBeGreaterThan(1)
  })
})

describe("cutter capped at the top vs flared above it", () => {
  // Reference: each cell cutter flared 1 mm above the top so neighbours overlap; production stops at the top (faster).
  function flared(p: BaseplateBuild, res: Resolution): Manifold {
    const { Manifold } = wasm
    const env = baseplateEnvelope(p)
    const body = roundedPrism(wasm, env.x, env.y, 4, 0, env.z, res)
    const s = receiverSections(p.profileStart)
    const last = s[s.length - 1]
    const one = loftSections(
      wasm,
      [{ ...s[0], z: -1 }, ...s, { z: last.z + 1, width: last.width + 2, depth: last.depth + 2, radius: last.radius + 1 }],
      res
    )
    const cutters = baseplateCellCentres(p).map(([x, y]) => one.translate([x, y, 0]))
    const cut = Manifold.union(cutters)
    const out = body.subtract(cut)
    for (const m of [one, ...cutters, cut, body]) m.delete()
    return out
  }

  const cases: Partial<BaseplateBuild>[] = [
    { cellsX: 1, cellsY: 1 },
    { cellsX: 3, cellsY: 2 },
    { cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100, alignX: "start", alignY: "start" },
    { cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100, alignX: "end", alignY: "end" },
    { cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100, alignX: "start", alignY: "end" },
    { cellsX: 2, cellsY: 2, fitWidth: 100, alignX: "center" },
    { cellsX: 2, cellsY: 1, profileStart: 0 },
  ]
  // Other alignments at export are `deep`.
  for (const [name, res, chosen, tags] of [
    ["same solid at preview resolution, all alignments", PREVIEW_RESOLUTION, cases, []],
    ["same solid at export resolution, 3 × 2 padded, start / end", EXPORT_RESOLUTION, [cases[4]], []],
    ["deep: same solid at export resolution, the other alignments", EXPORT_RESOLUTION, cases.filter((_, i) => i !== 4), ["deep"]],
  ] as const) {
    it(name, { tags: [...tags] }, () => {
      for (const c of chosen) {
        const p = { ...DEFAULT_BASEPLATE_BUILD, ...c }
        const a = own(buildBaseplate(wasm, p, res))
        const b = own(flared(p, res))
        expect(a.status()).toBe("NoError")
        expect(a.genus()).toBe(p.cellsX * p.cellsY)
        expect(a.genus()).toBe(b.genus())
        expect(Math.abs(a.volume() - b.volume())).toBeLessThan(1e-6)
        const ab = a.subtract(b)
        const ba = b.subtract(a)
        expect(ab.volume() + ba.volume()).toBeLessThan(1e-6)
        ab.delete()
        ba.delete()
        const top = baseplateEnvelope(p).z
        const oa = openings(loops(a.slice(top - EPS)))
        const ob = openings(loops(b.slice(top - EPS)))
        expect(oa).toHaveLength(p.cellsX * p.cellsY)
        expect(oa.length).toBe(ob.length)
        oa.forEach((o, i) => {
          expect(o.width).toBeCloseTo(ob[i].width, 6)
          expect(o.centre[0]).toBeCloseTo(ob[i].centre[0], 6)
          expect(o.centre[1]).toBeCloseTo(ob[i].centre[1], 6)
        })
      }
    })
  }
})

describe("receiver at other profile starts (spec segments)", () => {
  // Segments 0.7 @45° / 1.8 / 2.15 @45° from s: openings 36.3 at and below s, 37.7 vertical, 42 at s + 4.65.
  const widthsAt = (s: number, cases: [number, number][]) => {
    const m = make({ cellsX: 1, cellsY: 1, profileStart: s })
    expect(m.status()).toBe("NoError")
    expect(m.boundingBox().max[2]).toBeCloseTo(s + 4.65, 6)
    for (const [z, w] of cases) {
      const [o] = openings(loops(m.slice(z)))
      expect(o.width).toBeCloseTo(w, 3)
      expect(o.depth).toBeCloseTo(w, 3)
    }
  }

  it("profile start 0: no straight part, top at 4.65", () => {
    widthsAt(0, [
      [EPS, 36.3 + 2 * EPS],
      [0.35, 37.0],
      [0.7 + EPS, 37.7],
      [2.5 - EPS, 37.7],
      [3.5, 39.7],
      [4.65 - EPS, 42 - 2 * EPS],
    ])
  })

  it("profile start 1: straight 36.3 opening up to z = 1, top at 5.65", () => {
    widthsAt(1, [
      [0.1, 36.3],
      [1 - EPS, 36.3],
      [1 + EPS, 36.3 + 2 * EPS],
      [1.7 + EPS, 37.7],
      [3.5 - EPS, 37.7],
      [5.65 - EPS, 42 - 2 * EPS],
    ])
  })
})

describe("orientation (invariant under 90° rotation)", () => {
  // No canonical fixtures exist: this checks X/Y symmetry, not conformance.
  it("receivers are square on a non-square plate", () => {
    const m = make({ cellsX: 3, cellsY: 2 })
    for (const z of [0.1, 0.7, 2, 4]) {
      for (const o of openings(loops(m.slice(z)))) expect(o.width).toBeCloseTo(o.depth, 6)
    }
  })

  it("a 3×2 plate rotated 90° equals a 2×3 plate", () => {
    const a = own(make({ cellsX: 3, cellsY: 2 }).rotate([0, 0, 90]))
    const b = make({ cellsX: 2, cellsY: 3 })
    expect(a.volume()).toBeCloseTo(b.volume(), 3)
    for (const z of [0.1, 2, 4.5]) {
      const oa = openings(loops(a.slice(z)))
      const ob = openings(loops(b.slice(z)))
      expect(oa.length).toBe(6)
      oa.forEach((o, i) => {
        expect(o.width).toBeCloseTo(ob[i].width, 6)
        expect(o.centre[0]).toBeCloseTo(ob[i].centre[0], 6)
        expect(o.centre[1]).toBeCloseTo(ob[i].centre[1], 6)
      })
    }
  })

  // A multi-cell bin's underside (4.75 above the foot bottom) bridges the ridges, which reach the plate top (5):
  // it rests with the foot bottom at 0.25, not on the chamfers at 0.
  it("a 2×1 bin seats the same way unrotated on 2×1 and rotated 90° on 1×2", () => {
    expect(seatedFootZOnBaseplate(DEFAULT_BASEPLATE_BUILD, { cellsX: 1, cellsY: 1 })).toBeCloseTo(0, 9)
    expect(seatedFootZOnBaseplate(DEFAULT_BASEPLATE_BUILD, { cellsX: 2, cellsY: 1 })).toBeCloseTo(0.25, 9)
    expect(seatedFootZOnBaseplate(DEFAULT_BASEPLATE_BUILD, { cellsX: 1, cellsY: 2 })).toBeCloseTo(0.25, 9)
    const seat = seatedFootZOnBaseplate(DEFAULT_BASEPLATE_BUILD, { cellsX: 2, cellsY: 1 })
    const bin = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 2, cellsY: 1 }, EXPORT_RESOLUTION))
    const cases: [Manifold, Manifold][] = [
      [bin, make({ cellsX: 2, cellsY: 1 })],
      [own(bin.rotate([0, 0, 90])), make({ cellsX: 1, cellsY: 2 })],
    ]
    for (const [b, plate] of cases) {
      const at = (z: number) => {
        const placed = b.translate([0, 0, z])
        const both = plate.intersect(placed)
        const v = both.volume()
        placed.delete()
        both.delete()
        return v
      }
      expect(at(seat)).toBeLessThan(1e-3)
      expect(at(seat - 0.05)).toBeGreaterThan(0.1) // ridge tips only
      expect(at(0)).toBeGreaterThan(1)
    }
  })
})

describe("fit boundary", () => {
  // FIT_EPS is floating-point handling, not a printing tolerance: suggestion and validation must agree at the boundary.
  it("maxCellsFor and validation agree around 42·n", () => {
    const errs = (fitWidth: number) => baseplateParamErrors({ ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, fitWidth })
    for (const fit of [84, 83.99999999, 84 - FIT_EPS / 2, 83.99, 84 - 2 * FIT_EPS]) {
      const fits = maxCellsFor(fit) >= 2
      expect(errs(fit).length === 0).toBe(fits)
    }
    expect(baseplateEnvelope({ ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, fitWidth: 83.99999999 }).x).toBe(84)
  })
})
