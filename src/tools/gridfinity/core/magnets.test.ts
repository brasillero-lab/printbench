import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { loftSections } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BASEPLATE_BUILD,
  buildBaseplate,
  baseplateParamErrors as baseplateParamErrorsMessages,
  lightSaving,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import {
  DEFAULT_BIN,
  binBottomText,
  binHoleSites,
  binParamErrors as binParamMessages,
  buildBin,
  footCentres,
  litePocketSections,
  openSpaceSolids,
  sideDirection,
  type BinParams,
} from "./bin"
import { loadAllFonts } from "@/shared/text/fonts"
import { ribPoints } from "./magnets"
import { buildBinParts } from "./vase"

const baseplateParamErrors = (...args: Parameters<typeof baseplateParamErrorsMessages>) => baseplateParamErrorsMessages(...args).map((m) => messageText(m))

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Spec: Ø6.5 magnet hole, Ø3 screw hole, centres (±13, ±13); magnet Ø6 × 2. Spec: foot 35.6 (R0.8) at 0,
// 37.2 from 0.8 to 2.6, 41.5 at 4.75. Variants: crush ribs Ø5.9 across the tips, 8 ribs;
// chamfer +0.8 radius at 45°; side pocket Ø5.86 × 1.9, two 0.2 layers up, slot to the cell edge,
// poke Ø2.5 from 2.53 to 6.93.
const HOLE_R = 6.5 / 2
const RIB_TIP_R = 5.9 / 2
const MAGNET_R = 6 / 2
const MAGNET_H = 2
const CHAMFER = 0.8
const REFINED_R = 5.86 / 2
const REFINED_H = 1.9
const REFINED_FLOOR = 0.4
const MIN_WALL = 0.9

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends Manifold>(m: T): T => {
  owned.push(m)
  return m
}
const bin = (patch: Partial<BinParams>, res = EXPORT_RESOLUTION) =>
  own(
    buildBin(
      wasm,
      { ...DEFAULT_BIN, cellsX: 1, holes: "magnet", ...patch },
      res
    )
  )

function loops(m: Manifold, z: number): { area: number; pts: Vec2[] }[] {
  const cs = m.slice(z)
  const out = cs.toPolygons().map((pts) => {
    let a = 0
    pts.forEach(([x, y], i) => {
      const [nx, ny] = pts[(i + 1) % pts.length]
      a += (x * ny - nx * y) / 2
    })
    return { area: a, pts: pts as Vec2[] }
  })
  cs.delete()
  return out
}
function holeAt(m: Manifold, z: number, c: Vec2) {
  const inside = (pts: Vec2[]) => {
    let w = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]
      const [xj, yj] = pts[j]
      if (
        yi > c[1] !== yj > c[1] &&
        c[0] < ((xj - xi) * (c[1] - yi)) / (yj - yi) + xi
      )
        w = !w
    }
    return w
  }
  return loops(m, z).find((l) => l.area < 0 && inside(l.pts))
}
const radii = (pts: Vec2[], c: Vec2) =>
  pts.map(([x, y]) => Math.hypot(x - c[0], y - c[1]))
function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)
    )
  )
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
function expectSound(m: Manifold) {
  expect(m.status()).toBe("NoError")
  const pieces = m.decompose()
  expect(pieces).toHaveLength(1)
  for (const q of pieces) q.delete()
  const { mesh, warning } = exportMesh(m, wasm, "operations")
  expect(isClosedManifold(mesh)).toBe(true)
  expect(warning).toBeUndefined()
}
const magnet = (r: number, h: number, x: number, y: number, z0: number) =>
  own(own(wasm.Manifold.cylinder(h, r, r, 128)).translate([x, y, z0]))
const overlap = (a: Manifold, b: Manifold) => {
  const i = a.intersect(b)
  const v = i.volume()
  i.delete()
  return v
}

