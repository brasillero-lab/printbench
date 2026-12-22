import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors as binParamMessages, cavityContext, plateTop, withWallMode, type BinParams } from "./bin"
import { DEFAULT_PLATE_NUB_HEIGHT, DEFAULT_PLATE_NUB_INTERFERENCE } from "./conventions"
import { walls, withIds, type Layout } from "./layout"
import { buildBinParts, type BinPart } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Not in the spec. Ridge 0.25 into a slot with 0.15 face clearance → 0.1 interference per face, nub axis 5
// above the floor. Ours: one cylinder of radius (2 + √2)(0.15 + 0.1) = 0.8536, 0.1 into the plate face, 0.25 out of
// the rail face. 2 × 1 × 3 bin: floor 7, nub axis z = 12; divider 1.2.
const d = 1.2
const c = 0.15
const i = 0.1
const R = (2 + Math.SQRT2) * 0.25
const Z = 12
const D = 41.5
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({
  kind: "split",
  axis,
  weights,
  children: children ?? weights.map(() => ({ kind: "leaf" as const })),
})
function nubbed(layout: Layout, patch: Partial<BinParams> = {}): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, plateNubs: true, ...patch, layout: withIds(layout) }
  for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
  return p
}
const parts = (p: BinParams): BinPart[] => {
  const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
  for (const part of ps) owned.push(part.solid)
  return ps
}
function overlap(a: Manifold, b: Manifold, move: [number, number, number] = [0, 0, 0]): Manifold {
  const moved = b.translate(move)
  const both = a.intersect(moved)
  moved.delete()
  owned.push(both)
  return both
}
function inX(m: Manifold, x0: number, x1: number): number {
  const cube = wasm.Manifold.cube([x1 - x0, 1000, 1000])
  const box = cube.translate([x0, -500, -500])
  const cut = m.intersect(box)
  const v = cut.volume()
  for (const x of [cube, box, cut]) x.delete()
  return v
}
function piecesIn(m: Manifold, z: number, r: [number, number, number, number]): [number, number, number, number][] {
  const slice = m.slice(z)
  const square = wasm.CrossSection.square([r[1] - r[0], r[3] - r[2]])
  const box = square.translate([r[0], r[2]]) as CrossSection
  square.delete()
  const cut = slice.intersect(box)
  const out = cut.toPolygons().map((poly) => {
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] as [number, number, number, number]
  })
  for (const x of [slice, box, cut]) x.delete()
  return out.sort((a, b) => a[0] - b[0])
}

