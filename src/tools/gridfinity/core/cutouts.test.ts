import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binEnvelope, binNotes, binParamErrors, binScoops, buildBin, cutoutInset, enabledCutouts, type BinParams } from "./bin"
import { DEFAULT_WALL_CUTOUT_ANGLE, DEFAULT_WALL_CUTOUT_RADIUS, DEFAULT_WALL_CUTOUT_WIDTH_FRACTION } from "./conventions"
import { scoped } from "@/shared/geometry/scope"
import { DEFAULT_WALL_CUTOUT, DEFAULT_WALL_CUTOUTS, WALL_SIDE_LABELS, cutoutCutter, cutoutErrors, notchErrors, type WallCutout, type WallSide } from "./cutouts"
import { scoopSolids } from "./scoops"

// 70° sides, R5, width L/3, down to the floor. 2 × 1 × 3 bin: 83.5 × 41.5, wall 0.95, body top 21,
// floor 7, lip flat top 24.8, lip inset 2.2 at 21.4 (spec: 0.7 at 45° from inset 2.6).
const W = 83.5
const D = 41.5
const TAN = Math.tan((70 * Math.PI) / 180)
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const params = (cutouts: Partial<Record<WallSide, Partial<WallCutout>>>, patch: Partial<BinParams> = {}): BinParams => ({
  ...DEFAULT_BIN,
  cellsX: 2,
  cellsY: 1,
  ...patch,
  wallCutouts: Object.fromEntries(
    (["front", "back", "left", "right"] as const).map((side) => [side, { ...DEFAULT_WALL_CUTOUT, ...(cutouts[side] ? { enabled: true, ...cutouts[side] } : {}) }])
  ) as BinParams["wallCutouts"],
})
const bin = (p: BinParams) => {
  const m = buildBin(wasm, p, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}

function piecesIn(m: Manifold, z: number, rect: [number, number, number, number], axis: 0 | 1): [number, number][] {
  const slice = m.slice(z)
  const square = wasm.CrossSection.square([rect[2] - rect[0], rect[3] - rect[1]])
  const box = square.translate([rect[0], rect[1]]) as CrossSection
  square.delete()
  const cut = slice.intersect(box)
  const out = cut.toPolygons().map((poly) => {
    const vs = poly.map((v) => v[axis])
    return [Math.min(...vs), Math.max(...vs)] as [number, number]
  })
  for (const c of [slice, box, cut]) c.delete()
  return out.sort((a, b) => a[0] - b[0])
}
const sliceArea = (m: Manifold, z: number) => {
  const s = m.slice(z)
  const a = s.area()
  s.delete()
  return a
}
const frontGap = (m: Manifold, z: number) => {
  const ps = piecesIn(m, z, [-W / 2 - 1, -D / 2 - 1, W / 2 + 1, -D / 2 + 0.5], 0)
  expect(ps).toHaveLength(2)
  return [ps[0][1], ps[1][0]] as const
}

describe("wall cutouts", () => {
  it("defaults; all off by default", () => {
    expect(DEFAULT_WALL_CUTOUT_ANGLE).toBe(70)
    expect(DEFAULT_WALL_CUTOUT_RADIUS).toBe(5)
    expect(DEFAULT_WALL_CUTOUT_WIDTH_FRACTION).toBeCloseTo(1 / 3, 12)
    expect(Object.values(DEFAULT_WALL_CUTOUTS).every((c) => !c.enabled)).toBe(true)
    expect(DEFAULT_BIN.wallCutouts).toEqual(DEFAULT_WALL_CUTOUTS)
  })

  it("front notch: bottom width L/3 at the floor, sides at 70°, centred", () => {
    const m = bin(params({ front: {} }))
    const bw = (W - 2 * 0.95) / 3
    // Bottom rounding tangent: 5 · tan 35° · sin 70° ≈ 3.29 up the side.
    for (const z of [11, 15, 19]) {
      const [a, b] = frontGap(m, z)
      expect(b - a).toBeCloseTo(bw + (2 * (z - 7)) / TAN, 2)
      expect((a + b) / 2).toBeCloseTo(0, 6)
    }
    expect(piecesIn(m, 6.9, [-W / 2 - 1, -D / 2 - 1, W / 2 + 1, -D / 2 + 0.5], 0)).toHaveLength(1)
    const [a, b] = frontGap(m, 7.2)
    expect(b - a).toBeLessThan(bw)
  })

  it("the lip is removed only in the notch's span", () => {
    const plain = bin(params({}))
    const m = bin(params({ front: {}, }))
    const z = 21.4 /** lip band 2.2 thick here, below its top rounding */
    const [a, b] = frontGap(m, z)
    const gap = b - a
    expect(gap).toBeCloseTo((W - 1.9) / 3 + (2 * (z - 7)) / TAN, 2)
    expect(sliceArea(plain, z) - sliceArea(m, z)).toBeCloseTo(gap * 2.2, 2)
    expect(piecesIn(m, z, [-W / 2 - 1, D / 2 - 3, W / 2 + 1, D / 2 + 1], 0)).toHaveLength(1)
    expect(binNotes(params({ front: {} })).map((m) => messageText(m)).join(" ")).toMatch(/empilhamento/)
  })

  it("side walls and offsets: a right-wall notch centred at y = 3, mm units", () => {
    const m = bin(params({ right: { width: 12, widthUnit: "mm", depth: 8, depthUnit: "mm", offset: 3, radius: 2 } }))
    const ps = piecesIn(m, 19, [W / 2 - 0.5, -D / 2 - 1, W / 2 + 1, D / 2 + 1], 1)
    expect(ps).toHaveLength(2)
    const [a, b] = [ps[0][1], ps[1][0]]
    expect((a + b) / 2).toBeCloseTo(3, 6)
    expect(b - a).toBeCloseTo(12 + (2 * (19 - 13)) / TAN, 2)
    // 21 − 8 = 13.
    expect(piecesIn(m, 12.9, [W / 2 - 0.5, -D / 2 - 1, W / 2 + 1, D / 2 + 1], 1)).toHaveLength(1)
  })

  it("1 × 1 default: accepted; the opening at the top edge is the rounded extent the validation uses", () => {
    const p = params({ front: {} }, { cellsX: 1 })
    const m = bin(p)
    const W1 = 41.5
    const ps = piecesIn(m, 24.8 - 1e-3, [-W1 / 2 - 1, -D / 2 - 1, W1 / 2 + 1, -D / 2 + 0.5], 0)
    expect(ps).toHaveLength(2)
    const tw = (W1 - 1.9) / 3 + (2 * (24.8 - 7)) / TAN
    const extent = tw + 2 * 5 * Math.tan((35 * Math.PI) / 180)
    expect(ps[1][0] - ps[0][1]).toBeLessThanOrEqual(extent + 1e-6)
    // 1 µm below the tangent point the arc is √(2 · 5 · 0.001) ≈ 0.1 in from it on each side.
    expect(ps[1][0] - ps[0][1]).toBeGreaterThan(extent - 0.25)
    expect(extent).toBeLessThan(2 * (W1 / 2 - 3.75))
    const parts = m.decompose()
    expect(parts).toHaveLength(1)
    for (const q of parts) q.delete()
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()
  })

  it("closed export mesh; still one solid", () => {
    const m = bin(params({ front: {}, left: { width: 10, widthUnit: "mm", radius: 3 } }))
    const parts = m.decompose()
    expect(parts).toHaveLength(1)
    for (const q of parts) q.delete()
    expect(m.genus()).toBe(0)
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()
  })

  it("validation: never below the floor, both ends kept, no tab or scoop in the way", () => {
    const errs = (c: Partial<Record<WallSide, Partial<WallCutout>>>, patch: Partial<BinParams> = {}) => binParamErrors(params(c, patch))
    expect(errs({ front: {} })).toEqual([])
    expect(errs({ front: { depth: 14.01, depthUnit: "mm" } }).map((m) => messageText(m)).join(" ")).toMatch(/abaixo do piso/)
    expect(errs({ front: { depth: 14, depthUnit: "mm" } })).toEqual([])
    // 26.16 + 2 × 5 · tan 35° = 33.16 fits the 34 straight part.
    expect(errs({ front: {} }, { cellsX: 1 })).toEqual([])
    expect(errs({ front: { offset: 0.4 } }, { cellsX: 1 })).toEqual([])
    expect(errs({ front: { offset: 0.5 } }, { cellsX: 1 }).map((m) => messageText(m)).join(" ")).toMatch(/cantos/)
    expect(errs({ front: { offset: 0.5 } }, { cellsX: 1, wallCutoutAngle: 60 }).map((m) => messageText(m)).join(" ")).toMatch(/cantos/)
    expect(errs({ front: { offset: 25 } }).map((m) => messageText(m)).join(" ")).toMatch(/cantos/)
    expect(errs({ front: { width: 8, widthUnit: "mm" } }).map((m) => messageText(m)).join(" ")).toMatch(/2 × o raio/)
    expect(errs({ front: {} }, { solid: true })).toEqual([])
    expect(errs({ front: { offset: 25 } }, { solid: true })).toEqual([])
    expect(enabledCutouts({ ...DEFAULT_BIN, solid: true, wallCutouts: { ...DEFAULT_WALL_CUTOUTS, front: { ...DEFAULT_WALL_CUTOUT, enabled: true } } })).toEqual([])
    expect(errs({ front: {} }, { vaseMode: true })).toEqual([])
    expect(errs({ front: {}, back: {} }, { vaseMode: true }).map((m) => messageText(m)).join(" ")).toMatch(/só uma parede/)
    expect(errs({ front: {} }, { wallCutoutAngle: 0 })).not.toHaveLength(0)
    // Default sides: tabs on the back (+Y) wall, scoops on the front (−Y).
    expect(errs({ back: {} }, { tabStyle: "full" }).map((m) => messageText(m)).join(" ")).toMatch(/etiqueta/)
    expect(errs({ front: {} }, { tabStyle: "full" })).toEqual([])
    expect(errs({ front: {} }, { scoopStyle: "rounded" }).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(errs({ back: {} }, { scoopStyle: "rounded" })).toEqual([])
    expect(errs({ front: { depth: 0.3 } }, { scoopStyle: "rounded" })).toEqual([])
    expect(errs({ front: {} }, { tabStyle: "full", tabSide: "front" }).map((m) => messageText(m)).join(" ")).toMatch(/etiqueta/)
    expect(errs({ back: {} }, { tabStyle: "full", tabSide: "front" })).toEqual([])
    expect(errs({ left: {} }, { tabStyle: "full", tabSide: "left" }).map((m) => messageText(m)).join(" ")).toMatch(/etiqueta/)
    expect(errs({ right: {} }, { tabStyle: "full", tabSide: "left" })).toEqual([])
    expect(errs({ right: {} }, { scoopStyle: "rounded", scoopSide: "right" }).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(errs({ left: {} }, { scoopStyle: "rounded", scoopSide: "right" })).toEqual([])
    expect(errs({ back: {} }, { scoopStyle: "rounded", scoopSide: "back" }).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(errs({ front: {} }, { scoopStyle: "rounded", scoopSide: "back" })).toEqual([])
  })

  it("checks perpendicular scoops against the actual scoop and notch profiles (no false positive on sloped clearance)", () => {
    // Scoop x ∈ [−40.8, −26.8], top 21; cutout zBottom 8, u0 = −35.66 > −38 straight end: overlaps the scoop's
    // X-span by 8.86 yet stays above the 45° ramp (0 mm³).
    const clear = params(
      { front: { width: 4, widthUnit: "mm", depth: 13, depthUnit: "mm", radius: 2, offset: -25 } },
      { lip: false, wallCutoutAngle: 60, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(clear)).toEqual([])
    const overlapOf = (cfg: BinParams) =>
      scoped((s) => {
        const scoop = s.own(scoopSolids(wasm, binScoops(cfg).scoops, cfg.floorTop, cfg.floorTop - 1, EXPORT_RESOLUTION)!)
        const { shape } = enabledCutouts(cfg)[0]
        const cutter = cutoutCutter(wasm, shape, "front", { x: W, y: D }, cutoutInset(cfg), binEnvelope(cfg).z, EXPORT_RESOLUTION, s)
        return s.own(scoop.intersect(cutter)).volume()
      })
    expect(overlapOf(clear)).toBeLessThan(1e-6)

    const parallel45 = params(
      { front: { width: 4, widthUnit: "mm", depth: 9, depthUnit: "mm", radius: 2, offset: -26 } },
      { lip: false, wallCutoutAngle: 45, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(parallel45)).toEqual([])
    expect(overlapOf(parallel45)).toBeLessThan(1e-6)

    const hitsCloser = params(
      { front: { width: 4, widthUnit: "mm", depth: 13, depthUnit: "mm", radius: 2, offset: -26.5 } },
      { lip: false, wallCutoutAngle: 60, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(hitsCloser).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(overlapOf(hitsCloser)).toBeGreaterThan(0.1)

    const roundedClear = { ...hitsCloser, scoopStyle: "rounded" as const }
    expect(binParamErrors(roundedClear)).toEqual([])
    expect(overlapOf(roundedClear)).toBeLessThan(1e-6)
    const roundedHit = params(
      { front: { width: 4, widthUnit: "mm", depth: 14, depthUnit: "mm", radius: 2, offset: -26.5 } },
      { lip: false, wallCutoutAngle: 60, scoopStyle: "rounded", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(roundedHit).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(overlapOf(roundedHit)).toBeGreaterThan(0.001)

    const sharp90Hit = params(
      { front: { width: 4, widthUnit: "mm", depth: 13, depthUnit: "mm", radius: 0, offset: -25.85 } },
      { lip: false, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(sharp90Hit).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(overlapOf(sharp90Hit)).toBeGreaterThan(0)

    // bw === 2 · radius limit (width 4, R2): collision at depth 8, tangent graze at 7, clear at 6.5.
    const round90Hit = params(
      { front: { width: 4, widthUnit: "mm", depth: 8, depthUnit: "mm", radius: 2, offset: -33 } },
      { lip: false, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(round90Hit).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(overlapOf(round90Hit)).toBeGreaterThan(0.1)

    const round90Graze = params(
      { front: { width: 4, widthUnit: "mm", depth: 7, depthUnit: "mm", radius: 2, offset: -33 } },
      { lip: false, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(round90Graze).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(overlapOf(round90Graze)).toBeGreaterThan(0)

    const round90Clear = params(
      { front: { width: 4, widthUnit: "mm", depth: 6.5, depthUnit: "mm", radius: 2, offset: -33 } },
      { lip: false, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(round90Clear)).toEqual([])
    expect(overlapOf(round90Clear)).toBeLessThan(1e-6)

    // 83°: the analytic arc touches but the built chords clear (0 mm³); 90° sharp grazes a rounded scoop's chord.
    const chordClear83 = params(
      { front: { width: 4, widthUnit: "mm", depth: 6.7411, depthUnit: "mm", radius: 2, offset: -33 } },
      { lip: false, wallCutoutAngle: 83, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(chordClear83)).toEqual([])
    expect(overlapOf(chordClear83)).toBeLessThan(1e-9)

    const chordHit90 = params(
      { front: { width: 4, widthUnit: "mm", depth: 9.093, depthUnit: "mm", radius: 0, offset: -35.442 } },
      { lip: false, wallCutoutAngle: 90, scoopStyle: "rounded", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(chordHit90).map((m) => messageText(m)).join(" ")).toMatch(/concha/)
    expect(overlapOf(chordHit90)).toBeGreaterThan(0)
  })

  it("derives shallow-notch u0/u1 from the actual built extent (not the unclipped nominal fillet)", () => {
    // Straight part [−38, +38]; the shallow notch ends at +35.706, where topWidth/2 + R would claim +39.
    const shallowOk = params(
      { front: { width: 10, widthUnit: "mm", depth: 0.6, depthUnit: "mm", radius: 5, offset: 29 } },
      { lip: false, wallCutoutAngle: 90 }
    )
    const { shape } = enabledCutouts(shallowOk)[0]
    expect(shape.u1).toBeCloseTo(29 + 5 + Math.sqrt(5 * 5 - 4.7 * 4.7), 6)
    expect(shape.u1).toBeLessThan(38)
    expect(binParamErrors(shallowOk)).toEqual([])

    const shallowPastCorner = params(
      { front: { width: 10, widthUnit: "mm", depth: 0.6, depthUnit: "mm", radius: 5, offset: 32 } },
      { lip: false, wallCutoutAngle: 90 }
    )
    expect(binParamErrors(shallowPastCorner).map((m) => messageText(m)).join(" ")).toMatch(/cantos/)
  })
})

describe("cutout messages", () => {
  const frame = { outer: 41.5, inner: 39.1, bodyTop: 21, floorTop: 7, top: 25.4 }
  const deep: WallCutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, depth: 30, depthUnit: "mm" }

  it("name the wall or the divider, in both languages", () => {
    expect(cutoutErrors("back", deep, frame, 35).map((m) => messageText(m))).toEqual([
      "Recorte da parede trás: desceria abaixo do piso (fundo em z = -9 mm, piso em 7 mm).",
    ])
    expect(messageText(cutoutErrors("back", deep, frame, 35)[0], "en")).toBe("Back wall cutout: it would go below the floor (bottom at z = -9 mm, floor at 7 mm).")
    const divider = notchErrors({ kind: "divider", axis: "X", pos: "12,5 mm" }, { ...deep, radius: -1 }, frame, 35)
    expect(divider.map((m) => messageText(m))).toEqual(["Recorte da divisória em X = 12,5 mm: o raio não pode ser negativo."])
    expect(messageText(divider[0], "en")).toBe("Divider cutout at X = 12,5 mm: the radius can’t be negative.")
  })

  it("wall side labels follow the language", () => {
    expect(messageText({ key: WALL_SIDE_LABELS.back })).toBe("trás")
    expect(messageText({ key: WALL_SIDE_LABELS.back }, "en")).toBe("back")
  })
})
