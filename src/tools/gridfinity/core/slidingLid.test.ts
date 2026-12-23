import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { Scope } from "@/shared/geometry/scope"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { applyAffine } from "@/shared/geometry/stl"
import { partObjects } from "@/tools/gridfinity/core/project/objects"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import {
  DEFAULT_BIN,
  binParamErrors as binParamMessages,
  binTabs,
  buildBin,
  buildSlidingLid,
  cavityContext,
  dividerMaxTop,
  seatedFootZOnBin,
  slidingLidPlanOf,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { slidingLidDetents } from "./slidingLid"
import { LEAF, splitEqual, walls, withIds } from "./layout"
import { buildBinParts } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Defaults: thickness 2 × wall = 1.9, clearance 0.1, lip clearance 0.1,
// headroom 0.8. On a 1×1×3 bin (H = 21, wall 0.95): lid top 21 − 0.8 = 20.2, underside 18.3; edge inset 1.05;
// groove down to the wall face from 18.3 to 18.3 + 0.95 + 0.1(√2 − 1) = 19.291421, then 45° to the rail face
// 1.05 + 0.95 − 0.1(√2 − 1) = 1.958579 at 20.3; rails from 18.3 − 0.475 − 1.008579 = 16.816421; front cut to the
// lip depth 2.6 (spec). Stacked seat 7N − 0.35 = 20.65, above the lid top.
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
// Built once, freed after the file.
const kept = new Map<string, Manifold>()
afterAll(() => {
  for (const m of kept.values()) m.delete()
  kept.clear()
})
/** Shared: never delete it. */
function upperBin(cellsX = 1, res: Resolution = EXPORT_RESOLUTION): Manifold {
  const key = `${cellsX}@${res.arcStepDeg}`
  let m = kept.get(key)
  if (!m) {
    m = buildBin(wasm, { ...DEFAULT_BIN, cellsX, cellsY: 1, heightUnits: 3 }, res)
    kept.set(key, m)
  }
  return m
}
const K = Math.SQRT2 - 1
const ONE: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, slidingLid: true }
const params = (patch: Partial<BinParams> = {}): BinParams => ({ ...ONE, ...patch })
const bin = (patch: Partial<BinParams> = {}, res = EXPORT_RESOLUTION) => own(buildBin(wasm, params(patch), res))
const lid = (patch: Partial<BinParams> = {}, clearance?: number, res = EXPORT_RESOLUTION) => own(buildSlidingLid(wasm, params(patch), res, clearance)!)
const plain = (patch: Partial<BinParams> = {}) => own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, ...patch }, EXPORT_RESOLUTION))
function overlap(a: Manifold, b: Manifold, d: [number, number, number] = [0, 0, 0]): number {
  const moved = b.translate(d)
  const both = a.intersect(moved)
  const v = both.volume()
  moved.delete()
  both.delete()
  return v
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
/** Material depth from the right outer face (x = 20.75) at height z, measured over y ∈ [−5, 5]. */
const sideDepth = (m: Manifold, z: number) => material(m, z, 20.75 - 3.5, -5, 20.75, 5) / 10

describe("sliding lid plan", () => {
  it("defaults on a 1×1×3 bin", () => {
    expect(ONE).toMatchObject({ slidingLidThickness: 1.9, slidingLidClearance: 0.1, slidingLidDetent: 0.1, slidingLidHeadroom: 0.8, slidingLidPull: "none" })
    const plan = slidingLidPlanOf(ONE)!
    expect(plan.zTop).toBeCloseTo(20.2, 9)
    expect(plan.zBottom).toBeCloseTo(18.3, 9)
    expect(plan.edge).toBeCloseTo(1.05, 9)
    expect(plan.chamfer).toBeCloseTo(0.95, 9)
    expect(plan.railFace).toBeCloseTo(1.958579, 6)
    expect(plan.ledge).toBeCloseTo(0.475, 9)
    expect(plan.railBottom).toBeCloseTo(16.816421, 6)
    expect(plan.bearing).toBeCloseTo(0.908579, 6)
    // At least the corner radius 3.75 (the side walls straight there).
    expect(plan.frontDepth).toBeCloseTo(3.75, 9)
    // Seat 20.65: the stacked foot's outline (2.95 at its bottom, 45° up) never reaches the 1.96 rail face below 21.
    expect(plan.railClip).toBe(Infinity)
    expect(dividerMaxTop(ONE)).toBeCloseTo(18.3, 9)
  })
})

describe("sliding lid: grooves in the bin", () => {
  it("closed solid; the side's cross-section: rail chamfer, ledge, groove to the wall face (the wall keeps 0.95), 45° roof", () => {
    const b = bin()
    expect(b.status()).toBe("NoError")
    expect(b.genus()).toBe(0)
    expect(sideDepth(b, 16.5)).toBeCloseTo(0.95, 3)
    // Rail chamfer: 0.95 + (z − 16.816421).
    expect(sideDepth(b, 17.3)).toBeCloseTo(0.95 + 17.3 - 16.816421, 3)
    expect(sideDepth(b, 18.1)).toBeCloseTo(1.958579, 3)
    expect(sideDepth(b, 18.5)).toBeCloseTo(0.95, 3)
    expect(sideDepth(b, 19.2)).toBeCloseTo(0.95, 3)
    // Roof: 45° from the wall at 19.291421 to the rail face at 20.3.
    expect(sideDepth(b, 19.6)).toBeCloseTo(0.95 + (19.6 - 18.3 - 0.95 - 0.1 * K), 3)
    expect(sideDepth(b, 20.0) - sideDepth(b, 19.6)).toBeCloseTo(0.4, 3)
    expect(material(b, 18.5, -5, 20.75 - 3.5, 5, 20.75) / 10).toBeCloseTo(0.95, 3)
    expect(material(b, 18.1, -5, 20.75 - 3.5, 5, 20.75) / 10).toBeCloseTo(1.958579, 3)
  })

  it("the front 3.75 is cut across the whole width from the lid's underside up (wall, corners and lip go with the lid); below, the wall stays", () => {
    const b = bin()
    for (const z of [18.4, 20.5, 22, 24]) expect(material(b, z, -21, -20.75, 21, -20.75 + 3.75)).toBeCloseTo(0, 6)
    expect(material(b, 18.2, -10, -20.75, 10, -20.75 + 3) / 20).toBeGreaterThan(0.95 - 1e-3)
    // Across x at the cut: the wall (0.95) at 20.5, the lip (to the vertical, 1.9) at 22, the upper chamfer (4.4 − 3) at 24.
    for (const [z, across] of [
      [20.5, 2.1], // the lip's support chamfer, 0.95 + (20.5 − 19.35)
      [22, 1.9],
      [24, 1.4],
    ]) {
      expect(material(b, z, 15, -17, 21, -16.95) / 0.05, `z = ${z}`).toBeCloseTo(across, 2)
      expect(material(b, z, -21, -17, -15, -16.95) / 0.05).toBeCloseTo(across, 2)
    }
  })
})

describe("sliding lid: the lid along its grooves", () => {
  // Rib 2 × 2.7 from the lid's back end; the R2.7 corner recedes 0.1 after 0.73, plus the rib's half chord ~0.48:
  // free from ~3.9 of travel on.
  const free = (depth: number) => [5, 10, depth / 4, depth / 2, depth - 5, depth + 5]

  for (const [name, patch] of [
    ["1×1×3", {}],
    ["2×1×3", { cellsX: 2 }],
    ["1×2×4, notch", { cellsY: 2, heightUnits: 4, slidingLidPull: "notch" as const }],
  ] as const) {
    it(`${name}: flush at the stop; opening meets only the detent, then the whole travel is free; a lid 0.05 tighter collides`, () => {
      const b = bin(patch)
      const l = lid(patch)
      const ribs = own(slidingLidDetents(wasm, slidingLidPlanOf(params(patch))!, EXPORT_RESOLUTION))
      const noRibs = own(b.subtract(ribs))
      const depth = 42 * (patch.cellsY ?? 1) - 0.5
      expect(overlap(b, l)).toBeLessThan(1e-3)
      expect(l.boundingBox().min[1]).toBeCloseTo(-depth / 2, 6)
      expect(overlap(b, l, [0, 0.05, 0])).toBeGreaterThan(0.01)
      expect(overlap(noRibs, l, [0, 0.05, 0])).toBeGreaterThan(0.01)
      for (const s of [0.3, 1, 2, 3]) {
        const hit = own(b.intersect(own(l.translate([0, -s, 0]))))
        expect(hit.volume(), `detent, s = ${s}`).toBeGreaterThan(1e-3)
        // (The rest are zero-volume pieces of the resting contact at 18.3.)
        const pieces = hit.decompose()
        const real = pieces.filter((piece) => piece.volume() > 1e-6)
        expect(real).toHaveLength(2)
        for (const piece of real) {
          const bb = piece.boundingBox()
          expect(bb.max[0] - bb.min[0], `s = ${s}`).toBeCloseTo(0.1, 3)
        }
        for (const piece of pieces) piece.delete()
        expect(overlap(noRibs, l, [0, -s, 0]), `s = ${s}`).toBeLessThan(1e-3)
      }
      for (const s of free(depth)) expect(overlap(b, l, [0, -s, 0]), `s = ${s}`).toBeLessThan(1e-3)
      const tight = lid(patch, -0.05)
      for (const s of [0, depth / 2]) expect(overlap(noRibs, tight, [0, -s, 0]), `tight, s = ${s}`).toBeGreaterThan(0.01)
      for (const s of [0, 10]) {
        expect(overlap(noRibs, l, [0.08, -s, 0])).toBeLessThan(1e-3)
        expect(overlap(noRibs, l, [0.15, -s, 0])).toBeGreaterThan(0.01)
        // The 45° chamfers meet after 0.1·√2 = 0.1414.
        expect(overlap(b, l, [0, -s, 0.14]), `lift, s = ${s}`).toBeLessThan(1e-3)
        expect(overlap(b, l, [0, -s, 0.145]), `lift, s = ${s}`).toBeGreaterThan(1e-4)
      }
      expect(overlap(b, l, [0, 0, -0.05])).toBeGreaterThan(0.01)
    })
  }

  it("the detent holds the closed lid with a stacked bin: lid and upper bin pushed 0.3 forward together are resisted only by the ribs", () => {
    const b = bin()
    const l = lid()
    const upper = upperBin()
    const plan = slidingLidPlanOf(ONE)!
    // The rib: R = (2 + √2)(0.1 + 0.1) = 0.683, out of the groove face by 0.2, 0.1 into the lid's edge.
    expect(plan.detentRadius).toBeCloseTo(0.682843, 6)
    expect(plan.detentInset + plan.detentRadius).toBeCloseTo(1.05 + 0.1, 9)
    expect(overlap(b, l)).toBeLessThan(1e-3)
    expect(overlap(l, upper, [0, 0, 20.65])).toBeLessThan(1e-3)
    expect(overlap(b, upper, [0, 0, 20.65])).toBeLessThan(1e-3)
    expect(overlap(b, upper, [0, -0.3, 20.65])).toBeLessThan(1e-3)
    expect(overlap(l, upper, [0, -0.3, 20.65])).toBeGreaterThan(0.05)
    expect(overlap(l, upper, [0.21, -0.21, 20.65])).toBeGreaterThan(0.05)
    // At 24, the upper chamfer 4.4 − 3 = 1.4 deep across the front.
    expect(material(l, 24, -5, -20.75, 5, -20.75 + 3.75) / 10).toBeCloseTo(1.4, 2)
    const hit = own(b.intersect(own(l.translate([0, -0.3, 0]))))
    expect(hit.volume()).toBeGreaterThan(1e-3)
    const ribs = own(slidingLidDetents(wasm, plan, EXPORT_RESOLUTION))
    expect(own(hit.subtract(ribs)).volume()).toBeLessThan(1e-6)
  })

  it("printable flat: the export lays the plate on the bed, the front piece up; the plate's whole footprint is the first layer", () => {
    const parts = buildBinParts(wasm, params(), EXPORT_RESOLUTION)
    try {
      expect(parts.map((p) => [p.name, p.role])).toEqual([
        ["", undefined],
        ["tampa deslizante", "lid"],
      ])
      const { mesh } = exportMesh(parts[1].solid, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(zeroAreaCount(mesh)).toBe(0)
      const zs: number[] = []
      for (let i = 0; i < mesh.positions.length; i += 3) zs.push(applyAffine(parts[1].transform!, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]])[2])
      expect(Math.min(...zs)).toBeCloseTo(0, 4)
      expect(Math.max(...zs)).toBeCloseTo(24.8 - 18.3, 4)
      const closed = lid()
      // The plate (41.5 − 2·1.05 wide, from the front face to 1.05 from the back) less two detent notches (~0.05 each).
      expect(material(closed, 18.31, -19.7, -20.75, 19.7, 17)).toBeCloseTo(39.4 * 37.75 - 0.1, 1)
      expect(material(closed, 18.31, -25, -25, 25, 25)).toBeGreaterThan(39.4 * 40.45 - 2 * (1 - Math.PI / 4) * 2.7 * 2.7)
      expect(partObjects({ kind: "bin", params: params() }, DEFAULT_BED_AREA)?.total).toBe(2)
    } finally {
      for (const p of parts) p.solid.delete()
    }
  })

  it("finger notch: 12 × 12, half the lid deep, 1 behind the front piece (3.75)", () => {
    const l = lid({ slidingLidPull: "notch" })
    const plain = lid()
    // At 19.5: inside the notch, above 20.2 − 0.95.
    const y = -20.75 + 3.75 + 1 + 6
    expect(material(plain, 19.5, -5, y - 5, 5, y + 5)).toBeCloseTo(100, 3)
    expect(material(l, 19.5, -5, y - 5, 5, y + 5)).toBeCloseTo(0, 3)
    expect(material(l, 19.0, -5, y - 5, 5, y + 5)).toBeCloseTo(100, 3)
  })
})