describe("crush ribs", () => {
  it("the outline runs between Ø6.5 and Ø5.9 with 8 tips, off the axes and diagonals", () => {
    const pts = ribPoints(6.5, 5.9, 8, 120)
    const r = radii(pts, [0, 0])
    expect(Math.min(...r)).toBeCloseTo(RIB_TIP_R, 9)
    expect(Math.max(...r)).toBeCloseTo(HOLE_R, 9)
    const tips = pts
      .filter((_, i) => Math.abs(r[i] - RIB_TIP_R) < 1e-9)
      .map(([x, y]) => (Math.atan2(y, x) * 180) / Math.PI)
    expect(tips).toHaveLength(8)
    for (const a of tips)
      expect(Math.abs((((a % 45) + 45) % 45) - 22.5)).toBeLessThan(1e-6)
  })

  it("on the real solid: tips at Ø5.9, valleys at Ø6.5, centred on (±13, ±13)", () => {
    const m = bin({ magnetStyle: "ribs" })
    expectSound(m)
    for (const c of [
      [13, 13],
      [-13, 13],
      [-13, -13],
      [13, -13],
    ] as Vec2[]) {
      const r = radii(holeAt(m, 1.2, c)!.pts, c)
      expect(Math.min(...r)).toBeCloseTo(RIB_TIP_R, 6)
      expect(Math.max(...r)).toBeCloseTo(HOLE_R, 6)
    }
  })

  it("a Ø6 × 2 magnet meets the ribs with 0.05 radial interference; a Ø5.9 one is free", () => {
    const m = bin({ magnetStyle: "ribs" })
    const seat = 0.2
    expect(
      overlap(m, magnet(MAGNET_R, MAGNET_H, 13, 13, seat))
    ).toBeGreaterThan(0.01)
    expect(
      overlap(m, magnet(RIB_TIP_R - 1e-4, MAGNET_H, 13, 13, seat))
    ).toBeLessThan(1e-6)
    expect(
      overlap(m, magnet(RIB_TIP_R + 0.005, MAGNET_H, 13, 13, seat))
    ).toBeGreaterThan(0)
    expect(MAGNET_R - RIB_TIP_R).toBeCloseTo(0.05, 9)
    // 0.25 radial clearance (spec)
    expect(
      overlap(bin({}), magnet(MAGNET_R, MAGNET_H, 13, 13, seat))
    ).toBeLessThan(1e-6)
  })

  it("the bridging strip of a supportless magnet+screw hole never cuts the ribs", () => {
    const m = bin({
      holes: "magnet+screw",
      magnetStyle: "ribs",
      supportlessHoles: true,
    })
    expectSound(m)
    const r = radii(holeAt(m, 2.4 - 0.25, [13, 13])!.pts, [13, 13])
    expect(Math.min(...r)).toBeCloseTo(RIB_TIP_R, 6)
  })

  it("combines with the release slot, the lite floor and vase feet", () => {
    for (const patch of [
      { magnetStyle: "ribs", magnetRelease: "outer" },
      {
        magnetStyle: "ribs",
        floorStyle: "lite",
        magnetRelease: "inner",
        magnetChamfer: CHAMFER,
      },
    ] as Partial<BinParams>[]) {
      expect(
        binParamErrors({ ...DEFAULT_BIN, cellsX: 1, holes: "magnet", ...patch })
      ).toEqual([])
      expectSound(bin(patch))
    }
    const parts = buildBinParts(
      wasm,
      { ...DEFAULT_BIN, vaseMode: true, holes: "magnet", magnetStyle: "ribs" },
      EXPORT_RESOLUTION
    )
    for (const q of parts) own(q.solid)
    const r = radii(holeAt(parts[1].solid, 1.2, [-34, 13])!.pts, [-34, 13])
    expect(Math.min(...r)).toBeCloseTo(RIB_TIP_R, 6)
  })

  it("validation: tips inside the hole, 3 to 30 ribs", () => {
    const e = (patch: Partial<BinParams>) =>
      binParamErrors({
        ...DEFAULT_BIN,
        holes: "magnet",
        magnetStyle: "ribs",
        ...patch,
      })
    expect(e({ magnetRibDiameter: 6.5 }).join()).toMatch(/pontas das nervuras/)
    expect(e({ magnetRibCount: 2 }).join()).toMatch(
      /nervuras deve ser um inteiro/
    )
    expect(e({ magnetRibCount: 8.5 }).join()).toMatch(
      /nervuras deve ser um inteiro/
    )
    expect(e({})).toEqual([])
  })
})

