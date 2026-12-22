import { baseplateErrors as baseplateErrorsMessages } from "./assembly"
import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { loftSections } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { applyAffine } from "@/shared/geometry/stl"
import { partObjects } from "@/tools/gridfinity/core/project/objects"
import {
  DEFAULT_BASEPLATE,
  DEFAULT_BASEPLATE_BUILD,
  baseplateParamErrors as baseplateParamErrorsMessages,
  buildBaseplate,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import {
  DEFAULT_BIN,
  binParamErrors as binParamMessages,
  buildBin,
  footCentres,
  litePocketSections,
  openSpaceSolids,
  thumbscrewLengthRange,
  thumbscrewSites,
  type BinParams,
} from "./bin"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import {
  basicMinor,
  basicPitchDiameter,
  fundamentalHeight,
  profileRadius,
  threadedRod,
} from "./thread"
import { THUMBSCREW, thumbscrewSolid } from "./thumbscrew"
import { buildBinParts } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

const baseplateParamErrors = (...args: Parameters<typeof baseplateParamErrorsMessages>) => baseplateParamErrorsMessages(...args).map((m) => messageText(m))

const baseplateErrors = (...args: Parameters<typeof baseplateErrorsMessages>) => baseplateErrorsMessages(...args).map((m) => messageText(m))

// ISO 68-1, M15 × 1.5 (ISO 724): D1 = D − 1.082532 P = 13.376, D2 = D − 0.649519 P = 14.026. 6H, flank
// offset 0.125 (radial 0.25). Hole through the foot, 4.75; Weighted floor 6.4, pocket 21.4 × 4.
const D = 15
const P = 1.5
const D1 = 13.376
const D2 = 14.026
const C = 0.125
const RADIAL = 2 * C
const DEPTH = 4.75
const FLOOR = 6.4
const POCKET = 4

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
const overlap = (a: Manifold, b: Manifold) => own(a.intersect(b)).volume()
const thumb = (patch: Partial<BinParams> = {}): BinParams => ({
  ...DEFAULT_BIN,
  cellsX: 1,
  thumbscrew: true,
  ...patch,
})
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
const radii = (pts: Vec2[], c: Vec2) =>
  pts.map(([x, y]) => Math.hypot(x - c[0], y - c[1]))
function expectSound(m: Manifold) {
  expect(m.status()).toBe("NoError")
  const pieces = m.decompose()
  expect(pieces).toHaveLength(1)
  for (const q of pieces) q.delete()
  const { mesh, warning } = exportMesh(m, wasm, "operations")
  expect(isClosedManifold(mesh)).toBe(true)
  expect(warning).toBeUndefined()
}

describe("ISO 68-1 thread", () => {
  it("M15 × 1.5 basic values", () => {
    expect(THUMBSCREW).toEqual({ major: D, pitch: P })
    expect(fundamentalHeight(P)).toBeCloseTo(0.866025404 * P, 9)
    expect(basicMinor(THUMBSCREW)).toBeCloseTo(D1, 3)
    expect(basicPitchDiameter(THUMBSCREW)).toBeCloseTo(D2, 3)
    expect(profileRadius(THUMBSCREW, 0)).toBe(D / 2)
    expect(profileRadius(THUMBSCREW, P / 16)).toBe(D / 2)
    expect(profileRadius(THUMBSCREW, P / 2)).toBeCloseTo(D1 / 2, 3)
    expect(profileRadius(THUMBSCREW, (3 * P) / 8)).toBeCloseTo(D1 / 2, 3)
    // P/4 from the crest centre: thread and gap widths are equal.
    expect(profileRadius(THUMBSCREW, P / 4)).toBeCloseTo(D2 / 2, 3)
  })

  it("profile error of the built thread: export within a fifth of the 0.125 flank clearance, preview within half", () => {
    const rayRadius = (poly: Vec2[], a: number) => {
      const [dx, dy] = [Math.cos(a), Math.sin(a)]
      let r = 0
      poly.forEach(([x1, y1], i) => {
        const [x2, y2] = poly[(i + 1) % poly.length]
        const [ex, ey] = [x2 - x1, y2 - y1]
        const den = dx * ey - dy * ex
        if (Math.abs(den) < 1e-15) return
        const t = (x1 * ey - y1 * ex) / den
        const s = (x1 * dy - y1 * dx) / den
        if (t > 0 && s >= 0 && s <= 1) r = Math.max(r, t)
      })
      return r
    }
    for (const [res, bound] of [
      [PREVIEW_RESOLUTION, C / 2],
      [EXPORT_RESOLUTION, C / 5],
    ] as const) {
      const rod = own(threadedRod(wasm, THUMBSCREW, -1, 4, 0, res))
      let worst = 0
      for (const z of [0, 0.37, 1.1, 2.03]) {
        const [poly] = loops(rod, z).map((l) => l.pts)
        // Right-handed: the profile coordinate is z − a·P/2π.
        for (let k = 0; k < 720; k++) {
          const a = (2 * Math.PI * k) / 720
          const u = (((z - (a / (2 * Math.PI)) * P) % P) + P) % P
          worst = Math.max(worst, Math.abs(rayRadius(poly, a) - profileRadius(THUMBSCREW, u)))
        }
      }
      expect(worst, `${res.arcStepDeg}°`).toBeLessThan(bound)
    }
  })

  it("is right-handed: the crest on +X at z = 0 is on +Y a quarter pitch up", () => {
    const rod = own(threadedRod(wasm, THUMBSCREW, -1, 3, 0, EXPORT_RESOLUTION))
    expect(rod.status()).toBe("NoError")
    const at = (z: number, deg: number) => {
      const pts = loops(rod, z)[0].pts
      const a = (deg * Math.PI) / 180
      const near = pts.filter(
        ([x, y]) =>
          Math.abs(
            Math.atan2(
              Math.sin(Math.atan2(y, x) - a),
              Math.cos(Math.atan2(y, x) - a)
            )
          ) < 0.03
      )
      return Math.max(...radii(near, [0, 0]))
    }
    expect(at(0, 0)).toBeCloseTo(D / 2, 2)
    expect(at(P / 4, 90)).toBeCloseTo(D / 2, 2)
    expect(at(-P / 4, 90)).toBeCloseTo(D1 / 2, 1)
  })
})

describe("thumbscrew hole in the bin", () => {
  it("in the centre of each cell, M15 nut with 0.25 radial (0.125 on the flanks) to the foot profile height", () => {
    const m = own(buildBin(wasm, thumb({ cellsX: 2 }), EXPORT_RESOLUTION))
    expectSound(m)
    for (const z of [0.1, 2, DEPTH - 0.1]) {
      const holes = loops(m, z).filter(
        (l) => l.area < 0 && Math.abs(l.pts[0][1]) < 8
      )
      expect(holes).toHaveLength(2)
      for (const h of holes) {
        const cx = h.pts.reduce((s, q) => s + q[0], 0) / h.pts.length
        const c: Vec2 = [cx > 0 ? 21 : -21, 0]
        const r = radii(h.pts, c)
        expect(Math.max(...r)).toBeCloseTo(D / 2 + RADIAL, 1)
        expect(Math.min(...r)).toBeCloseTo(D1 / 2 + RADIAL, 1)
        expect(Math.max(...r)).toBeLessThanOrEqual(D / 2 + RADIAL + 1e-6)
        expect(Math.min(...r)).toBeGreaterThanOrEqual(D1 / 2 + RADIAL - 0.02)
      }
    }
    expect(loops(m, DEPTH + 0.05).filter((l) => l.area < 0)).toHaveLength(0)
  })

  it("corner cells only: 4 holes in a 3×3", () => {
    const m = own(
      buildBin(
        wasm,
        thumb({ cellsX: 3, cellsY: 3, thumbscrewCells: "corners" }),
        PREVIEW_RESOLUTION
      )
    )
    expect(loops(m, 2).filter((l) => l.area < 0)).toHaveLength(4)
  })

  it("the screw meshes with the hole at the clearance and collides when tighter", () => {
    const bin = own(buildBin(wasm, thumb(), EXPORT_RESOLUTION))
    const rod = (offset: number, dz = 0) =>
      own(
        own(
          threadedRod(
            wasm,
            THUMBSCREW,
            0.5,
            DEPTH - 0.5,
            offset,
            EXPORT_RESOLUTION
          )
        ).translate([0, 0, dz])
      )
    expect(overlap(bin, rod(0))).toBeLessThan(1e-4)
    // Flank clearance 0.125: 0.3 on the radius is 0.15 on the flanks.
    expect(overlap(bin, rod(0.3))).toBeGreaterThan(0.1)
    expect(overlap(bin, rod(0.2))).toBeLessThan(1e-4)
    // Axial play: c / cos 30° = 0.144.
    expect(overlap(bin, rod(0, 0.1))).toBeLessThan(1e-4)
    expect(overlap(bin, rod(0, 0.2))).toBeGreaterThan(0.1)
    const tight = own(
      buildBin(wasm, thumb({ thumbscrewClearance: 0 }), EXPORT_RESOLUTION)
    )
    expect(overlap(tight, rod(0, 0.05))).toBeGreaterThan(0.01)
  })

  it("lite floor: a solid boss keeps the hole sealed from the cavity", () => {
    const lite = thumb({ floorStyle: "lite" })
    const solid = thumb()
    const a = own(buildBin(wasm, lite, EXPORT_RESOLUTION))
    const b = own(buildBin(wasm, solid, EXPORT_RESOLUTION))
    expectSound(a)
    const fills = [
      ...openSpaceSolids(wasm, lite, EXPORT_RESOLUTION),
      ...openSpaceSolids(wasm, solid, EXPORT_RESOLUTION),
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
  })

  it("combines with every magnet variant at ±13 (0.9 walls) and refuses what can't hold it", () => {
    for (const patch of [
      {
        holes: "magnet+screw",
        magnetStyle: "ribs",
        magnetChamfer: 0.8,
        supportlessHoles: true,
      },
      { holes: "magnet", magnetStyle: "captive" },
      { holes: "magnet", magnetStyle: "refined", magnetRelease: "off" },
      { holes: "magnet", magnetRelease: "inner" },
    ] as Partial<BinParams>[]) {
      expect(binParamErrors(thumb(patch))).toEqual([])
    }
    const e = (patch: Partial<BinParams>) => binParamErrors(thumb(patch)).join()
    expect(e({ footDivision: 2, cellsX: 1.5 })).toMatch(/pede pés inteiros/)
    expect(e({ vaseMode: true })).toMatch(/modo vaso não suporta o thumbscrew/)
    // Floor 7: 7 − 6.2 = 0.8 < 0.9.
    expect(e({ thumbscrewDepth: 6.2 })).toMatch(/Sobrariam 0,8 mm sobre o furo/)
    expect(e({ thumbscrewHeadDiameter: 15 })).toMatch(
      /precisa cobrir o furo da base/
    )
    expect(e({ thumbscrewClearance: -0.1 })).toMatch(/folga ≥ 0/)
    // Hole radius 7.5 + 2c: past c = 2.97 it comes within 0.9 of the chamfered corner holes (18.38 − 4.05 away).
    expect(
      e({ holes: "magnet", magnetChamfer: 0.8, thumbscrewClearance: 3.2 })
    ).toMatch(/menos de 0,9 mm de um furo do pé/)
  })
})

describe("the printed thumbscrew and the Weighted plate", () => {
  const plate1: BaseplateBuild = {
    ...DEFAULT_BASEPLATE_BUILD,
    cellsX: 1,
    cellsY: 1,
    style: "weighted",
    thumbscrewHoles: true,
    magnetHoles: true,
  }

  it("plate: a Ø15.5 pass-through from the weight pocket up through the floor", () => {
    const m = own(buildBaseplate(wasm, plate1, EXPORT_RESOLUTION))
    expectSound(m)
    const hole = loops(m, (POCKET + FLOOR) / 2).find(
      (l) =>
        l.area < 0 && Math.abs(l.pts[0][0]) < 9 && Math.abs(l.pts[0][1]) < 9
    )!
    const r = radii(hole.pts, [0, 0])
    expect(Math.max(...r)).toBeCloseTo((D + 4 * C) / 2, 6)
    expect(Math.min(...r)).toBeGreaterThan((D + 4 * C) / 2 - 0.01)
  })

  it("plate refusals: lightweight, mounting in the cells, screw-together joints", () => {
    const e = (patch: Partial<BaseplateBuild>) =>
      baseplateParamErrors({ ...plate1, cellsX: 3, cellsY: 2, ...patch }).join()
    expect(e({})).toBe("")
    expect(e({ lightweight: true })).toMatch(/não combina com a base leve/)
    expect(e({ mountStyle: "countersink", mountCells: "all" })).toMatch(
      /usam o centro da célula/
    )
    expect(e({ joinMethod: "screws" })).toBe("")
    expect(baseplateErrors({ ...plate1, cellsX: 3, cellsY: 2, splitMode: "auto", joinMethod: "screws", bedWidth: 100, bedDepth: 100 }).join()).toMatch(/base parafusada não combinam/)
  })

  it("one screw per hole, plain in preview, threaded at export; it lies head-down on the bed", () => {
    const p = thumb({ cellsX: 2 })
    expect(
      partObjects({ kind: "bin", params: p }, DEFAULT_BED_AREA)?.total
    ).toBe(3)
    const prev = buildBinParts(wasm, p, PREVIEW_RESOLUTION)
    prev.forEach((q) => own(q.solid))
    const exp = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    exp.forEach((q) => own(q.solid))
    expect(exp.map((q) => [q.name, q.role ?? ""])).toEqual([
      ["", ""],
      ["thumbscrew 1", "screw"],
      ["thumbscrew 2", "screw"],
    ])
    // Crest 7.5, root 6.688.
    const shank = (m: Manifold) => radii(loops(m, 0.5)[0].pts, [-21, 0])
    expect(Math.max(...shank(prev[1].solid))).toBeCloseTo(D2 / 2, 3)
    expect(Math.max(...shank(exp[1].solid))).toBeCloseTo(D / 2, 1)
    expect(Math.min(...shank(exp[1].solid))).toBeCloseTo(D1 / 2, 1)
    expect(exp.map((q) => q.sameAs)).toEqual([undefined, undefined, 1])
    expect(prev[2].solid.boundingBox().min[0]).toBeGreaterThan(0)
    const placed = exp.slice(1).map((q) => {
      expectSound(q.solid)
      expect(q.solid.genus()).toBe(0)
      const box = q.solid.boundingBox()
      expect(applyAffine(q.transform!, [0, 0, box.min[2]])[2]).toBeCloseTo(0, 9)
      return applyAffine(q.transform!, [-21, 0, 0])
    })
    expect(
      Math.hypot(placed[1][0] - placed[0][0], placed[1][1] - placed[0][1])
    ).toBeGreaterThanOrEqual(20)
  })

  it("a bin with its thumbscrews seated on the Weighted plate: no interference anywhere; the head bears on the pocket roof", () => {
    for (const cells of [1, 2]) {
      const plate = own(
        buildBaseplate(wasm, { ...plate1, cellsX: cells }, EXPORT_RESOLUTION)
      )
      const z = seatedFootZOnBaseplate(
        { ...DEFAULT_BASEPLATE, style: "weighted" },
        { cellsX: cells, cellsY: 1 }
      )
      expect(z).toBeCloseTo(cells === 1 ? FLOOR : FLOOR + 5 - 4.75, 9)
      const parts = buildBinParts(
        wasm,
        thumb({ cellsX: cells, holes: "magnet" }),
        EXPORT_RESOLUTION
      )
      parts.forEach((q) => own(q.solid))
      const bin = own(parts[0].solid.translate([0, 0, z]))
      expect(overlap(bin, plate)).toBeLessThan(1e-4)
      const sites = thumbscrewSites(thumb({ cellsX: cells }))
      expect(sites).toHaveLength(cells)
      for (const [i, q] of parts.slice(1).entries()) {
        const screw = own(
          q.solid.translate([
            sites[i][0] - sites[0][0],
            sites[i][1] - sites[0][1],
            z,
          ])
        )
        const box = screw.boundingBox()
        expect(box.min[2]).toBeCloseTo(0, 9)
        expect(box.max[2]).toBeCloseTo(POCKET + 6.4 - 4 + DEPTH - P, 6)
        expect(box.max[2]).toBeLessThan(z + DEPTH - 1)
        expect(overlap(screw, plate)).toBeLessThan(1e-4)
        expect(overlap(screw, bin)).toBeLessThan(1e-4)
        expect(
          overlap(own(screw.translate([0, 0, 0.05])), plate)
        ).toBeGreaterThan(0.5)
      }
    }
  })
})

describe("the screw fits its joint (length and head)", () => {
  // Weighted: floor 6.4 (2×1 and up seat at 6.65), pocket 21.4 × 4; hole 4.75 deep.
  const SEAT = 6.4
  const plate = {
    ...DEFAULT_BASEPLATE_BUILD,
    cellsX: 1,
    cellsY: 1,
    style: "weighted" as const,
    thumbscrewHoles: true,
  }
  /** Built in the bin's frame, as the part is, so its thread phase matches the hole. */
  const screwAt = (length: number, head = 20, headHeight = POCKET) =>
    own(
      own(
        thumbscrewSolid(
          wasm,
          { length, headDiameter: head, headHeight, slotWidth: 2.5 },
          POCKET - headHeight - SEAT,
          EXPORT_RESOLUTION,
          false
        )
      ).translate([0, 0, SEAT])
    )

  it("the length range: one full pitch into the hole, the tip one pitch short of its bottom", () => {
    // 6.4 − 4 + 1.5 to 6.4 + 4.75 − 4 − 1.5.
    const one = thumbscrewLengthRange(thumb())
    expect(one.min).toBeCloseTo(SEAT - POCKET + P, 9)
    expect(one.max).toBeCloseTo(SEAT + DEPTH - POCKET - P, 9)
    expect([one.min, one.max].map((v) => +v.toFixed(6))).toEqual([3.9, 5.65])
    const two = thumbscrewLengthRange(thumb({ cellsX: 2 }))
    expect([two.min, two.max].map((v) => +v.toFixed(6))).toEqual([4.15, 5.9])
    for (const len of [3.9, 5.65])
      expect(binParamErrors(thumb({ thumbscrewLength: len }))).toEqual([])
    for (const len of [1, 3.85, 5.7, 10])
      expect(binParamErrors(thumb({ thumbscrewLength: len })).join()).toMatch(
        /comprimento roscado do thumbscrew deve ficar entre 3,9 mm .* e 5,65 mm/
      )
    expect(
      binParamErrors(
        thumb({ thumbscrewDepth: 2.9, thumbscrewLength: 3.9 })
      ).join()
    ).toMatch(/raso demais/)
  })

  it("assembly probes at both limits and past them", () => {
    const m = own(buildBaseplate(wasm, plate, EXPORT_RESOLUTION))
    const bin = own(
      own(buildBin(wasm, thumb(), EXPORT_RESOLUTION)).translate([0, 0, SEAT])
    )
    const probe = (len: number) => {
      const screw = screwAt(len)
      return {
        tip: screw.boundingBox().max[2],
        bin: overlap(screw, bin),
        plate: overlap(screw, m),
        engaged: overlap(own(screw.translate([0, 0, -0.2])), bin),
      }
    }
    const longest = probe(5.65)
    expect(longest.tip).toBeCloseTo(SEAT + DEPTH - P, 6)
    expect(longest.bin).toBeLessThan(1e-4)
    expect(longest.plate).toBeLessThan(1e-4)
    expect(probe(SEAT + DEPTH - POCKET + 0.1).bin).toBeGreaterThan(0.1)
    expect(probe(10).bin).toBeGreaterThan(300)
    const shortest = probe(3.9)
    expect(shortest.tip - SEAT).toBeCloseTo(P, 6)
    expect(shortest.bin).toBeLessThan(1e-4)
    expect(shortest.engaged).toBeGreaterThan(0.01)
    const short = probe(1)
    expect(short.tip).toBeLessThan(SEAT)
    expect(short.engaged).toBe(0)
  })

  it("the head covers the plate opening with a 0.9 bearing ring and fits the pocket (repro: clearance 0.4, head Ø16)", () => {
    // Opening Ø15 + 4 × 0.4 = 16.6.
    expect(
      binParamErrors(
        thumb({ thumbscrewClearance: 0.4, thumbscrewHeadDiameter: 16 })
      ).join()
    ).toMatch(
      /precisa cobrir o furo da base \(Ø16,6 mm\) com 0,9 mm de apoio de cada lado: no mínimo Ø18,4 mm/
    )
    const wide = own(
      buildBaseplate(
        wasm,
        { ...plate, thumbscrewClearance: 0.4 },
        EXPORT_RESOLUTION
      )
    )
    const through = screwAt(5.65, 16)
    expect(overlap(own(through.translate([0, 0, 3])), wide)).toBe(0)
    // 16.6 + 1.8.
    expect(
      binParamErrors(
        thumb({ thumbscrewClearance: 0.4, thumbscrewHeadDiameter: 18.4 })
      )
    ).toEqual([])
    expect(
      overlap(own(screwAt(5.65, 18.4).translate([0, 0, 0.05])), wide)
    ).toBeGreaterThan(0.1)
    // Pocket 21.4 × 4.
    expect(
      binParamErrors(thumb({ thumbscrewHeadDiameter: 21.4 })).join()
    ).toMatch(/caber no bolso do peso/)
    expect(binParamErrors(thumb({ thumbscrewHeadHeight: 4.2 })).join()).toMatch(
      /sairia por baixo da base/
    )
    const parts = buildBinParts(
      wasm,
      thumb({ thumbscrewHeadHeight: 3 }),
      EXPORT_RESOLUTION
    )
    parts.forEach((q) => own(q.solid))
    expect(parts[1].solid.boundingBox().min[2] + SEAT).toBeCloseTo(
      POCKET - 3,
      6
    )
    expect(
      applyAffine(parts[1].transform!, [
        0,
        0,
        parts[1].solid.boundingBox().min[2],
      ])[2]
    ).toBeCloseTo(0, 9)
  })
})