describe("sliding lid and the stacking lip", () => {
  const styles: { name: string; patch: Partial<BinParams> }[] = [
    { name: "normal, plano", patch: {} },
    { name: "normal, arredondado", patch: { lipTop: "rounded" } },
    { name: "reduzido", patch: { lipStyle: "reduced" } },
    { name: "mínimo", patch: { lipStyle: "minimum" } },
    { name: "com entalhes (2×1)", patch: { lipNotches: true, cellsX: 2 } },
  ]
  for (const { name, patch } of styles) {
    it(`${name}: with the lid closed a stacked bin seats at 20.65 as on a plain bin, and the lid's lip locates its front`, () => {
      const b = bin(patch)
      const l = lid(patch)
      const cells = patch.cellsX ?? 1
      const upper = upperBin(cells)
      expect(binParamErrors(params(patch))).toEqual([])
      for (const s of [0, 20, 45]) expect(overlap(b, l, [0, -s, 0])).toBeLessThan(1e-3)
      expect(overlap(b, upper, [0, 0, 20.65])).toBeLessThan(1e-3)
      expect(overlap(l, upper, [0, 0, 20.65])).toBeLessThan(1e-3)
      expect(overlap(b, upper, [0, 0, 20.6]) + overlap(l, upper, [0, 0, 20.6])).toBeGreaterThan(0.05)
      // The bin alone has no front lip between the grooves.
      expect(overlap(l, upper, [0, -0.3, 20.65])).toBeGreaterThan(0.05)
      // Lid front piece + bin rebuild the plain bin's lip, but for the lip-clearance gaps.
      const whole = own(b.add(l))
      const ref = plain(patch)
      const zLip = 21 + 3
      const lost = material(ref, zLip, -30 * cells, -25, 30 * cells, 25) - material(whole, zLip, -30 * cells, -25, 30 * cells, 25)
      expect(Math.abs(lost)).toBeLessThan(1e-3)
    })
  }

  it("without a lip: the lid works, nothing above the body", () => {
    const b = bin({ lip: false })
    const l = lid({ lip: false })
    for (const s of [0, 20, 45]) expect(overlap(b, l, [0, -s, 0])).toBeLessThan(1e-3)
    expect(l.boundingBox().max[2]).toBeCloseTo(21, 6)
  })
})