describe("entry chamfer (+0.8 at 45°)", () => {
  it("the opening is Ø6.5 + 2 × 0.8 at the bottom and reaches Ø6.5 at z = 0.8", () => {
    const m = bin({ magnetChamfer: CHAMFER })
    expectSound(m)
    const at = (z: number) =>
      Math.max(...radii(holeAt(m, z, [13, 13])!.pts, [13, 13]))
    expect(at(0.001)).toBeCloseTo(HOLE_R + CHAMFER - 0.001, 3)
    expect(at(0.4)).toBeCloseTo(HOLE_R + CHAMFER - 0.4, 3)
    expect(at(1.2)).toBeCloseTo(HOLE_R, 6)
    const ribs = bin({ magnetStyle: "ribs", magnetChamfer: CHAMFER })
    expect(
      Math.min(...radii(holeAt(ribs, 1.2, [13, 13])!.pts, [13, 13]))
    ).toBeCloseTo(RIB_TIP_R, 6)
  })

  it("a screw-only hole gets it around Ø3", () => {
    const m = bin({ holes: "screw", magnetChamfer: CHAMFER })
    expect(
      Math.max(...radii(holeAt(m, 0.001, [13, 13])!.pts, [13, 13]))
    ).toBeCloseTo(1.5 + CHAMFER - 0.001, 3)
  })

  it("the footprint check counts the chamfer (it opens on the foot bottom)", () => {
    // spec: 4.8 from the hole centre to the bottom edge; 3.25 + 1.6 > 4.8
    expect(
      binParamErrors({
        ...DEFAULT_BIN,
        holes: "magnet",
        magnetChamfer: 1.6,
      }).join()
    ).toMatch(/face de baixo do pé/)
    expect(
      binParamErrors({
        ...DEFAULT_BIN,
        holes: "magnet",
        magnetChamfer: -0.1,
      }).join()
    ).toMatch(/chanfro/)
    expect(
      binParamErrors({
        ...DEFAULT_BIN,
        holes: "magnet",
        footDivision: 2,
        cellsX: 1.5,
        magnetChamfer: CHAMFER,
      })
    ).toEqual([])
  })
})

