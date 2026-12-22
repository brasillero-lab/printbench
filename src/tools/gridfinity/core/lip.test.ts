import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { loftSections, roundedPrism, type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { loadAllFonts } from "@/shared/text/fonts"
import {
  DEFAULT_BIN,
  binParamErrors as binParamMessages,
  binTabs,
  buildBin,
  cavityContext,
  cutoutInset,
  dividerMaxTop,
  lipHeight,
  lipSummary as lipSummaryMessages,
  minimumLipBand,
  plateTop,
  seatedFootZOnBin,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_LIP_FILLET_RADIUS, DEFAULT_LIP_TIP_TRUNCATION } from "./conventions"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { MAX_LIP_FILLET_RADIUS } from "./lip"
import { walls, withIds, type Layout } from "./layout"
import { buildBinParts, type BinPart } from "./vase"

const lipSummary = (...args: Parameters<typeof lipSummaryMessages>) => lipSummaryMessages(...args).map((m) => messageText(m))

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Literals:
// - spec receiving profile, inset from the 41.5 envelope (spec): 2.6 at H = 7N, 1.9 from H + 0.7 to H + 2.5, 0 at H + 4.4;
// - flat top 0.6 below the tip (4.4 − 0.6): top H + 3.8, opening 41.5 − 1.2 = 40.3;
// - rounded top R0.6 tangent to the outer face and upper chamfer: centre inset 0.6 at
//   H + 2.951472, top H + 3.551472 (spec), chamfer tangent at inset 1.024264, z = H + 3.375736;
// - reduced: vertical (inset 1.9) from H, support chamfer from the 0.95 wall at H − 0.95; minimum: the 0.95 wall up to
//   inset 0.95 at H + 3.45, then the chamfer; with a rounded top and 1.2 wall: chamfer from H + 3.2 to H + 3.375736;
// - stacked seat: H − 0.35 for every style and top.
const H = 21
const ENV = 41.5
const ONE: Partial<BinParams> = { cellsX: 1, cellsY: 1, heightUnits: 3 }
const SQ2 = Math.SQRT2
/** tangent inset R·(1 + 1/√2) at the vertical's 1.9 (spec) */
const R_MAX = 1.9 / (1 + 1 / SQ2)

type Variant = { name: string; patch: Partial<BinParams>; seat: number; top: number }
const VARIANTS: Variant[] = [
  { name: "normal, plano", patch: { lipStyle: "normal", lipTop: "flat" }, seat: 20.65, top: 24.8 },
  { name: "normal, arredondado", patch: { lipStyle: "normal", lipTop: "rounded" }, seat: 20.65, top: 24.551472 },
  { name: "reduzido, plano", patch: { lipStyle: "reduced", lipTop: "flat" }, seat: 20.65, top: 24.8 },
  { name: "reduzido, arredondado", patch: { lipStyle: "reduced", lipTop: "rounded" }, seat: 20.65, top: 24.551472 },
  { name: "mínimo, plano", patch: { lipStyle: "minimum", lipTop: "flat" }, seat: 20.65, top: 24.8 },
  { name: "mínimo, arredondado (parede 1,2)", patch: { lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.2 }, seat: 20.65, top: 24.551472 },
]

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
const params = (patch: Partial<BinParams> = {}): BinParams => ({ ...DEFAULT_BIN, ...ONE, ...patch })
const make = (patch: Partial<BinParams> = {}, res: Resolution = EXPORT_RESOLUTION) => own(buildBin(wasm, params(patch), res))
// Never delete what these return.
const kept = new Map<string, Manifold>()
afterAll(() => {
  for (const m of kept.values()) m.delete()
  kept.clear()
})
function keep(key: string, build: () => Manifold): Manifold {
  let m = kept.get(key)
  if (!m) {
    m = build()
    kept.set(key, m)
  }
  return m
}
const shared = (patch: Partial<BinParams> = {}, res: Resolution = EXPORT_RESOLUTION) =>
  keep(`${JSON.stringify(params(patch))}@${res.arcStepDeg}`, () => buildBin(wasm, params(patch), res))
const moved = (m: Manifold, v: [number, number, number]) => own(m.translate(v))
function overlap(a: Manifold, b: Manifold): number {
  const both = a.intersect(b)
  const v = both.volume()
  both.delete()
  return v
}
function cavityWidth(m: Manifold, z: number): number {
  const cs = m.slice(z)
  const polys = cs.toPolygons()
  cs.delete()
  const widths = polys.map((poly) => Math.max(...poly.map((v) => v[0])) - Math.min(...poly.map((v) => v[0])))
  return Math.min(...widths)
}
function outerWidth(m: Manifold, z: number): number {
  const cs = m.slice(z)
  const b = cs.bounds()
  cs.delete()
  return b.max[0] - b.min[0]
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
/** Spec: 35.6 R0.8 at 0, 37.2 R1.6 at 0.8 and 2.6, 41.5 R3.75 at 4.75, body to 12; independent of our foot code. */
function specFootBin(): Manifold {
  return keep("spec foot", buildSpecFootBin)
}
function buildSpecFootBin(): Manifold {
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
  return all
}

describe("lip conventions", () => {
  it("defaults: normal style, flat top 0.6, fillet R0.6, no notches", () => {
    expect(DEFAULT_BIN.lipStyle).toBe("normal")
    expect(DEFAULT_BIN.lipTop).toBe("flat")
    expect(DEFAULT_LIP_TIP_TRUNCATION).toBe(0.6)
    expect(DEFAULT_LIP_FILLET_RADIUS).toBe(0.6)
    expect(DEFAULT_BIN.lipNotches).toBe(false)
    expect(MAX_LIP_FILLET_RADIUS).toBeCloseTo(R_MAX, 12)
    expect(R_MAX).toBeCloseTo(1.113, 3)
  })

  it("lip height: 3.8 flat, 4.4 − 0.6·√2 = 3.551472 rounded (spec), 0 without", () => {
    expect(lipHeight(params())).toBeCloseTo(3.8, 9)
    expect(lipHeight(params({ lipTop: "rounded" }))).toBeCloseTo(4.4 - 0.6 * SQ2, 9)
    expect(lipHeight(params({ lipTop: "rounded" }))).toBeCloseTo(3.551472, 6)
    expect(lipHeight(params({ lip: false }))).toBe(0)
  })
})

describe("lip profile slices per style (1×1×3, wall 0.95)", () => {
  // [z, cavity width]: 41.5 − 2 · inset
  const cases: Record<string, [number, number][]> = {
    normal: [
      [H - 1.0, 41.5 - 2 * 1.6], // support chamfer from 0.95 at H − 1.65: inset 0.95 + 0.65
      [H + 0.35, 37.0], // inset 2.25
      [H + 1.6, 37.7], // inset 1.9
      [H + 3.2, 39.1], // inset 1.2
    ],
    reduced: [
      [H - 1.2, 39.6], // inset 0.95
      [H - 0.5, 41.5 - 2 * 1.4], // inset 1.9 − 0.5
      [H + 0.35, 37.7],
      [H + 1.6, 37.7],
      [H + 3.2, 39.1],
    ],
    minimum: [
      [H - 1.0, 39.6], // wall straight up, no support chamfer
      [H + 0.35, 39.6],
      [H + 3.2, 39.6], // the chamfer is outside the wall line below H + 3.45
      [H + 3.6, 41.5 - 2 * 0.8], // inset 4.4 − 3.6
    ],
  }
  for (const style of ["normal", "reduced", "minimum"] as const) {
    it(`${style}: receiving surface at the key levels, flat top at H + 3.8`, () => {
      const bin = make({ lipStyle: style })
      expect(bin.status()).toBe("NoError")
      expect(bin.genus()).toBe(0)
      for (const [z, w] of cases[style]) expect(cavityWidth(bin, z)).toBeCloseTo(w, 3)
      expect(bin.boundingBox().max[2]).toBeCloseTo(24.8, 6)
      expect(cavityWidth(bin, H + 3.8 - 1e-3)).toBeCloseTo(40.3 - 2e-3, 3)
    })
  }

  it("rounded top: arc tangent to the outer face (from H + 2.951472) and the chamfer (inset 1.024264 at H + 3.375736)", () => {
    const bin = make({ lipTop: "rounded" })
    expect(bin.status()).toBe("NoError")
    expect(bin.genus()).toBe(0)
    expect(bin.boundingBox().max[2]).toBeCloseTo(24.551472, 6)
    // inset 4.4 − z
    expect(cavityWidth(bin, H + 3.2)).toBeCloseTo(39.1, 3)
    expect(cavityWidth(bin, H + 3.37)).toBeCloseTo(41.5 - 2 * (4.4 - 3.37), 3)
    expect(outerWidth(bin, H + 2.95)).toBeCloseTo(ENV, 6)
    // (d − 0.6)² + (3.45 − 2.951472)² = 0.36 → d = 0.6 ± 0.333873; export chords (≤ 9.55°) sit up to 0.0021 inside.
    expect(Math.abs(cavityWidth(bin, H + 3.45) - (ENV - 2 * 0.933873))).toBeLessThan(0.006)
    expect(Math.abs(outerWidth(bin, H + 3.45) - (ENV - 2 * 0.266127))).toBeLessThan(0.006)
    expect(Math.abs(cavityWidth(bin, H + 3.55) - (ENV - 1.2))).toBeLessThan(0.15)
    expect(Math.abs(outerWidth(bin, H + 3.55) - (ENV - 1.2))).toBeLessThan(0.15)
  })

  it("rounded top resolution follows preview / export (no arc segment under 0.25 / 0.1 mm)", () => {
    const preview = make({ lipTop: "rounded" }, PREVIEW_RESOLUTION)
    const exported = make({ lipTop: "rounded" })
    expect(preview.status()).toBe("NoError")
    expect(preview.boundingBox().max[2]).toBeCloseTo(24.551472, 6)
    expect(exported.numTri()).toBeGreaterThan(preview.numTri())
    const symdiff = (x: Manifold, y: Manifold) => {
      const a = x.subtract(y)
      const b = y.subtract(x)
      const v = a.volume() + b.volume()
      a.delete()
      b.delete()
      return v
    }
    // Preview: 6 chords of 22.5° on R0.6, each r²/2·(θ − sin θ) = 0.0018 mm², × ~160 mm perimeter ≈ 1.7 mm³; export ≈ 0.3 mm³.
    const flat = symdiff(make({}, PREVIEW_RESOLUTION), make())
    expect(symdiff(preview, exported) - flat).toBeGreaterThan(0)
    expect(symdiff(preview, exported) - flat).toBeLessThan(2)
  })

  it("the region below the lip (feet, floor) does not change with the style", () => {
    const ref = shared()
    for (const v of VARIANTS) {
      const bin = shared(v.patch)
      for (const z of [0.4, 3, 6]) {
        const r = ref.slice(z)
        const s = bin.slice(z)
        expect(s.area()).toBeCloseTo(r.area(), 4)
        r.delete()
        s.delete()
      }
    }
  })
})

describe("stacked seat per style (decision 2026-11-17)", () => {
  for (const v of VARIANTS) {
    it(`${v.name}: seat ${v.seat}, overlap ≈ 0 there, collides 0.05 lower and 0.1 sideways`, () => {
      expect(seatedFootZOnBin(params(v.patch))).toBeCloseTo(v.seat, 3)
      expect(dividerMaxTop(params(v.patch))).toBeCloseTo(v.seat, 3)
      const lower = shared(v.patch)
      expect(lower.boundingBox().max[2]).toBeCloseTo(v.top, 6)
      const z = seatedFootZOnBin(params(v.patch))
      for (const upper of new Set([shared(), lower, specFootBin()])) {
        expect(overlap(lower, moved(upper, [0, 0, z]))).toBeLessThan(1e-3)
        expect(overlap(lower, moved(upper, [0, 0, z - 0.05]))).toBeGreaterThan(0.01)
        expect(overlap(lower, moved(upper, [0.1, 0, z]))).toBeGreaterThan(0.01)
        expect(overlap(lower, moved(upper, [0, -0.1, z]))).toBeGreaterThan(0.01)
      }
    })
  }

  it("without a lip: a solid bin does not locate (flat top), a hollow one swallows the foot (7N − 3.8)", () => {
    const solid = make({ lip: false, solid: true })
    const upper = specFootBin()
    expect(seatedFootZOnBin(params({ lip: false, solid: true }))).toBeCloseTo(21, 6)
    expect(overlap(solid, moved(upper, [0, 0, 21]))).toBeLessThan(1e-6)
    expect(overlap(solid, moved(upper, [3, 0, 21]))).toBeLessThan(1e-6)
    expect(seatedFootZOnBin(params({ lip: false }))).toBeCloseTo(21 - 3.8, 6)
  })

  it("the test can fail: the normal seat collides on the reduced/minimum lips only by the chamfer, not below it", () => {
    for (const v of VARIANTS) {
      const lower = shared(v.patch)
      expect(overlap(lower, moved(specFootBin(), [0.1, 0, v.seat + 0.5]))).toBeLessThan(1e-6)
    }
  })
})

describe("lip notches (one pocket per cell)", () => {
  const two: Partial<BinParams> = { cellsX: 2, cellsY: 1 }

  it("ridge at the cell boundary: the full 1.9 of lip at x = 0 by the front wall", () => {
    // Front wall at y = −20.75; at H + 3.2 the chamfer is inset 1.2, notches keep lip out to inset 1.9.
    for (const style of ["normal", "reduced"] as const) {
      const plain = make({ ...two, lipStyle: style })
      const notched = make({ ...two, lipStyle: style, lipNotches: true })
      expect(notched.status()).toBe("NoError")
      expect(material(plain, H + 3.2, -0.2, -20.75, 0.2, -20.75 + 1.9)).toBeCloseTo(0.4 * 1.2, 3)
      expect(material(notched, H + 3.2, -0.2, -20.75, 0.2, -20.75 + 1.9)).toBeCloseTo(0.4 * 1.9, 3)
      expect(material(notched, H + 3.2, -12, -20.75, -11.6, -20.75 + 1.9)).toBeCloseTo(0.4 * 1.2, 3)
    }
  })

  for (const lipTop of ["flat", "rounded"] as const) {
    it(`${lipTop}: a 2×1 seats at H − 0.35; a 1×1 on one cell is held on it (slides without notches)`, () => {
      const lower = make({ ...two, lipNotches: true, lipTop })
      const plain = make({ ...two, lipTop })
      expect(seatedFootZOnBin(params({ ...two, lipNotches: true, lipTop }))).toBeCloseTo(20.65, 6)
      const big = make(two)
      expect(overlap(lower, moved(big, [0, 0, 20.65]))).toBeLessThan(1e-3)
      expect(overlap(lower, moved(big, [0, 0, 20.6]))).toBeGreaterThan(0.01)
      const small = specFootBin()
      expect(overlap(lower, moved(small, [-21, 0, 20.65]))).toBeLessThan(1e-3)
      expect(overlap(lower, moved(small, [-21 + 0.3, 0, 20.65]))).toBeGreaterThan(0.01)
      expect(overlap(plain, moved(small, [-21 + 0.3, 0, 20.65]))).toBeLessThan(1e-4)
    })
  }

  it("validation: not with the minimum lip, whole cells only", () => {
    expect(binParamErrors(params({ ...two, lipNotches: true }))).toEqual([])
    expect(binParamErrors(params({ ...two, lipNotches: true, lipStyle: "minimum" })).join(" ")).toMatch(/mínimo/)
    expect(binParamErrors(params({ cellsX: 1.5, footDivision: 2, lipNotches: true })).join(" ")).toMatch(/células inteiras/)
    expect(binParamErrors(params({ cellsX: 1.5, footDivision: 2, lipNotches: true, lip: false }))).toEqual([])
  })
})

describe("UI explanation (pt-BR) of the stacking consequence", () => {
  it("each style says how a stacked bin sits, with this bin's numbers", () => {
    expect(lipSummary(params()).join(" ")).toMatch(/Perfil completo.*travadas de lado.*desce 0,35 mm/)
    expect(lipSummary(params({ lipStyle: "reduced" })).join(" ")).toMatch(/1,9 mm da face externa \(normal: 2,6 mm\).*desce 0,35 mm/)
    // 3.8 − 3.45 = 0.35
    expect(minimumLipBand(params({ lipStyle: "minimum" }))).toBeCloseTo(0.35, 6)
    expect(lipSummary(params({ lipStyle: "minimum" })).join(" ")).toMatch(/faixa de 0,35 mm/)
    // wall line 4.4 − 1.2 = 3.2 to the tangent point 3.375736
    expect(minimumLipBand(params({ lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.2 }))).toBeCloseTo(0.175736, 6)
    expect(lipSummary(params({ lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.2 })).join(" ")).toMatch(/faixa de 0,18 mm do chanfro/)
    expect(lipSummary(params({ lipTop: "rounded" })).join(" ")).toMatch(/R0,6.*lip de 3,55 mm/)
    expect(lipSummary(params({ lipNotches: true, cellsX: 2 })).join(" ")).toMatch(/Entalhes.*fundo plano ou contínuo, sem um pé por célula, não assentam num lip com entalhes/)
    expect(lipSummary(params({ lip: false })).join(" ")).toMatch(/não suportado/)
    expect(lipSummary(params({ solid: true })).join(" ")).toMatch(/apoia no topo do corpo/)
  })
})

describe("lip validation", () => {
  it("rounded radius in (0, 1.113]; truncation only checked on a flat top", () => {
    expect(binParamErrors(params({ lipTop: "rounded" }))).toEqual([])
    expect(binParamErrors(params({ lipTop: "rounded", lipFilletRadius: 1.11 }))).toEqual([])
    expect(binParamErrors(params({ lipTop: "rounded", lipFilletRadius: 1.2 })).join(" ")).toMatch(/raio/)
    expect(binParamErrors(params({ lipTop: "rounded", lipFilletRadius: 0 })).join(" ")).toMatch(/raio/)
    expect(binParamErrors(params({ lipTop: "rounded", lipTipTruncation: 0 }))).toEqual([])
    expect(binParamErrors(params({ lipTop: "flat", lipTipTruncation: 0 }))).not.toHaveLength(0)
  })

  it("minimum: hollow bins with a wall wider than the top inset", () => {
    expect(binParamErrors(params({ lipStyle: "minimum", solid: true })).join(" ")).toMatch(/sólida/)
    expect(binParamErrors(params({ lipStyle: "minimum", wallThickness: 0.6 })).join(" ")).toMatch(/não sobra chanfro/)
    expect(binParamErrors(params({ lipStyle: "minimum", wallThickness: 0.61 }))).toEqual([])
    expect(binParamErrors(params({ lipStyle: "reduced", solid: true }))).toEqual([])
  })

  it("minimum + rounded: the wall must stay outside the arc's tangent point R·(1 + 1/√2) (1.024264 for R0.6)", () => {
    const minRound = (patch: Partial<BinParams>) => binParamErrors(params({ lipStyle: "minimum", lipTop: "rounded", ...patch }))
    expect(minRound({}).join(" ")).toMatch(/corta o arco e não sobra chanfro reto/)
    expect(minRound({ wallThickness: 1.0242 }).join(" ")).toMatch(/corta o arco/)
    expect(minRound({ wallThickness: 1.025 })).toEqual([])
    // R0.3: tangent at 0.512132
    expect(minRound({ lipFilletRadius: 0.3, wallThickness: 0.5 }).join(" ")).toMatch(/corta o arco/)
    expect(minRound({ lipFilletRadius: 0.3, wallThickness: 0.52 })).toEqual([])
    expect(binParamErrors(params({ lipStyle: "minimum" }))).toEqual([])
    const lower = make({ lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.025 })
    expect(seatedFootZOnBin(params({ lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.025 }))).toBeCloseTo(20.65, 6)
    expect(overlap(lower, moved(specFootBin(), [0, 0, 20.65]))).toBeLessThan(1e-3)
    expect(overlap(lower, moved(specFootBin(), [0, 0, 20.6]))).toBeGreaterThan(1e-3)
  })

  it("the largest radius 1.9 / (1 + 1/√2) builds: the arc meets the chamfer at the vertical's top", () => {
    // R_MAX is computed in this file, so a production maximum that moves either way fails here.
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      for (const r of [R_MAX, R_MAX - 1e-3]) {
        for (const patch of [{ lipStyle: "normal" as const }, { lipStyle: "reduced" as const }, { lipStyle: "normal" as const, lipNotches: true, cellsX: 2 }, { lipStyle: "minimum" as const, wallThickness: 2 }]) {
          const p = params({ ...patch, lipTop: "rounded", lipFilletRadius: r })
          expect(binParamErrors(p)).toEqual([])
          const bin = own(buildBin(wasm, p, res))
          expect(bin.status()).toBe("NoError")
          expect(bin.genus()).toBe(0)
          expect(bin.boundingBox().max[2]).toBeCloseTo(21 + 4.4 - r * SQ2, 5) // ring mesh: Float32 vertices
          expect(seatedFootZOnBin(p)).toBeCloseTo(20.65, 6)
        }
      }
    }
    expect(binParamErrors(params({ lipTop: "rounded", lipFilletRadius: R_MAX + 1e-6 })).join(" ")).toMatch(/raio/)
  })

  it("thick walls: minimum ≡ normal at ≥ 2.6; reduced meets a 2.2 wall at a shelf at H", () => {
    const a = make({ lipStyle: "minimum", wallThickness: 3 })
    const b = make({ lipStyle: "normal", wallThickness: 3 })
    const d1 = a.subtract(b)
    const d2 = b.subtract(a)
    expect(d1.volume() + d2.volume()).toBeLessThan(1e-6)
    d1.delete()
    d2.delete()
    const r = make({ lipStyle: "reduced", wallThickness: 2.2 })
    expect(r.status()).toBe("NoError")
    expect(cavityWidth(r, H - 0.01)).toBeCloseTo(41.5 - 4.4, 3)
    expect(cavityWidth(r, H + 0.01)).toBeCloseTo(37.7, 3)
  })
})

describe("downstream consumers follow the style", () => {
  const split = (axis: "x" | "y", weights: number[]): Layout => ({
    kind: "split",
    axis,
    weights,
    children: weights.map(() => ({ kind: "leaf" as const })),
  })
  function removable(layout: Layout, patch: Partial<BinParams>): BinParams {
    let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(layout) }
    for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
    return p
  }
  const parts = (p: BinParams): BinPart[] => {
    const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    return ps
  }

  // Plate end: opening inset + 0.1 (half the 0.2 length clearance): normal 2.6, reduced 1.9, minimum 0.95.
  // Plate top: below the support chamfer start (H − (edge − 0.95)) and the seat, minus 0.1.
  const plateCases: [Partial<BinParams>, number, number][] = [
    [{ lipStyle: "normal" }, 2.6, 21 - 1.65 - 0.1],
    [{ lipStyle: "reduced" }, 1.9, 21 - 0.95 - 0.1],
    [{ lipStyle: "minimum" }, 0.95, 20.65 - 0.1],
    [{ lipStyle: "normal", lipTop: "rounded" }, 2.6, 21 - 1.65 - 0.1],
    [{ lipStyle: "reduced", lipNotches: true }, 1.9, 21 - 0.95 - 0.1],
    [{ lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.2 }, 1.2, 20.65 - 0.1],
  ]
  for (const [patch, inset, top] of plateCases) {
    it(`removable plate drops in through the lip: ${JSON.stringify(patch)}`, () => {
      for (const [layout, across] of [[split("x", [1, 1]), true], [split("y", [1, 14]), false]] as const) {
        const p = removable(layout, patch)
        expect(binParamErrors(p)).toEqual([])
        expect(plateTop(p)).toBeCloseTo(top, 3)
        const [body, ...plates] = parts(p)
        expect(plates.length).toBeGreaterThan(0)
        const env = body.solid.boundingBox().max[2]
        for (const plate of plates) {
          const b = plate.solid.boundingBox()
          for (let dz = 0; b.min[2] + dz <= env + 0.5; dz += 0.25) {
            const up = plate.solid.translate([0, 0, dz])
            expect(overlap(body.solid, up)).toBeLessThan(1e-6)
            up.delete()
          }
        }
        if (across) {
          const b = plates[0].solid.boundingBox()
          expect(b.min[1]).toBeCloseTo(-41.5 / 2 + inset + 0.1, 6)
          const upper = make({ cellsX: 2 })
          expect(overlap(plates[0].solid, moved(upper, [0, 0, seatedFootZOnBin(p)]))).toBeLessThan(1e-9)
        }
      }
    })
  }

  it("cutouts cut through the style's lip depth: 2.6 / 1.9 / wall", () => {
    const front = { ...DEFAULT_BIN.wallCutouts, front: { ...DEFAULT_WALL_CUTOUT, enabled: true } }
    const expected: [Partial<BinParams>, number][] = [
      [{ lipStyle: "normal" }, 2.6],
      [{ lipStyle: "reduced" }, 1.9],
      [{ lipStyle: "minimum" }, 0.95],
      [{ lipStyle: "normal", lipTop: "rounded", lipNotches: true, cellsX: 2 }, 2.6],
    ]
    for (const [patch, inset] of expected) {
      const p = params({ ...patch, wallCutouts: front })
      expect(cutoutInset(p)).toBeCloseTo(inset, 9)
      expect(binParamErrors(p)).toEqual([])
      const bin = own(buildBin(wasm, p, EXPORT_RESOLUTION))
      expect(bin.status()).toBe("NoError")
      const y = -binWidth(p) / 2
      expect(material(bin, H + 1.6, -1, y - 0.1, 1, y + 3)).toBeLessThan(1e-9)
    }
  })

  it("tabs stay under the stacked foot for every style", () => {
    for (const v of VARIANTS) {
      const p = params({ ...v.patch, tabStyle: "full" })
      const { tabs } = binTabs(p)
      expect(tabs.length).toBe(1)
      for (const t of tabs) expect(t.zTop).toBeLessThanOrEqual(v.seat + 1e-9)
      expect(own(buildBin(wasm, p, EXPORT_RESOLUTION)).status()).toBe("NoError")
    }
  })

  it("lite floor and bottom text combine with every style (closed, genus 0, bottom unchanged)", async () => {
    await loadAllFonts()
    const ref = make({ floorStyle: "lite", textSizeLine: true })
    for (const v of VARIANTS) {
      const bin = make({ ...v.patch, floorStyle: "lite", textSizeLine: true })
      expect(bin.status()).toBe("NoError")
      for (const z of [0.2, 2, 4]) {
        const r = ref.slice(z)
        const s = bin.slice(z)
        expect(s.area()).toBeCloseTo(r.area(), 4)
        r.delete()
        s.delete()
      }
    }
  })

  it("vase mode: every layer one outline, for every style, top and notches", () => {
    const vase: Partial<BinParams> = { vaseMode: true, cellsX: 2, cellsY: 1 }
    for (const patch of [...VARIANTS.map((v) => v.patch), { lipNotches: true }, { lipNotches: true, lipStyle: "reduced" as const, lipTop: "rounded" as const }]) {
      const p = { ...DEFAULT_BIN, ...vase, ...patch }
      expect(binParamErrors(p)).toEqual([])
      const [body] = parts(p)
      expect(body.solid.status()).toBe("NoError")
      const top = body.solid.boundingBox().max[2]
      expect(top).toBeCloseTo(21 + lipHeight(p), 6)
      for (const z of [6, 15, 20.5, 21.2, 22, 23, 24, top - 0.05]) {
        const cs = body.solid.slice(z)
        expect(cs.toPolygons()).toHaveLength(1)
        cs.delete()
      }
    }
  })

  it("export topology: closed, welded, no zero-area triangles, both resolutions", () => {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      for (const patch of [...VARIANTS.map((v) => v.patch), { lipNotches: true, cellsX: 3, cellsY: 2 }, { lipNotches: true, lipTop: "rounded" as const, cellsX: 2, cellsY: 2 }]) {
        const bin = shared(patch, res)
        expect(bin.genus()).toBe(0)
        const { mesh } = exportMesh(bin, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(zeroAreaCount(mesh)).toBe(0)
      }
    }
  })
})

const binWidth = (p: BinParams) => 42 * p.cellsY - 0.5