describe("sliding lid with the bin's other features", () => {
  it("internal walls, tabs and scoops stop under the lid (18.3); the lid slides over them", () => {
    let p = params({ cellsX: 2, tabStyle: "full", scoopStyle: "rounded" })
    p = { ...p, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(p)) }
    const b = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    const l = own(buildSlidingLid(wasm, p, EXPORT_RESOLUTION)!)
    expect(binTabs(p).tabs.length).toBe(2)
    for (const s of [0, 20, 45]) expect(overlap(b, l, [0, -s, 0])).toBeLessThan(1e-3)
    expect(material(b, 18.2, -1, -10, 1, 10)).toBeGreaterThan(10)
    expect(material(b, 18.4, -1, -10, 1, 10)).toBeCloseTo(0, 6)
  })

  it("refusals: lid above the stacked foot, rails below the floor, wall cutouts, vase, solid; lowered walls name the lid", () => {
    expect(binParamErrors(params({ slidingLidHeadroom: 0.3 })).join()).toContain("20,65")
    expect(binParamErrors(params({ slidingLidHeadroom: 0.35 }))).toEqual([])
    expect(binParamErrors(params({ floorTop: 17 })).join()).toContain("abaixo do piso")
    expect(binParamErrors(params({ floorTop: 16.8 }))).toEqual([])
    expect(binParamErrors(params({ wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...DEFAULT_WALL_CUTOUT, enabled: true } } })).join()).toContain("O recorte da parede frente corta o encaixe da tampa deslizante")
    expect(binParamErrors(params({ vaseMode: true })).join()).toContain("tampa deslizante")
    expect(binParamErrors(params({ solid: true })).join()).toContain("sólida")
    expect(binParamErrors(params({ slidingLidClearance: -0.1 })).join()).toContain("negativas")
    expect(binParamErrors(params({ slidingLidHeadroom: 0.05 })).join()).toContain("folga da ranhura")
    let p = params({ dividerLowered: true, dividerHeight: 12 })
    p = { ...p, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(p)) }
    expect(binParamErrors(p).join()).toContain("tampa deslizante")
  })

  it("preview builds the same pieces", () => {
    const parts = buildBinParts(wasm, params(), PREVIEW_RESOLUTION)
    try {
      expect(parts).toHaveLength(2)
      for (const p of parts) expect(p.solid.status()).toBe("NoError")
      expect(parts[1].solid.boundingBox().max[1]).toBeLessThan(-20.75)
    } finally {
      for (const p of parts) p.solid.delete()
    }
  })
})

