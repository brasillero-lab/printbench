import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binParamErrors as binParamMessages,
  binRemovable,
  binScoops,
  buildBin,
  cavityContext,
  enabledCutouts,
  plateTop,
  vaseEndLimits,
  vaseBodyParams,
  vaseSlit,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, seatedFootZOnBaseplate } from "./baseplate"
import { DEFAULT_WALL_CUTOUT, type WallCutout, type WallSide } from "./cutouts"
import { LEAF, splitLeaf, walls, withIds, type Layout } from "./layout"
import { buildBinParts, vaseInsertFeet, type BinPart } from "./vase"
import { partObjects } from "@/tools/gridfinity/core/project/objects"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// 2 × 1 × 3 bin (spec): wall 0.95 → cavity front y = −19.8, body top 21, foot cap 21 − 0.35 = 20.65.
// Lite floor: bottom inside the feet at 1, shell 0.95.
const FRONT = -19.8
const CAP = 20.65
const LITE_BOTTOM = 1

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = (m: Manifold) => (owned.push(m), m)
const bin = (patch: Partial<BinParams>) => own(buildBin(wasm, { ...DEFAULT_BIN, ...patch }, EXPORT_RESOLUTION))

function take<T>(cs: CrossSection, f: (c: CrossSection) => T): T {
  const r = f(cs)
  cs.delete()
  return r
}

function rect(x0: number, y0: number, x1: number, y1: number): CrossSection {
  const sq = wasm.CrossSection.square([x1 - x0, y1 - y0])
  const r = sq.translate([x0, y0])
  sq.delete()
  return r
}

function backY(m: Manifold, z: number, x: number, lo: number, hi: number): number {
  return take(m.slice(z), (slice) =>
    take(rect(x - 0.5, lo, x + 0.5, hi), (probe) => take(slice.intersect(probe), (both) => (both.isEmpty() ? -Infinity : both.bounds().max[1])))
  )
}

function worstOverhang(m: Manifold, probe: [number, number, number, number], z0: number, z1: number, dz = 0.2): number {
  let worst = 0
  for (let z = z0; z + dz <= z1; z += dz) {
    const below = m.slice(z)
    const grown = below.offset(dz + 1e-3, "Round", 2, 64)
    const above = m.slice(z + dz)
    const box = rect(...probe)
    const inProbe = above.intersect(box)
    const bare = inProbe.subtract(grown)
    worst = Math.max(worst, bare.area())
    for (const c of [below, grown, above, box, inProbe, bare]) c.delete()
  }
  return worst
}

function expectSoundSolid(m: Manifold) {
  expect(m.status()).toBe("NoError")
  const pieces = m.decompose()
  expect(pieces).toHaveLength(1)
  for (const q of pieces) q.delete()
  const { mesh, warning } = exportMesh(m, wasm, "operations")
  expect(isClosedManifold(mesh)).toBe(true)
  expect(warning).toBeUndefined()
}