describe("side-inserted press-fit pocket", () => {
  const refined = (patch: Partial<BinParams> = {}, res = EXPORT_RESOLUTION) =>
    bin({ magnetStyle: "refined", ...patch }, res)
  const mid = REFINED_FLOOR + REFINED_H / 2

  it("1×1: rotating pattern, every slot leaving the bin: +X at (+, +), +Y at (−, +), −X at (−, −), −Y at (+, −)", () => {
    const p = {
      ...DEFAULT_BIN,
      cellsX: 1,
      holes: "magnet" as const,
      magnetStyle: "refined" as const,
    }
    expect(
      binHoleSites(p).map((s) => [s.x, s.y, ...sideDirection(p, s)!])
    ).toEqual([
      [-13, -13, -1, 0],
      [-13, 13, 0, 1],
      [13, -13, 0, -1],
      [13, 13, 1, 0],
    ])
  })

  it("slices: poke-through only below the pocket, Ø5.86 pocket open to the side, solid above", () => {
    const m = refined()
    expectSound(m)
    // poke from 13 − 2.53 to 13 − 6.93 − 1.25 on y = 13, 2.5 wide
    const poke = holeAt(m, 0.2, [13 - 4.73, 13])!
    const xs = poke.pts.map((q) => q[0])
    const ys = poke.pts.map((q) => q[1])
    expect(Math.max(...xs)).toBeCloseTo(13 - 2.53, 6)
    expect(Math.min(...xs)).toBeCloseTo(13 - 6.93 - 1.25, 3)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2.5, 3)
    expect(holeAt(m, 0.2, [13, 13])).toBeUndefined()
    expect(holeAt(m, mid, [13, 13])).toBeUndefined()
    const outer = loops(m, mid).find((l) => l.area > 0)!
    const near = outer.pts.filter(
      ([x, y]) =>
        x > 13 - REFINED_R - 1e-6 &&
        x < 20 &&
        Math.abs(y - 13) <= REFINED_R + 1e-6
    )
    expect(Math.min(...near.map((q) => q[0]))).toBeCloseTo(13 - REFINED_R, 3)
    expect(
      Math.max(...near.map((q) => q[1])) - Math.min(...near.map((q) => q[1]))
    ).toBeCloseTo(2 * REFINED_R, 6)
    const plain = own(
      buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1 }, EXPORT_RESOLUTION)
    )
    for (const z of [REFINED_FLOOR + REFINED_H + 0.05, 2.6, 3.5]) {
      const a = loops(m, z)
      expect(a.filter((l) => l.area < 0)).toHaveLength(0)
      expect(a.reduce((s, l) => s + l.area, 0)).toBeCloseTo(
        loops(plain, z).reduce((s, l) => s + l.area, 0),
        6
      )
    }
  })

  it("the magnet path: a Ø5.86 × 1.9 disc slides in from outside free; the Ø6 × 2 magnet is squeezed (0.07 radial, 0.1 axial)", () => {
    const m = refined()
    // The pocket is a 120-gon inscribed in Ø5.86, so the free disc is its inscribed circle.
    const free = REFINED_R * Math.cos(Math.PI / 120) - 1e-4
    for (let d = 16; d >= 0; d -= 0.5) {
      expect(
        overlap(
          m,
          magnet(free, REFINED_H - 2e-4, 13 + d, 13, REFINED_FLOOR + 1e-4)
        )
      ).toBeLessThan(1e-6)
    }
    expect(
      overlap(m, magnet(MAGNET_R, MAGNET_H, 13, 13, REFINED_FLOOR - 0.05))
    ).toBeGreaterThan(0.5)
    expect(MAGNET_R - REFINED_R).toBeCloseTo(0.07, 9)
  })

  it("the pocket keeps the minimum wall (0.9) to the foot faces on the real solid, the slot side aside", () => {
    // at the 0.4 floor the face is 4.8 + 0.4 from the hole centre
    const d = 2 * (4.8 + REFINED_FLOOR - MIN_WALL) - 0.1
    const p = {
      ...DEFAULT_BIN,
      cellsX: 1,
      holes: "magnet" as const,
      magnetStyle: "refined" as const,
      refinedDiameter: d,
    }
    expect(binParamErrors(p)).toEqual([])
    expect(binParamErrors({ ...p, refinedDiameter: d + 0.3 }).join()).toMatch(
      /menos de 0,9 mm da face do pé/
    )
    const m = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    const outer = loops(m, REFINED_FLOOR + 0.01).find((l) => l.area > 0)!.pts
    const c: Vec2 = [13, 13]
    const pocketPts = outer.filter(
      ([x, y]) => Math.abs(Math.hypot(x - c[0], y - c[1]) - d / 2) < 0.02
    )
    const onFace = ([x, y]: Vec2) =>
      Math.hypot(x - c[0], y - c[1]) > d / 2 + 0.1 &&
      !(x > 13 && Math.abs(y - 13) < d / 2 + 0.2)
    expect(pocketPts.length).toBeGreaterThan(10)
    let best = Infinity
    outer.forEach((q0, i) => {
      const q1 = outer[(i + 1) % outer.length]
      if (!onFace(q0) || !onFace(q1)) return
      for (const q of pocketPts) best = Math.min(best, segDist(q, q0, q1))
    })
    expect(best).toBeGreaterThanOrEqual(MIN_WALL - 0.01)
  })

  it("lite floor: sealed from the cavity (filling the open space gives the solid-floor bin)", () => {
    const lite = {
      ...DEFAULT_BIN,
      cellsX: 1,
      holes: "magnet" as const,
      magnetStyle: "refined" as const,
      floorStyle: "lite" as const,
    }
    const solid = { ...lite, floorStyle: "solid" as const }
    const a = own(buildBin(wasm, lite, EXPORT_RESOLUTION))
    const b = own(buildBin(wasm, solid, EXPORT_RESOLUTION))
    expectSound(a)
    const fills = openSpaceSolids(wasm, lite, EXPORT_RESOLUTION).map(own)
    const pocket = own(
      loftSections(wasm, litePocketSections(lite), EXPORT_RESOLUTION)
    )
    for (const [x, y] of footCentres(lite))
      fills.push(own(pocket.translate([x, y, 0])))
    fills.push(...openSpaceSolids(wasm, solid, EXPORT_RESOLUTION).map(own))
    const fa = own(wasm.Manifold.union([a, ...fills]))
    const fb = own(wasm.Manifold.union([b, ...fills]))
    expect(own(fa.subtract(fb)).volume()).toBeLessThan(1e-4)
    expect(own(fb.subtract(fa)).volume()).toBeLessThan(1e-4)
  })

  it("2×1, half-grid and vase feet: every slot leaves the bin; 2×2 on every cell is refused", () => {
    expectSound(refined({ cellsX: 2 }))
    expectSound(refined({ cellsX: 1.5, footDivision: 2 }))
    expectSound(refined({ cellsX: 2 }, PREVIEW_RESOLUTION))
    const parts = buildBinParts(
      wasm,
      {
        ...DEFAULT_BIN,
        vaseMode: true,
        holes: "magnet",
        magnetStyle: "refined",
      },
      EXPORT_RESOLUTION
    )
    for (const q of parts) own(q.solid)
    expect(holeAt(parts[1].solid, mid, [-34, 13])).toBeUndefined()
    expect(loops(parts[1].solid, mid).filter((l) => l.area > 0)).toHaveLength(1)
    const all = binParamErrors({
      ...DEFAULT_BIN,
      cellsY: 2,
      holes: "magnet",
      magnetStyle: "refined",
    })
    expect(all.join()).toMatch(/4 furos não têm saída para a borda/)
    expect(
      binParamErrors({
        ...DEFAULT_BIN,
        cellsY: 2,
        holes: "magnet",
        magnetStyle: "refined",
        holeLayout: "corners",
      })
    ).toEqual([])
  })

  it("refusals: with a screw, with the release slot, a pocket past the foot's vertical section", () => {
    const e = (patch: Partial<BinParams>) =>
      binParamErrors({
        ...DEFAULT_BIN,
        holes: "magnet",
        magnetStyle: "refined",
        ...patch,
      }).join()
    expect(e({ holes: "magnet+screw" })).toMatch(/sem parafuso/)
    expect(e({ magnetRelease: "inner" })).toMatch(/desligue o alívio/)
    // Spec: the vertical section ends at 2.6; 0.4 + 2.3 = 2.7 would open the upper chamfer.
    expect(e({ refinedHeight: 2.3 })).toMatch(
      /trecho vertical do pé \(2,6 mm\)/
    )
    expect(e({ refinedHeight: 2.2 })).toBe("")
  })

  it("the bottom text is engraved clear of the pocket, slot and poke (0.9 margin, on the real solid)", async () => {
    await loadAllFonts()
    const p = {
      ...DEFAULT_BIN,
      cellsX: 1,
      holes: "magnet" as const,
      magnetStyle: "refined" as const,
      textFree: "M3",
    }
    const t = binBottomText(p)
    expect(t.pending).toBeFalsy()
    expect(t.errors).toEqual([])
    const m = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    // Poke 2.53 … 6.93, Ø2.5
    const caps = binHoleSites(p).flatMap((site) => {
      const [dx, dy] = sideDirection(p, site)!
      const at = (d: number): Vec2 => [site.x + dx * d, site.y + dy * d]
      return [
        { a: at(0), b: at(0), r: REFINED_R },
        { a: at(0), b: at(8), r: REFINED_R },
        { a: at(-2.53), b: at(-6.93), r: 1.25, poke: true },
      ]
    })
    // Engraving 0.3 deep.
    const holes = loops(m, 0.15).filter((l) => l.area < 0)
    const isPoke = (pts: Vec2[]) =>
      caps.some(
        (c) => c.poke && pts.every((q) => segDist(q, c.a, c.b) <= c.r + 1e-6)
      )
    const glyphs = holes.filter((l) => !isPoke(l.pts))
    expect(holes.length - glyphs.length).toBe(4)
    expect(glyphs.length).toBeGreaterThanOrEqual(2)
    let gap = Infinity
    for (const g of glyphs)
      for (const q of g.pts)
        for (const c of caps) gap = Math.min(gap, segDist(q, c.a, c.b) - c.r)
    expect(gap).toBeGreaterThanOrEqual(MIN_WALL - 1e-6)
  })
})

