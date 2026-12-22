import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors as binParamMessages, binRemovable, cavityContext, withWallMode, type BinParams } from "./bin"
import { walls, withIds, type Layout } from "./layout"
import type { Plate } from "./removable"
import { buildBinParts } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Under the lip a plate end stands 2.6 − 0.95 + 0.1 = 1.75 off the wall (spec). A stop fills the channel to 0.1 of
// the plate end; the plate slides 0.1 either way and the rails reach 2 + 0.1 past each end, so both ends keep 2 engaged.
const d = 1.2
const c = 0.15
const e = 0.1
const depth = 2
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const leaf: Layout = { kind: "leaf" }
const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({ kind: "split", axis, weights, children: children ?? weights.map(() => leaf) })
function bin(layout: Layout, patch: Partial<BinParams> = {}, only?: number[]): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(layout) }
  walls(p.layout, cavityContext(p)).forEach((w, i) => {
    if (!only || only.includes(i)) p = withWallMode(p, w.id, true)
  })
  return p
}
function overlapVolume(a: Manifold, b: Manifold, move: [number, number, number]): number {
  const moved = b.translate(move)
  const both = a.intersect(moved)
  const v = both.volume()
  moved.delete()
  both.delete()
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
  return out
}

const move = (pl: Plate, along: number, across = 0): [number, number, number] => (pl.axis === "x" ? [across, along, 0] : [along, across, 0])

function railTip(body: Manifold, pl: Plate, end: 0 | 1): number {
  const across: [number, number] = [pl.pos + d / 2 + c + 0.01, pl.pos + d / 2 + c + d - 0.01]
  const along: [number, number] = end === 0 ? [pl.start - 3, pl.start + 10] : [pl.end - 10, pl.end + 3]
  const r: [number, number, number, number] = pl.axis === "x" ? [...across, ...along] : [...along, ...across]
  const pieces = piecesIn(body, 12, r)
  expect(pieces).toHaveLength(1)
  const [a0, a1] = pl.axis === "x" ? [pieces[0][2], pieces[0][3]] : [pieces[0][0], pieces[0][1]]
  return end === 0 ? a1 : a0
}

const CASES: [string, BinParams, number][] = [
  ["between two outer walls", bin(split("x", [1, 1])), 0],
  ["between an outer wall and a fixed divider", bin(split("x", [1, 1], [split("y", [1, 1]), leaf]), { cellsY: 2 }, [1]), 0],
  // 2.6 from the left wall: in the lip's rounded corner.
  ["in the lip's corner zone", bin(split("x", [1, 30])), 0],
  ["lite floor, on pads", bin(split("x", [1, 1]), { floorStyle: "lite" }), 0],
]

describe("plates keep the rail depth engaged at both ends wherever they slide", () => {
  it.each(CASES)("%s", (_, p, k) => {
    expect(binParamErrors(p)).toEqual([])
    const plan = binRemovable(p)
    const pl = plan.plates[k]
    const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    for (const part of ps) owned.push(part.solid)
    const body = ps[0].solid
    const plate = ps[1 + k].solid
    for (const s of [-1, 1]) {
      expect(overlapVolume(body, plate, move(pl, s * e))).toBeLessThan(1e-6)
      expect(overlapVolume(body, plate, move(pl, s * (e + 0.05)))).toBeGreaterThan(0.01)
    }
    const tip0 = railTip(body, pl, 0)
    const tip1 = railTip(body, pl, 1)
    expect(tip0 - (pl.start + e)).toBeGreaterThanOrEqual(depth - 1e-6)
    expect(pl.end - e - tip1).toBeGreaterThanOrEqual(depth - 1e-6)
    expect(tip0 - (pl.start + e)).toBeCloseTo(depth, 6)
    for (const s of [-1, 1]) {
      const moved = plate.translate(move(pl, s * e, c + 0.05))
      const hit = body.intersect(moved)
      owned.push(moved, hit)
      const box = hit.boundingBox()
      const [lo, hi] = pl.axis === "x" ? [box.min[1], box.max[1]] : [box.min[0], box.max[0]]
      expect(lo).toBeLessThan(pl.start + depth + 2 * e)
      expect(hi).toBeGreaterThan(pl.end - depth - 2 * e)
    }
    const b = plate.boundingBox()
    for (let dz = 0.25; b.min[2] + dz <= 24.8 + 0.5; dz += 0.25) expect(overlapVolume(body, plate, [0, 0, dz])).toBeLessThan(1e-6)
    const comps = body.decompose()
    expect(comps).toHaveLength(1)
    for (const q of comps) q.delete()
  })

  it("stops only where the lip keeps the end off its face; the plate between them is unchanged", () => {
    const plan = binRemovable(bin(split("x", [1, 1])))
    const pl = plan.plates[0]
    expect(plan.stops).toHaveLength(2)
    // Front wall face at −41.5 / 2 + 0.95 = −19.8; the stop reaches 1.65 off it, the plate starts 1.75 off it.
    expect(plan.stops[0].y1).toBeCloseTo(-19.8 + 1.65, 9)
    expect(pl.start).toBeCloseTo(-19.8 + 1.75, 9)
    expect(pl.ends.map((q) => q.gap)).toEqual([e, e].map((v) => expect.closeTo(v, 9)))
    expect(pl.ends.map((q) => q.reach)).toEqual([depth + e, depth + e].map((v) => expect.closeTo(v, 9)))
    expect(binRemovable(bin(split("x", [1, 1], [split("y", [1, 1]), leaf]), { cellsY: 2 }, [1])).stops).toHaveLength(1)
    expect(binRemovable(bin(split("x", [1, 1]), { lip: false })).stops).toHaveLength(0)
  })

  it("refused when the plate is too short for both engagements and its travel", () => {
    // 1 × 1, back strip 5.95 deep: 5.95 − 0.1 − 1.75 = 4.1 of plate, under the 2 × (2 + 0.1) = 4.2 it needs.
    const layout = split("y", [39.6 - 1.2 - 5.95, 5.95], [leaf, split("x", [1, 1])])
    const p = bin(layout, { cellsX: 1 }, [1])
    expect(binParamErrors(p).join(" ")).toMatch(/curta demais \(4,1 mm\) para os trilhos das duas pontas \(4,2 mm: o encaixe mais o quanto a placa anda no comprimento\)/)
  })
})