describe("lite floor + scoop", () => {
  // Half the compartment height, here from the lite bottom (1).
  const R = (CAP - LITE_BOTTOM) / 2
  const lite: Partial<BinParams> = { floorStyle: "lite", scoopStyle: "rounded" }
  const roundedV = (z: number) => R - Math.sqrt(Math.max(0, R * R - (z - LITE_BOTTOM - R) ** 2))

  it("is accepted; the automatic radius is measured from the bottom inside the feet", () => {
    expect(binParamErrors({ ...DEFAULT_BIN, ...lite })).toEqual([])
    expect(binScoops({ ...DEFAULT_BIN, ...lite }).scoops[0].radius).toBeCloseTo(9.825, 6)
    // (20.65 − 7) / 2
    expect(binScoops({ ...DEFAULT_BIN, scoopStyle: "rounded" }).scoops[0].radius).toBeCloseTo(6.825, 6)
  })

  it("rounded profile from the real bottom up the front wall, inside the hollow foot", () => {
    const m = bin(lite)
    // x = −30: inside the left foot's hollow, clear of the rib at x = 0.
    for (const z of [1.2, 2, 3.5, 5, 7, 9, 10.6]) {
      expect(backY(m, z, -30, FRONT - 0.5, FRONT + R + 1) - FRONT).toBeCloseTo(roundedV(z), 1)
    }
    expect(backY(m, LITE_BOTTOM + R + 0.05, -30, FRONT + 0.01, 0)).toBe(-Infinity)
    expect(backY(m, 1.2, -30, FRONT + R + 0.5, 0)).toBe(-Infinity)
  })

  it("chamfered and against a divider: the same, from the bottom", () => {
    const ctx = cavityContext({ ...DEFAULT_BIN, floorStyle: "lite" })
    const layout = splitLeaf(LEAF, [], "y", 0, ctx)
    const m = bin({ floorStyle: "lite", scoopStyle: "chamfered", scoopRadius: 5, layout })
    for (const dz of [0.5, 2, 4.5]) {
      expect(backY(m, LITE_BOTTOM + dz, -30, FRONT - 0.5, -5) - FRONT).toBeCloseTo(5 - dz, 3)
      expect(backY(m, LITE_BOTTOM + dz, -30, 0, 10) - 0.6).toBeCloseTo(5 - dz, 3)
    }
    expectSoundSolid(m)
  })

  it("prints without supports: no layer overhangs more than 45° in the scoop's region", () => {
    for (const style of ["rounded", "chamfered"] as const) {
      const m = bin({ floorStyle: "lite", scoopStyle: style })
      // Clear of the 0.5 gap between feet, which every bin bridges at z = 4.75.
      expect(worstOverhang(m, [-38, FRONT - 1, -4, FRONT + R + 1], 0.9, LITE_BOTTOM + R + 1)).toBeLessThan(1e-3)
    }
  })

  it("keeps the exterior and most of the lite savings", () => {
    const solid = bin({ scoopStyle: "rounded" })
    const m = bin(lite)
    const extra = own(m.subtract(solid))
    expect(extra.volume()).toBeLessThan(1e-6)
    for (const z of [0.01, 2, 4.74, 6, 15]) {
      const a = take(m.slice(z), (c) => take(c.hull(), (h) => h.area()))
      const b = take(solid.slice(z), (c) => take(c.hull(), (h) => h.area()))
      expect(a).toBeCloseTo(b, 6)
    }
    // Measured: solid with scoop 27 393 mm³, lite with scoop 10 645 (lite alone 9 553).
    expect(m.volume() / solid.volume()).toBeLessThan(0.45)
    expect(m.volume() - bin({ floorStyle: "lite" }).volume()).toBeLessThan(2000)
  })

  it("no sealed voids; closed export mesh, with holes and dividers too", () => {
    const ctx = cavityContext({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, floorStyle: "lite" })
    const layout = splitLeaf(splitLeaf(LEAF, [], "x", 0, ctx), [1], "y", 0, ctx)
    for (const patch of [
      lite,
      { ...lite, cellsY: 2, layout, holes: "magnet+screw" as const, magnetRelease: "outer" as const, tabStyle: "full" as const },
      { ...lite, cellsX: 1.5, footDivision: 2, holes: "magnet" as const },
    ]) {
      expect(binParamErrors({ ...DEFAULT_BIN, ...patch })).toEqual([])
      expectSoundSolid(bin(patch))
    }
  })
})