describe("Weighted plate: crush ribs and chamfer", () => {
  const F = 6.4 // Weighted floor
  const plate = (patch: Partial<BaseplateBuild>) =>
    own(
      buildBaseplate(
        wasm,
        {
          ...DEFAULT_BASEPLATE_BUILD,
          cellsX: 1,
          cellsY: 1,
          style: "weighted",
          magnetHoles: true,
          ...patch,
        },
        EXPORT_RESOLUTION
      )
    )

  it("ribs between Ø5.9 and Ø6.5 under the floor top, chamfer +0.8 at the top", () => {
    const m = plate({ magnetStyle: "ribs", magnetChamfer: CHAMFER })
    expectSound(m)
    const r = radii(holeAt(m, F - 1.2, [13, 13])!.pts, [13, 13])
    expect(Math.min(...r)).toBeCloseTo(RIB_TIP_R, 6)
    expect(Math.max(...r)).toBeCloseTo(HOLE_R, 6)
    expect(
      Math.max(...radii(holeAt(m, F - 0.001, [13, 13])!.pts, [13, 13]))
    ).toBeCloseTo(HOLE_R + CHAMFER - 0.001, 3)
  })

  it("a 1×1 bin still seats with no interference", () => {
    const p = {
      ...DEFAULT_BASEPLATE_BUILD,
      cellsX: 1,
      cellsY: 1,
      style: "weighted" as const,
      magnetHoles: true,
      magnetStyle: "ribs" as const,
      magnetChamfer: CHAMFER,
    }
    const m = plate(p)
    const b = own(
      own(
        buildBin(
          wasm,
          { ...DEFAULT_BIN, cellsX: 1, holes: "magnet", magnetStyle: "ribs" },
          EXPORT_RESOLUTION
        )
      ).translate([0, 0, seatedFootZOnBaseplate(p)])
    )
    expect(overlap(m, b)).toBeLessThan(1e-4)
  })

  it("lightweight: the material saving still matches the real volume difference", () => {
    const p = {
      ...DEFAULT_BASEPLATE_BUILD,
      cellsX: 2,
      cellsY: 1,
      style: "weighted" as const,
      magnetHoles: true,
      magnetStyle: "ribs" as const,
      magnetChamfer: CHAMFER,
    }
    const heavy = plate(p)
    const light = plate({ ...p, lightweight: true })
    expect(
      lightSaving(wasm, { ...p, lightweight: true }, EXPORT_RESOLUTION, [])
    ).toBeCloseTo(heavy.volume() - light.volume(), 2)
  })

  it("validation: side pockets are bin-only; ribs and chamfer limits", () => {
    const e = (patch: Partial<BaseplateBuild>) =>
      baseplateParamErrors({
        ...DEFAULT_BASEPLATE_BUILD,
        style: "weighted",
        magnetHoles: true,
        ...patch,
      }).join()
    expect(e({ magnetStyle: "refined" as never })).toMatch(
      /furo do ímã da base inválido/
    )
    expect(e({ magnetStyle: "ribs", magnetRibDiameter: 7 })).toMatch(
      /pontas das nervuras/
    )
    expect(e({ magnetChamfer: 2.4 })).toMatch(/menor que a profundidade/)
    expect(e({ magnetStyle: "ribs", magnetChamfer: CHAMFER })).toBe("")
  })
})