describe("retention nubs", () => {
  it("defaults; off by default", () => {
    expect(DEFAULT_PLATE_NUB_INTERFERENCE).toBe(0.1) // 0.25 − 0.15
    expect(DEFAULT_PLATE_NUB_HEIGHT).toBe(5) // nub_pos
    expect(DEFAULT_BIN.plateNubs).toBe(false)
    expect(R).toBeCloseTo(0.8536, 4)
  })

  it("the rails grow a ridge 0.25 into the channel at z = 12; the plate a 0.1 groove, leaving 1.0 ≥ 0.9", () => {
    const p = nubbed(split("x", [1, 1]))
    expect(binParamErrors(p)).toEqual([])
    const [body, plate] = parts(p)
    const face = -D / 2 + 0.95
    // 0.6 + 0.15 − 0.25 = 0.5; past the stop under the lip (up to 1.65 off the wall face).
    const at = piecesIn(body.solid, Z, [-4, 4, face + 1.75, face + 4])
    expect(at).toHaveLength(2)
    expect(at[0][1]).toBeCloseTo(-(d / 2 - i), 3)
    expect(at[1][0]).toBeCloseTo(d / 2 - i, 3)
    // Ridge root: R/√2 = 0.604 above the axis.
    const above = piecesIn(body.solid, Z + 0.65, [-4, 4, face + 1.75, face + 4])
    expect(above[0][1]).toBeCloseTo(-(d / 2 + c), 6)
    const end = piecesIn(plate.solid, Z, [-2, 2, -D / 2, -D / 2 + 4])
    expect(end).toHaveLength(1)
    expect(end[0][1] - end[0][0]).toBeCloseTo(1, 3)
    expect(end[0][1] - end[0][0]).toBeGreaterThanOrEqual(0.9)
    expect(piecesIn(plate.solid, Z, [-2, 2, -5, 5])[0][1] - piecesIn(plate.solid, Z, [-2, 2, -5, 5])[0][0]).toBeCloseTo(d, 6)
    expect(piecesIn(plate.solid, Z + 0.5, [-2, 2, -D / 2, -D / 2 + 4])[0][1]).toBeCloseTo(d / 2, 6)
  })

  it("seats with no overlap; to come out it must pass the ridge with 0.1 per face, never more", () => {
    const p = nubbed(split("x", [1, 1]))
    const [body, plate] = parts(p)
    expect(overlap(body.solid, plate.solid).volume()).toBeLessThan(1e-6)
    const lifted = overlap(body.solid, plate.solid, [0, 0, 2])
    expect(lifted.volume()).toBeGreaterThan(0.05)
    expect(inX(lifted, -(d / 2 - i) - 0.01, d / 2 - i + 0.01)).toBeGreaterThan(1e-4)
    expect(inX(lifted, -(d / 2 - i) + 1e-3, d / 2 - i - 1e-3)).toBeLessThan(1e-9)
    for (const s of [-1, 1]) expect(overlap(body.solid, plate.solid, [0, s * 0.1, 0]).volume()).toBeLessThan(1e-6)
    expect(overlap(body.solid, plate.solid, [c, 0, 0]).volume()).toBeGreaterThan(0.01)
  })

  it("slides in from above: on the way down the only contact is the ridge, at most 0.1 deep per face", () => {
    for (const p of [nubbed(split("x", [1, 1])), nubbed(split("x", [1, 30])), nubbed(split("y", [1, 1]), { cellsY: 2 })]) {
      expect(binParamErrors(p)).toEqual([])
      const [body, plate] = parts(p)
      const axis = p.layout.kind === "split" ? p.layout.axis : "x"
      const b = plate.solid.boundingBox()
      let worst = 0
      for (let dz = 0; b.min[2] + dz <= 24.8 + 0.5; dz += 0.25) {
        const hit = overlap(body.solid, plate.solid, [0, 0, dz])
        const v = hit.volume()
        if (v < 1e-6) continue // seated: the shared groove surface, no volume
        worst = Math.max(worst, v)
        const box = hit.boundingBox()
        expect(box.min[2]).toBeGreaterThan(Z - R - 1e-6)
        expect(box.max[2]).toBeLessThan(Z + R + 1e-6)
        const pos = axis === "x" ? (b.min[0] + b.max[0]) / 2 : (b.min[1] + b.max[1]) / 2
        const core = axis === "x" ? inX(hit, pos - (d / 2 - i) + 1e-3, pos + d / 2 - i - 1e-3) : inY(hit, pos - (d / 2 - i) + 1e-3, pos + d / 2 - i - 1e-3)
        expect(core).toBeLessThan(1e-9)
      }
      expect(worst).toBeGreaterThan(0.01)
    }
  })

  it("validation: positive interference, 0.9 left in the groove, the ridge within the plate", () => {
    const layout = split("x", [1, 1])
    expect(binParamErrors(nubbed(layout, { plateNubInterference: 0.15 }))).toEqual([]) // 1.2 − 0.3 = 0.9
    expect(binParamErrors(nubbed(layout, { plateNubInterference: 0.2 })).join(" ")).toMatch(/sobram 0,8 mm .*parede mínima \(0,9 mm\)/)
    expect(binParamErrors(nubbed(layout, { plateNubInterference: 0 })).join(" ")).toMatch(/interferência deve ser maior que 0/)
    expect(binParamErrors(nubbed(layout, { plateNubHeight: 0.3 })).join(" ")).toMatch(/nervura .* precisa caber/)
    const low = { dividerLowered: true, dividerHeight: 3 }
    expect(binParamErrors(nubbed(layout, low)).join(" ")).toMatch(/nervura/)
    expect(binParamErrors(nubbed(layout, { ...low, plateNubHeight: 1.5 }))).toEqual([])
    expect(plateTop(nubbed(layout, low))).toBeCloseTo(7 + 3 - 0.1, 6)
    expect(binParamErrors(nubbed(layout, { plateNubs: false, plateNubInterference: 0.5 }))).toEqual([])
  })

  it("crossings, lite floor and fixed-divider ends keep the nubs; every part exports closed", () => {
    const cross = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
    for (const p of [
      nubbed(cross, { cellsY: 2 }),
      nubbed(split("x", [1, 1]), { floorStyle: "lite" }),
      nubbed(split("x", [1, 1]), { dividerLowered: true, dividerHeight: 8 }),
    ]) {
      expect(binParamErrors(p)).toEqual([])
      const ps = parts(p)
      const comps = ps[0].solid.decompose()
      expect(comps).toHaveLength(1)
      for (const q of comps) q.delete()
      for (const part of ps) {
        const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
        expect(part.solid.genus()).toBe(0)
      }
      for (const plate of ps.slice(1)) expect(overlap(ps[0].solid, plate.solid).volume()).toBeLessThan(1e-6)
      if (ps.length === 3) expect(overlap(ps[1].solid, ps[2].solid).volume()).toBeLessThan(1e-6)
    }
  })
})

function inY(m: Manifold, y0: number, y1: number): number {
  const cube = wasm.Manifold.cube([1000, y1 - y0, 1000])
  const box = cube.translate([-500, y0, -500])
  const cut = m.intersect(box)
  const v = cut.volume()
  for (const x of [cube, box, cut]) x.delete()
  return v
}