describe("lite floor + removable dividers", () => {
  // Removable plates: 1.2 thick, 0.15 clearance per face, floor top 7.
  const d = 1.2
  const c = 0.15
  const FLOOR = 7
  const split = (axis: "x" | "y", weights: number[]): Layout => ({ kind: "split", axis, weights, children: weights.map(() => ({ kind: "leaf" as const })) })
  function removable(layout: Layout, patch: Partial<BinParams> = {}): BinParams {
    let p: BinParams = { ...DEFAULT_BIN, floorStyle: "lite", ...patch, layout: withIds(layout) }
    for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
    return p
  }
  const parts = (p: BinParams): BinPart[] => {
    const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    return ps
  }
  function overlap(a: Manifold, b: Manifold, move: [number, number, number]): number {
    const moved = b.translate(move)
    const both = a.intersect(moved)
    const v = both.volume()
    moved.delete()
    both.delete()
    return v
  }
  const area = (m: Manifold, z: number, r: [number, number, number, number]) =>
    take(m.slice(z), (slice) => take(rect(...r), (box) => take(slice.intersect(box), (both) => both.area())))
  // Cavity −40.8…40.8; weights 1 : 2 → (81.6 − 1.2) / 3 = 26.8, wall at −40.8 + 26.8 + 0.6 = −13.4:
  // inside the left foot's hollow, clear of the rib at x = 0.
  const X = -13.4
  const layout = split("x", [1, 2])

  it("is accepted; each plate stands on a solid pad from the bottom inside the feet up to the floor", () => {
    const p = removable(layout)
    expect(binParamErrors(p)).toEqual([])
    const [plate] = binRemovable(p).plates
    expect(plate.pos).toBeCloseTo(X, 6)
    const [body] = parts(p)
    for (const z of [1.5, 3, 5, 6.9]) {
      expect(area(body.solid, z, [X - d / 2 - c, -10, X + d / 2 + c, 10])).toBeCloseTo((d + 2 * c) * 20, 3)
      expect(area(body.solid, z, [X + d / 2 + c + 0.05, -10, X + 8, 10])).toBeCloseTo(0, 6)
    }
    expect(area(body.solid, FLOOR + 0.05, [X - d / 2 - c, -10, X + d / 2 + c, 10])).toBeCloseTo(0, 6)
  })

  it("the plate seats on the pad: no intersection, 0.15 free per face, held by the rails, resting on the pad", () => {
    const [body, plate] = parts(removable(layout))
    expect(plate.role).toBe("plate")
    expect(plate.solid.boundingBox().min[2]).toBeCloseTo(FLOOR, 6)
    expect(overlap(body.solid, plate.solid, [0, 0, 0])).toBeLessThan(1e-6)
    for (const s of [-1, 1]) {
      expect(overlap(body.solid, plate.solid, [s * c, 0, 0])).toBeLessThan(1e-6)
      expect(overlap(body.solid, plate.solid, [s * (c + 0.05), 0, 0])).toBeGreaterThan(0.01)
    }
    expect(overlap(body.solid, plate.solid, [0, 0, -0.05])).toBeGreaterThan(0.05 * d * 30)
  })

  it("drops in from above past the lip, at every height", () => {
    for (const p of [removable(layout), removable(split("y", [1, 2]), { cellsX: 1, cellsY: 2 }), removable(layout, { cellsY: 2 })]) {
      expect(binParamErrors(p)).toEqual([])
      const [body, ...plates] = parts(p)
      let worst = 0
      for (const plate of plates) {
        const b = plate.solid.boundingBox()
        for (let dz = 0; b.min[2] + dz <= 24.8 + 0.5; dz += 0.25) worst = Math.max(worst, overlap(body.solid, plate.solid, [0, 0, dz]))
      }
      expect(worst).toBeLessThan(1e-6)
    }
  })

  it("prints without supports; no sealed voids; every part exports closed", () => {
    const crossing: Layout = { kind: "split", axis: "x", weights: [1, 1], children: [split("y", [1, 1]), split("y", [1, 1])] }
    for (const p of [removable(layout), removable(crossing, { cellsY: 2, holes: "magnet", scoopStyle: "rounded" })]) {
      expect(binParamErrors(p)).toEqual([])
      const ps = parts(p)
      expectSoundSolid(ps[0].solid)
      for (const part of ps.slice(1)) {
        const { mesh } = exportMesh(part.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
      }
    }
    const [body] = parts(removable(layout))
    expect(worstOverhang(body.solid, [-38, -19, -4, 19], 0.9, plateTop(removable(layout)) + 0.5)).toBeLessThan(1e-3)
  })

  it("a screw boss under a plate is cut back to the floor; refused when that would open the hole", () => {
    // Lite screw boss Ø4.9 up to 7.9; weights 6.2 : 32.2 put the wall at −19.8 + 6.2 + 0.6 = −13, over the left holes.
    const p = removable(split("x", [6.2, 32.2]), { cellsX: 1, holes: "screw" })
    expect(binParamErrors(p)).toEqual([])
    expect(binRemovable(p).plates[0].pos).toBeCloseTo(-13, 6)
    const [body, plate] = parts(p)
    expect(overlap(body.solid, plate.solid, [0, 0, 0])).toBeLessThan(1e-6)
    expect(area(body.solid, 7.5, [-13 + d / 2 + c + 0.01, 10, -10, 16])).toBeGreaterThan(0.5)
    expect(area(body.solid, 6.5, [-13.2, 12.8, -12.8, 13.2])).toBeCloseTo(0.16, 3)
    expectSoundSolid(body.solid)
    expect(binParamErrors({ ...p, floorTop: 6 }).join(" ")).toMatch(/reforço de um furo/)
  })

  it("the cut-back boss keeps a cap of at least the lite wall (0.95) over the hole", () => {
    const p = removable(split("x", [6.2, 32.2]), { cellsX: 1, holes: "screw", liteWall: 0.95 })
    expect(binParamErrors({ ...p, floorTop: 6.1 }).join(" ")).toMatch(/sobrariam 0,1 mm sobre o furo de 6 mm, menos que a parede do piso leve \(0,95 mm\)/)
    expect(binParamErrors({ ...p, floorTop: 6.9 }).join(" ")).toMatch(/reforço de um furo/)
    expect(binParamErrors({ ...p, floorTop: 6.95 })).toEqual([]) // exactly 0.95 left
    expect(binParamErrors({ ...p, liteWall: 1.1 }).join(" ")).toMatch(/sobrariam 1 mm/)
    expect(binParamErrors({ ...removable(split("x", [1, 1]), { cellsX: 1, holes: "screw" }), floorTop: 6.1 })).toEqual([])
    const [body] = parts({ ...p, floorTop: 6.95 })
    expect(area(body.solid, 6.5, [-13.2, 12.8, -12.8, 13.2])).toBeCloseTo(0.16, 3)
    expectSoundSolid(body.solid)
  })
})

describe("vase mode + wall cutout", () => {
  // Vase: walls 2 × 0.6 = 1.2, floor 4.75 + 3 × 0.35 = 5.8, slit 0.001, lip flat
  // top 24.8. Notch: 70° sides, R5, inset 2.6 (spec).
  const VFLOOR = 5.8
  const TOP = 24.8
  const W = 83.5
  const D = 41.5
  const notched = (cut: Partial<Record<WallSide, Partial<WallCutout>>>, patch: Partial<BinParams> = {}): BinParams => ({
    ...DEFAULT_BIN,
    vaseMode: true,
    ...patch,
    wallCutouts: Object.fromEntries(
      (["front", "back", "left", "right"] as const).map((side) => [side, { ...DEFAULT_WALL_CUTOUT, ...(cut[side] ? { enabled: true, ...cut[side] } : {}) }])
    ) as BinParams["wallCutouts"],
  })
  const body = (p: BinParams): Manifold => {
    const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    return ps[0].solid
  }
  /** Every 0.1 mm, off the feature planes. */
  const loopCounts = (m: Manifold): number[] => {
    const out: number[] = []
    for (let z = VFLOOR + 0.037; z < TOP; z += 0.1) out.push(take(m.slice(z), (c) => c.toPolygons().length))
    return out
  }
  const piecesIn = (m: Manifold, z: number, r: [number, number, number, number], axis: 0 | 1): [number, number][] =>
    take(m.slice(z), (slice) =>
      take(rect(...r), (box) =>
        take(slice.intersect(box), (cut) =>
          cut.toPolygons().map((poly) => {
            const vs = poly.map((v) => v[axis])
            return [Math.min(...vs), Math.max(...vs)] as [number, number]
          })
        )
      )
    ).sort((a, b) => a[0] - b[0])
  const splitX = (p: BinParams, at: number) => splitLeaf(LEAF, [], "x", at, cavityContext(p))
  const dividers = (p: BinParams): Layout => splitLeaf(splitX(p, 0), [1], "y", 0, cavityContext(p))

  const configs = (): [string, BinParams][] => {
    const front = notched({ front: {} })
    return [
      ["front, to the floor", front],
      ["front, 8 mm deep, offset 12", notched({ front: { depth: 8, depthUnit: "mm", offset: 12 } })],
      ["front with dividers in the span", { ...front, layout: dividers(front) }],
      ["front 8 mm deep with dividers", { ...notched({ front: { depth: 8, depthUnit: "mm" } }), layout: dividers(front) }],
      ["left, 2 × 2, dividers", (() => {
        const p = notched({ left: { depth: 10, depthUnit: "mm", offset: -6 } }, { cellsY: 2 })
        return { ...p, layout: splitLeaf(splitLeaf(LEAF, [], "y", 0, cavityContext(p)), [0], "x", 0, cavityContext(p)) }
      })()],
      ["back, visible slit, dividers", { ...notched({ back: { width: 20, widthUnit: "mm" } }, { vaseSlit: "visible" }), layout: dividers(front) }],
    ]
  }

  it("every layer is one region with one outline, at 0.1 mm steps from the floor to the rim", () => {
    for (const [name, p] of configs()) {
      expect([name, binParamErrors(p)]).toEqual([name, []])
      const m = body(p)
      const counts = loopCounts(m)
      expect([name, counts.filter((n) => n !== 1).length]).toEqual([name, 0])
      expectSoundSolid(m)
    }
  })

  it("the cut goes into the notch's flat bottom, clear of the dividers; bars in the span hang from their far end", () => {
    const p = { ...notched({ front: { depth: 8, depthUnit: "mm" } }), layout: dividers(notched({ front: {} })) }
    const [shape] = enabledCutouts(vaseBodyParams(p)).map((c) => c.shape)
    const slit = vaseSlit(p)!
    expect(slit.side).toBe("front")
    // Default width a third of the inner wall (83.5 − 2.4); flat bottom ± (width / 2 − R5).
    const flat = (83.5 - 2.4) / 3 / 2 - 5
    expect(shape.bottomWidth).toBeCloseTo((83.5 - 2.4) / 3, 9)
    expect(Math.abs(slit.u)).toBeLessThanOrEqual(flat + 1e-9)
    expect(Math.abs(slit.u)).toBeGreaterThan(0.6 + 0.0005) // clear of the bar at x = 0 (1.2 thick)
    const [xBar, yBar] = walls(p.layout, cavityContext(p))
    // Notch bottom 21 − 8 = 13: the front end of the bar in the span holds only in layers ending at or below it.
    expect(vaseEndLimits(p, xBar)).toEqual({ from: 13, to: Infinity })
    expect(vaseEndLimits(p, yBar)).toEqual({ from: Infinity, to: Infinity })
    const m = body(p)
    // Notch bottom 21 − 8 = 13.
    const wallBand: [number, number, number, number] = [-W / 2 - 1, -D / 2 - 1, W / 2 + 1, -D / 2 + 0.5]
    const below = piecesIn(m, 10, wallBand, 0)
    expect(below).toHaveLength(2)
    expect(below[1][0] - below[0][1]).toBeCloseTo(0.001, 4)
    expect((below[0][1] + below[1][0]) / 2).toBeCloseTo(slit.u, 4)
    const above = piecesIn(m, 15, wallBand, 0)
    expect(above).toHaveLength(2)
    expect(above[0][1]).toBeLessThan(slit.u - 1)
    expect(above[1][0]).toBeGreaterThan(slit.u + 1)
    // The chamfer starts at 21 − (2.6 − 1.2) = 19.6, so at the bar top (20.65) the inner face is 1.2 + 1.05 in.
    // Layer k spans 5.8 + 0.35·[k, k + 1]: below the notch bottom the front end holds in even layers only, above
    // it never, and there the notch itself clears max(1.2, 2.6) from the outer face (cutoutInset).
    const front = -D / 2 + 1.2
    for (const [z, start] of [
      [5.8 + 12.5 * 0.35, front + 0.001],
      [5.8 + 13.5 * 0.35, front + 1.05 + 0.1],
      [15, -D / 2 + 2.6],
    ] as const) {
      const bar = piecesIn(m, z, [-0.5, front + 0.001, 0.5, 0], 1)
      expect(bar, `z ${z}`).toHaveLength(1)
      expect(bar[0][0], `z ${z}`).toBeCloseTo(start, 6)
    }
  })

  it("the assembled exterior has the notch of the regular bin (same mm notch)", () => {
    const cut = { front: { width: 20, widthUnit: "mm" as const, depth: 10, depthUnit: "mm" as const } }
    const ps = buildBinParts(wasm, notched(cut, { vasePinch: false }), EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    const vase = own(wasm.Manifold.union(ps.map((q) => q.solid)))
    const regular = bin({ ...notched(cut), vaseMode: false })
    const band: [number, number, number, number] = [-W / 2 - 1, -D / 2 - 1, W / 2 + 1, -D / 2 + 0.5]
    for (const z of [11.5, 15, 20, 22.5, 24.5]) {
      const a = piecesIn(vase, z, band, 0)
      const b = piecesIn(regular, z, band, 0)
      expect(a).toHaveLength(2)
      expect(b).toHaveLength(2)
      expect(a[0][1]).toBeCloseTo(b[0][1], 3)
      expect(a[1][0]).toBeCloseTo(b[1][0], 3)
    }
  })

  it("refused only where a single path can't exist: two notches, no free point for the cut, a divider in the notch's depth", () => {
    expect(binParamErrors(notched({ front: {}, back: {} })).join(" ")).toMatch(/só uma parede/)
    expect(binParamErrors(notched({ left: {}, right: {} })).join(" ")).toMatch(/só uma parede/)
    // Width 10 = 2 × R5: the bottom is a single point.
    const point = notched({ front: { width: 10, widthUnit: "mm" } })
    expect(binParamErrors(point)).toEqual([])
    expect(binParamErrors({ ...point, layout: splitX(point, 0) }).join(" ")).toMatch(/fenda/)
    expect(binParamErrors({ ...point, layout: splitX(point, 5) })).toEqual([])
    // Wall at −19.55 + 0.4 + 0.6: within reach of the notch (2.6) and the cut (3) from the outside.
    const close: Layout = { kind: "split", axis: "y", weights: [0.4, 37.5], children: [{ kind: "leaf" }, { kind: "leaf" }] }
    expect(binParamErrors({ ...notched({ front: {} }), layout: close }).join(" ")).toMatch(/paralela/)
    expect(binParamErrors({ ...notched({ front: { depth: 0.2, depthUnit: "mm" } }), layout: close }).join(" ")).toMatch(/paralela/)
    expect(binParamErrors({ ...notched({ back: {} }), layout: close })).toEqual([])
  })

  it("exports the body and the inserts closed in one 3MF set of parts", () => {
    const p = { ...notched({ front: {} }, { cellsX: 2, cellsY: 2, vaseInserts: "corners" as const }) }
    const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    expect(ps.map((q) => q.name)).toEqual(["corpo (modo vaso)", "pé 1", "pé 2", "pé 3", "pé 4"])
    for (const part of ps) {
      const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(warning).toBeUndefined()
    }
  })
})

describe("vase mode + sub-grid feet", () => {
  // Sub-grid feet: spec widths reduced by 42 − 42/k
  // (k = 2: 14.6 / 16.2 / 20.5 on a 21 pitch); holes at the four corners, 8 mm in (spec).
  const vase = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, vaseMode: true, ...patch })
  const parts = (p: BinParams): BinPart[] => {
    const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    return ps
  }
  function overlap(a: Manifold, b: Manifold, dz: number, dx = 0): number {
    const moved = b.translate([dx, 0, dz])
    const both = a.intersect(moved)
    const v = both.volume()
    moved.delete()
    both.delete()
    return v
  }
  const width = (m: Manifold, z: number) => take(m.slice(z), (c) => c.bounds().max[0] - c.bounds().min[0])

  it("accepted for ½, ⅓, ¼; one insert per sub-foot, or the four corner ones", () => {
    for (const k of [2, 3, 4]) expect(binParamErrors(vase({ cellsX: 1, cellsY: 1, footDivision: k }))).toEqual([])
    expect(binParamErrors(vase({ cellsX: 1.5, footDivision: 2 }))).toEqual([])
    expect(vaseInsertFeet(vase({ cellsX: 1.5, footDivision: 2 }))).toHaveLength(6)
    expect(vaseInsertFeet(vase({ cellsX: 4, cellsY: 3, footDivision: 4 }))).toHaveLength(192)
    expect(vaseInsertFeet(vase({ cellsX: 4, cellsY: 3, footDivision: 4, vaseInserts: "corners" }))).toHaveLength(4)
    expect(partObjects({ kind: "bin", params: vase({ cellsX: 1.5, footDivision: 2 }) }, DEFAULT_BED_AREA)?.total).toBe(7)
  })

  it("hole rules of small feet and the corner-only rule hold for the inserts", () => {
    const errs = (patch: Partial<BinParams>) => binParamErrors(vase({ cellsX: 1, cellsY: 1, ...patch }))
    // ½: magnets fit (2.5 from the half-foot centre); ⅓: screws only (depth < 4.75 in an insert); ¼: none.
    expect(errs({ footDivision: 2, holes: "magnet" })).toEqual([])
    expect(errs({ footDivision: 2, holes: "magnet", magnetRelease: "outer" })).toEqual([])
    expect(errs({ footDivision: 3, holes: "magnet" }).join(" ")).toMatch(/pés de 1\/3/)
    expect(errs({ footDivision: 3, holes: "screw", screwDepth: 4 })).toEqual([])
    expect(errs({ footDivision: 3, holes: "screw" }).join(" ")).toMatch(/atravessaria o pé/) // 6 > 4.75
    expect(errs({ footDivision: 4, holes: "screw", screwDepth: 4 }).join(" ")).toMatch(/pés de 1\/4/)
    const p = vase({ cellsX: 1.5, cellsY: 1, footDivision: 2, holes: "magnet" })
    const ps = parts(p)
    const holed = ps.slice(1).filter((q) => take(q.solid.slice(1), (c) => c.toPolygons().length) === 2)
    expect(holed).toHaveLength(4)
    for (const q of holed) {
      const b = take(q.solid.slice(1), (c) => c.toPolygons()).find((poly) => poly.length > 0 && Math.max(...poly.map((v) => v[0])) - Math.min(...poly.map((v) => v[0])) < 7)!
      const cx = (Math.max(...b.map((v) => v[0])) + Math.min(...b.map((v) => v[0]))) / 2
      const cy = (Math.max(...b.map((v) => v[1])) + Math.min(...b.map((v) => v[1]))) / 2
      // Grid 63 × 42: ±(31.5 − 8), ±(21 − 8).
      expect(Math.abs(cx)).toBeCloseTo(23.5, 6)
      expect(Math.abs(cy)).toBeCloseTo(13, 6)
    }
  })

  it("inserts are the 42/k feet, flush under the body; the assembly equals the regular sub-grid bin outside", () => {
    const p = vase({ cellsX: 1.5, cellsY: 1, footDivision: 2, vasePinch: false })
    const ps = parts(p)
    expect(ps.map((q) => q.name)).toEqual(["corpo (modo vaso)", "pé 1", "pé 2", "pé 3", "pé 4", "pé 5", "pé 6"])
    const insert = ps[1].solid
    for (const [z, w] of [
      [0.001, 14.6 + 0.002],
      [1.5, 16.2],
      [4.75 - 0.001, 20.5 - 0.002],
    ] as const) {
      expect(width(insert, z)).toBeCloseTo(w, 3)
    }
    for (const q of ps.slice(1)) expect(overlap(ps[0].solid, q.solid, 0)).toBeLessThan(1e-6)
    const assembled = own(wasm.Manifold.union(ps.map((q) => q.solid)))
    const regular = bin({ cellsX: 1.5, cellsY: 1, footDivision: 2 })
    for (const z of [0.01, 0.8, 2.6, 4.7]) {
      expect(take(assembled.slice(z), (c) => c.area())).toBeCloseTo(take(regular.slice(z), (c) => c.area()), 3)
    }
    for (const z of [6, 12, 20, 24.7]) {
      const a = take(assembled.slice(z), (c) => take(c.hull(), (h) => h.area()))
      const b = take(regular.slice(z), (c) => take(c.hull(), (h) => h.area()))
      expect(a).toBeCloseTo(b, 3)
    }
    for (let z = 5.837; z < 24.8; z += 0.1) expect(take(ps[0].solid.slice(z), (c) => c.toPolygons().length)).toBe(1)
  })

  it("seats on a Frame and a Weighted plate: intersection ≈ 0, 0.05 lower collides", () => {
    const ps = parts(vase({ cellsX: 1.5, cellsY: 1, footDivision: 2 }))
    const assembled = own(wasm.Manifold.union(ps.map((q) => q.solid)))
    for (const style of ["frame", "weighted"] as const) {
      const plateParams = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, cellsY: 1, style }
      const plate = own(buildBaseplate(wasm, plateParams, EXPORT_RESOLUTION))
      const seat = seatedFootZOnBaseplate(plateParams, { cellsX: 1.5, cellsY: 1 })
      expect(seat).toBeCloseTo(style === "frame" ? 0.25 : 6.65, 6)
      expect(overlap(plate, assembled, seat, -10.5)).toBeLessThan(1e-3)
      expect(overlap(plate, assembled, seat - 0.05, -10.5)).toBeGreaterThan(0.1)
    }
    const one = parts(vase({ cellsX: 1, cellsY: 1, footDivision: 2 }))
    const plate = own(buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION))
    for (const q of one.slice(1)) expect(overlap(plate, q.solid, 0)).toBeLessThan(1e-3)
    const all = own(wasm.Manifold.union(one.map((q) => q.solid)))
    expect(overlap(plate, all, -0.05)).toBeGreaterThan(0.1)
  })

  it("every part exports closed; inserts laid out apart on the bed", () => {
    for (const p of [vase({ cellsX: 1, cellsY: 1, footDivision: 3, holes: "screw", screwDepth: 4 }), vase({ cellsX: 2, cellsY: 1, footDivision: 4, vaseInserts: "corners" })]) {
      const ps = parts(p)
      for (const q of ps) {
        const { mesh, warning } = exportMesh(q.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
      const boxes = ps.map((q) => {
        const b = q.solid.boundingBox()
        const t = q.transform!
        return [b.min[0] + t[9], b.max[0] + t[9], b.min[1] + t[10], b.max[1] + t[10]]
      })
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, b] = [boxes[i], boxes[j]]
          expect(a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3]).toBe(false)
        }
      }
    }
  })
})