describe("captive magnet with side access", () => {
  // Pocket height magnet 2 + 0.1, floor 0.4 (two 0.2 layers).
  const CAPTIVE_H = 2 + 0.1
  const FLOOR = 0.4
  const captive = (patch: Partial<BinParams> = {}) =>
    bin({ magnetStyle: "captive", ...patch })
  const seat = FLOOR + (CAPTIVE_H - MAGNET_H) / 2

  it("slices: poke-through below, Ø6.5 pocket open to the side, the foot outline whole above 2.5", () => {
    const m = captive()
    expectSound(m)
    expect(holeAt(m, 0.2, [13, 13])).toBeUndefined()
    expect(holeAt(m, 0.2, [13 - 4.73, 13])).toBeDefined()
    const outer = loops(m, FLOOR + CAPTIVE_H / 2).find((l) => l.area > 0)!
    const near = outer.pts.filter(
      ([x, y]) =>
        x > 13 - HOLE_R - 1e-6 && x < 20 && Math.abs(y - 13) <= HOLE_R + 1e-6
    )
    expect(Math.min(...near.map((q) => q[0]))).toBeCloseTo(13 - HOLE_R, 3)
    expect(
      Math.max(...near.map((q) => q[1])) - Math.min(...near.map((q) => q[1]))
    ).toBeCloseTo(2 * HOLE_R, 6)
    const plain = own(
      buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1 }, EXPORT_RESOLUTION)
    )
    for (const z of [FLOOR + CAPTIVE_H + 0.05, 2.6, 4]) {
      const a = loops(m, z)
      expect(a.filter((l) => l.area < 0)).toHaveLength(0)
      expect(a.reduce((s, l) => s + l.area, 0)).toBeCloseTo(
        loops(plain, z).reduce((s, l) => s + l.area, 0),
        6
      )
    }
  })

  it("the insertion path is clear for a Ø6 × 2 magnet, and the pocket holds it top and bottom", () => {
    const m = captive()
    for (const [x, y, dx, dy] of [
      [13, 13, 1, 0],
      [-13, 13, 0, 1],
      [-13, -13, -1, 0],
      [13, -13, 0, -1],
    ]) {
      for (let d = 16; d >= 0; d -= 0.5)
        expect(
          overlap(m, magnet(MAGNET_R, MAGNET_H, x + dx * d, y + dy * d, seat))
        ).toBeLessThan(1e-6)
    }
    expect(
      overlap(m, magnet(MAGNET_R, MAGNET_H, 13, 13, seat - 0.2))
    ).toBeGreaterThan(0.01)
    expect(
      overlap(m, magnet(MAGNET_R, MAGNET_H, 13, 13, seat + 0.2))
    ).toBeGreaterThan(0.01)
  })

  it("seated on a baseplate the receiver wall stops it inside the slot (no glue)", () => {
    const m = captive()
    for (const style of ["frame", "weighted"] as const) {
      const p = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1, style }
      const plate = own(buildBaseplate(wasm, p, EXPORT_RESOLUTION))
      const z = seatedFootZOnBaseplate(p)
      const placed = own(m.translate([0, 0, z]))
      expect(overlap(plate, placed)).toBeLessThan(1e-4)
      // Receiver (spec): 36.3 at the bottom opening, 37.7 on the vertical part; magnet edge at 13 + 3 + d is free while
      // d < 18.15 − 16, stopped by d = 3.2 with 2.8 of its 6 mm still in the slot.
      const at = (d: number) =>
        overlap(plate, magnet(MAGNET_R, MAGNET_H, 13 + d, 13, z + seat))
      expect(at(2)).toBeLessThan(1e-6)
      expect(at(3.2)).toBeGreaterThan(1e-3)
    }
  })

  it("lite floor sealed, 2×1 and half-grid sound, refusals as for the press-fit pocket", () => {
    const lite = {
      ...DEFAULT_BIN,
      cellsX: 1,
      holes: "magnet" as const,
      magnetStyle: "captive" as const,
      floorStyle: "lite" as const,
    }
    const a = own(buildBin(wasm, lite, EXPORT_RESOLUTION))
    const b = own(
      buildBin(wasm, { ...lite, floorStyle: "solid" }, EXPORT_RESOLUTION)
    )
    const fills = [
      ...openSpaceSolids(wasm, lite, EXPORT_RESOLUTION),
      ...openSpaceSolids(
        wasm,
        { ...lite, floorStyle: "solid" },
        EXPORT_RESOLUTION
      ),
    ].map(own)
    const pocket = own(
      loftSections(wasm, litePocketSections(lite), EXPORT_RESOLUTION)
    )
    for (const [x, y] of footCentres(lite))
      fills.push(own(pocket.translate([x, y, 0])))
    const fa = own(wasm.Manifold.union([a, ...fills]))
    const fb = own(wasm.Manifold.union([b, ...fills]))
    expect(
      own(fa.subtract(fb)).volume() + own(fb.subtract(fa)).volume()
    ).toBeLessThan(1e-4)
    expectSound(captive({ cellsX: 2 }))
    expectSound(captive({ cellsX: 1.5, footDivision: 2 }))
    const e = (patch: Partial<BinParams>) =>
      binParamErrors({
        ...DEFAULT_BIN,
        holes: "magnet",
        magnetStyle: "captive",
        ...patch,
      }).join()
    expect(e({})).toBe("")
    expect(e({ holes: "magnet+screw" })).toMatch(
      /cativo entra pelo lado: só com furo de ímã/
    )
    expect(e({ captiveHeight: 2.3 })).toMatch(
      /trecho vertical do pé \(2,6 mm\)/
    )
    expect(e({ cellsY: 2 })).toMatch(/4 furos não têm saída/)
  })
})