/** Frees the bin and the lid. */
function expectRailsClearOfStackedFoot(patch: Partial<BinParams>) {
  const p = params(patch)
  const label = JSON.stringify(patch)
  const seat = seatedFootZOnBin(p)
  const upper = upperBin(1, PREVIEW_RESOLUTION)
  // Tracked as made, so a throw part-way frees what exists.
  const s = new Scope()
  try {
    const b = s.own(buildBin(wasm, p, PREVIEW_RESOLUTION))
    const l = s.own(buildSlidingLid(wasm, p, PREVIEW_RESOLUTION)!)
    expect(overlap(b, upper, [0, 0, seat]), label).toBeLessThan(1e-3)
    expect(overlap(l, upper, [0, 0, seat]), label).toBeLessThan(1e-3)
    expect(overlap(b, upper, [0, 0, seat - 0.05]) + overlap(l, upper, [0, 0, seat - 0.05]), label).toBeGreaterThan(0.01)
  } finally {
    s.dispose()
  }
}

describe("the rails stay out of a stacked bin's foot", () => {
  // The plan only changes with thickness, wall and headroom; each lip style is in one row.
  it.each([
    ["thick clipped rails: 4 mm lid on 0.95 walls (rail face 3.009)", { slidingLidThickness: 4 }],
    ["lid top at the seat: 1.9 lid, 1.6 walls, 0.35 headroom, minimum lip", { wallThickness: 1.6, slidingLidHeadroom: 0.35, lipStyle: "minimum" as const }],
    ["thin lid on the thickest valid wall: 1 mm lid, 2.4 walls, rounded lip", { slidingLidThickness: 1, wallThickness: 2.4, lipTop: "rounded" as const }],
    ["3 mm lid on 1.6 walls, reduced lip", { slidingLidThickness: 3, wallThickness: 1.6, lipStyle: "reduced" as const }],
    ["unclipped default lid at the least headroom (0.35)", { slidingLidHeadroom: 0.35 }],
  ] as const)("%s: a stacked bin seats with intersection ≈ 0 against the bin and the lid", (_, patch) => {
    expectRailsClearOfStackedFoot({ heightUnits: 4, ...patch })
  })

  it("thick-wall refusal: rails that would reach past the stacked foot's outline are refused", () => {
    for (const patch of [
      { slidingLidThickness: 4, wallThickness: 2.4 },
      { slidingLidThickness: 1.9, wallThickness: 2.4 },
      { slidingLidThickness: 4, wallThickness: 1.6 },
      { slidingLidThickness: 4, slidingLidHeadroom: 0.35 },
    ]) {
      expect(binParamErrors(params({ heightUnits: 4, ...patch })).join(), JSON.stringify(patch)).toContain("guias")
    }
  })

  it("deep: a stacked bin seated over every valid configuration swept: intersection ≈ 0 with the bin and the lid", { tags: ["deep"] }, () => {
    let checked = 0
    let refused = 0
    for (const slidingLidThickness of [1, 1.9, 3, 4]) {
      for (const wallThickness of [0.95, 1.6, 2.4]) {
        for (const slidingLidHeadroom of [0.35, 0.8]) {
          for (const lip of [{}, { lipStyle: "reduced" as const }, { lipStyle: "minimum" as const }, { lipTop: "rounded" as const }]) {
            const patch: Partial<BinParams> = { heightUnits: 4, slidingLidThickness, wallThickness, slidingLidHeadroom, ...lip }
            if (binParamErrors(params(patch)).length) {
              refused++
              continue
            }
            expectRailsClearOfStackedFoot(patch)
            checked++
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(45)
    expect(refused).toBeGreaterThan(0)
  })

  it("Codex's repro: a 4 mm lid on 1×1 and 2×1 bins: the rails follow the foot's 45° above 7N − 0.35 − (3.009 − 2.95)", () => {
    for (const cellsX of [1, 2]) {
      const p = params({ cellsX, slidingLidThickness: 4 })
      expect(binParamErrors(p)).toEqual([])
      const plan = slidingLidPlanOf(p)!
      expect(plan.railFace).toBeCloseTo(1.05 + 2 - 0.1 * K, 6)
      expect(plan.railClip).toBeCloseTo(20.65 - (plan.railFace - 2.95), 6)
      const upper = upperBin(cellsX)
      expect(overlap(bin({ cellsX, slidingLidThickness: 4 }), upper, [0, 0, 20.65])).toBeLessThan(1e-3)
      expect(overlap(bin({ cellsX, slidingLidThickness: 4 }), upper, [0, 0, 20.6])).toBeGreaterThan(0.05)
    }
    expect(binParamErrors(params({ slidingLidThickness: 4, wallThickness: 2.4 })).join()).toContain("guias")
  })
})

describe("removable dividers pass the rails", () => {
  function withPlate(patch: Partial<BinParams>): BinParams {
    let p = params({ cellsX: 2, ...patch })
    p = { ...p, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(p)) }
    return withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
  }
  for (const [name, patch] of [
    ["minimum lip, default lid", { lipStyle: "minimum" as const }],
    ["normal lip, 4 mm lid", { slidingLidThickness: 4 }],
    ["2×2 crossing plates, 3 mm lid", { cellsY: 2, slidingLidThickness: 3, heightUnits: 4 }],
  ] as const) {
    it(`${name}: seated and along the whole straight insertion, no collision with the bin`, () => {
      let p = withPlate(patch)
      if (name.startsWith("2×2")) {
        p = { ...p, layout: splitEqual(p.layout, [0], "y", 2, cavityContext(p)) }
        for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
      }
      expect(binParamErrors(p)).toEqual([])
      const parts = buildBinParts(wasm, p, PREVIEW_RESOLUTION)
      try {
        const body = parts[0].solid
        const plates = parts.filter((x) => x.role === "plate")
        expect(plates.length).toBeGreaterThan(0)
        const top = body.boundingBox().max[2]
        for (const plate of plates) {
          const rise = top + 1 - plate.solid.boundingBox().min[2]
          for (let dz = 0; dz <= rise; dz += 0.5) expect(overlap(body, plate.solid, [0, 0, dz]), `${plate.name}, dz = ${dz}`).toBeLessThan(1e-3)
        }
      } finally {
        for (const x of parts) x.solid.delete()
      }
    })
  }
})

describe("narrow bins", () => {
  it("¼ × 1 with 4 mm walls and a 4 mm lid is refused; the notch must fit; ¼ deep is too short for the detent; ½ × ½ builds", () => {
    const quarterWide = { cellsX: 0.25, cellsY: 1, footDivision: 4 }
    expect(binParamErrors(params({ ...quarterWide, wallThickness: 4, slidingLidThickness: 4 })).join()).toContain("estreita")
    expect(binParamErrors(params(quarterWide))).toEqual([])
    expect(binParamErrors(params({ ...quarterWide, slidingLidPull: "notch" })).join()).toContain("entalhe")
    expect(binParamErrors(params({ cellsX: 0.25, cellsY: 0.25, footDivision: 4 })).join()).toContain("curta")
    const half = { cellsX: 0.5, cellsY: 0.5, footDivision: 2 }
    expect(binParamErrors(params(half))).toEqual([])
    const b = bin(half, PREVIEW_RESOLUTION)
    const l = lid(half, undefined, PREVIEW_RESOLUTION)
    for (const s of [0, 5, 12, 25]) expect(overlap(b, l, [0, -s, 0]), `s = ${s}`).toBeLessThan(1e-3)
  })
})

/** Frees body, lid and ribs. */
function expectDetentHolds(patch: Partial<BinParams>, res: Resolution = PREVIEW_RESOLUTION) {
  const p = params(patch)
  const label = JSON.stringify(patch)
  expect(binParamErrors(p), label).toEqual([])
  const plan = slidingLidPlanOf(p)!
  const corner = Math.max(0, 3.75 - plan.edge)
  expect(plan.depth / 2 - plan.edge - corner - (plan.detentY + plan.detentRadius), label).toBeGreaterThanOrEqual(0.9 - 1e-9)
  // Tracked as made, so a throw part-way frees what exists.
  const s = new Scope()
  try {
    const b = s.own(buildBin(wasm, p, res))
    const l = s.own(buildSlidingLid(wasm, p, res)!)
    const ribs = s.own(slidingLidDetents(wasm, plan, res))
    const hit = s.own(b.intersect(s.own(l.translate([0, -0.3, 0]))))
    expect(overlap(b, l), label).toBeLessThan(1e-3)
    expect(hit.volume(), label).toBeGreaterThan(1e-3)
    expect(s.own(hit.subtract(ribs)).volume(), label).toBeLessThan(1e-6)
  } finally {
    s.dispose()
  }
}

describe("every valid sliding lid has its detent", () => {
  const half = { cellsX: 0.5, cellsY: 0.5, footDivision: 2 }
  // The rib is clamped against the corner with 2 mm walls and 0.3 interference, and with 3.7 walls and 2.5 headroom.
  it.each([
    ["2×1, 2 mm walls, 0.3 interference (rib clamped, rails clipped)", { cellsX: 2, wallThickness: 2, slidingLidDetent: 0.3 }],
    ["½×½ sub-grid, 0.05 interference, 1 mm lid", { ...half, slidingLidThickness: 1, slidingLidDetent: 0.05 }],
    ["½×½ sub-grid, 3.7 walls, 2.5 headroom, 0.3 interference, 1 mm lid (rib clamped)", { ...half, wallThickness: 3.7, slidingLidHeadroom: 2.5, slidingLidThickness: 1, slidingLidDetent: 0.3 }],
  ] as const)("%s: the closed lid is clear; pushed forward 0.3 (lid and body) it meets only the ribs", (_, patch) => {
    expectDetentHolds({ heightUnits: 4, ...patch })
  })

  it("review repro: 1×1×4, 3.7 walls, 2.5 headroom (export): the rib is 1.58 ahead of the lid's back end and holds", () => {
    const patch: Partial<BinParams> = { heightUnits: 4, wallThickness: 3.7, slidingLidHeadroom: 2.5 }
    const plan = slidingLidPlanOf(params(patch))!
    // No corner left (edge 3.8 > 3.75): 0.9 of edge plus the rib radius (2 + √2)(0.1 + 0.1).
    expect(plan.depth / 2 - plan.edge - plan.detentY).toBeCloseTo(0.9 + 0.682843, 5)
    expectDetentHolds(patch, EXPORT_RESOLUTION)
  })

  it("deep: over sizes, walls, headroom, thickness and interference, the lid pushed forward 0.3 (lid and body) meets only the ribs", { tags: ["deep"] }, () => {
    let checked = 0
    for (const size of [{}, { cellsX: 2 }, half]) {
      for (const wallThickness of [0.95, 2, 3.7]) {
        for (const slidingLidHeadroom of [0.8, 2.5]) {
          for (const slidingLidThickness of [1, 1.9]) {
            for (const slidingLidDetent of [0.05, 0.1, 0.3]) {
              const patch: Partial<BinParams> = { heightUnits: 4, ...size, wallThickness, slidingLidHeadroom, slidingLidThickness, slidingLidDetent }
              if (binParamErrors(params(patch)).length) continue
              expectDetentHolds(patch)
              checked++
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(40)
  })
})
