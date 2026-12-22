import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { transformMesh } from "@/shared/geometry/stl"
import { DEFAULT_BIN, binParamErrors as binParamMessages, binRemovable, cavityContext, withWallMode, type BinParams } from "./bin"
import { walls, withIds, type Layout } from "./layout"
import { buildBinParts, type BinPart } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// The crossing plate moves 0.15 in its slot (0.3 width clearance), so the stem ends 0.15 + 0.1 = 0.25 off its
// face, between two rails: width 1.2, channel 1.2 + 0.3. Rails reach 2 (support thickness) + 0.15 + 0.1 =
// 2.25 past the stem's end. 2 × 2 × 3 bin: cavity ±40.8, divider 1.2, floor 7.
const d = 1.2
const c = 0.15
const e = 0.1
const gap = c + e
const rail = 2
const reach = rail + c + e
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
const leaf: Layout = { kind: "leaf" }
function bin(layout: Layout, patch: Partial<BinParams> = {}, only?: number[]): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, ...patch, layout: withIds(layout) }
  walls(p.layout, cavityContext(p)).forEach((w, i) => {
    if (!only || only.includes(i)) p = withWallMode(p, w.id, true)
  })
  return p
}
const TEE = split("x", [1, 1], [split("y", [1, 1]), leaf])
const parts = (p: BinParams): BinPart[] => {
  const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
  for (const part of ps) owned.push(part.solid)
  return ps
}
function overlapVolume(a: Manifold, b: Manifold, move: [number, number, number] = [0, 0, 0]): number {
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
  return out.sort((a, b) => a[2] - b[2])
}

describe("removable T junctions", () => {
  it("a removable wall ending on a removable one without a partner is a T now, not refused", () => {
    const p = bin(TEE)
    expect(binParamErrors(p)).toEqual([])
    const [bar, stem] = binRemovable(p).plates
    expect(bar.railSide).toBe(-1)
    expect(bar.teeRails).toHaveLength(2)
    expect(stem.ends[1].kind).toBe("tee")
    expect(stem.ends[1].face).toBeCloseTo(-d / 2, 9)
    expect(stem.end).toBeCloseTo(-d / 2 - gap, 9)
    expect(stem.ends[1].reach).toBeCloseTo(reach, 9)
    const ch = binRemovable(p).channels.filter((x) => x.owner === bar.index)
    expect(ch).toEqual([expect.objectContaining({ plate: stem.index, end: 1, axis: "y" })])
    expect(ch[0].pos).toBeCloseTo(0, 9)
  })

  it("the crossing plate carries two rails on its face: 1.2 wide, a 1.5 channel, 2 past the stem's end", () => {
    const [, bar, stem] = parts(bin(TEE))
    const s = piecesIn(bar.solid, 12, [-8, 1, -3, 3])
    expect(s).toHaveLength(1)
    // Past the rail-root fillets (½ of the R2.8 inner corner = 1.4).
    const rails = piecesIn(bar.solid, 12, [-8, -d / 2 - 1.4 - 0.01, -3, 3])
    expect(rails).toHaveLength(2)
    expect(rails[0][2]).toBeCloseTo(-d / 2 - c - d, 6)
    expect(rails[0][3]).toBeCloseTo(-d / 2 - c, 6)
    expect(rails[1][2]).toBeCloseTo(d / 2 + c, 6)
    expect(rails[1][3]).toBeCloseTo(d / 2 + c + d, 6)
    for (const r of rails) expect(r[0]).toBeCloseTo(-d / 2 - gap - reach, 6)
    expect(piecesIn(bar.solid, 12, [d / 2 + 0.01, 4, -3, 3])).toHaveLength(0)
    expect(stem.solid.boundingBox().max[0]).toBeCloseTo(-d / 2 - gap, 6)
  })

  it("seated: no overlap between any two parts; the stem is held in the channel", () => {
    const [body, bar, stem] = parts(bin(TEE))
    expect(overlapVolume(body.solid, bar.solid)).toBeLessThan(1e-6)
    expect(overlapVolume(body.solid, stem.solid)).toBeLessThan(1e-6)
    expect(overlapVolume(bar.solid, stem.solid)).toBeLessThan(1e-6)
    for (const s of [-1, 1]) {
      expect(overlapVolume(bar.solid, stem.solid, [0, s * c, 0])).toBeLessThan(1e-6)
      expect(overlapVolume(bar.solid, stem.solid, [0, s * (c + 0.05), 0])).toBeGreaterThan(0.01)
    }
    expect(overlapVolume(bar.solid, stem.solid, [gap, 0, 0])).toBeLessThan(1e-6)
    expect(overlapVolume(bar.solid, stem.solid, [gap + 0.05, 0, 0])).toBeGreaterThan(0.01)
  })

  it("tolerance extrema: the crossing plate fully towards the stem clears it; fully apart the stem keeps the rail depth engaged", () => {
    for (const depth of [rail, 0.1]) {
      const [body, bar, stem] = parts(bin(TEE, { railDepth: depth }))
      expect(overlapVolume(body.solid, bar.solid, [-c, 0, 0])).toBeLessThan(1e-6)
      expect(overlapVolume(stem.solid, bar.solid, [-c, 0, 0])).toBeLessThan(1e-6)
      expect(overlapVolume(body.solid, bar.solid, [c, 0, 0])).toBeLessThan(1e-6)
      expect(overlapVolume(body.solid, stem.solid, [-e, 0, 0])).toBeLessThan(1e-6)
      expect(overlapVolume(body.solid, stem.solid, [-(e + 0.05), 0, 0])).toBeGreaterThan(0.01)
      const barApart = bar.solid.translate([c, 0, 0])
      const stemApart = stem.solid.translate([-e, 0, 0])
      owned.push(barApart, stemApart)
      expect(stemApart.boundingBox().max[0] - barApart.boundingBox().min[0]).toBeGreaterThanOrEqual(depth - 1e-6)
      expect(overlapVolume(barApart, stemApart, [0, c + 0.05, 0])).toBeGreaterThan(1e-3)
      expect(overlapVolume(barApart, stemApart)).toBeLessThan(1e-6)
    }
  })

  it("drops in from above in either order: no overlap at any height (0.25 mm steps)", () => {
    const [body, bar, stem] = parts(bin(TEE))
    const sweep = (moving: Manifold, fixed: Manifold[]) => {
      let worst = 0
      const b = moving.boundingBox()
      for (let dz = 0; b.min[2] + dz <= 21 + 3.8 + 0.5; dz += 0.25) {
        for (const f of fixed) worst = Math.max(worst, overlapVolume(f, moving, [0, 0, dz]))
      }
      return worst
    }
    expect(sweep(bar.solid, [body.solid])).toBeLessThan(1e-6)
    expect(sweep(stem.solid, [body.solid, bar.solid])).toBeLessThan(1e-6)
    expect(sweep(stem.solid, [body.solid])).toBeLessThan(1e-6)
    expect(sweep(bar.solid, [body.solid, stem.solid])).toBeLessThan(1e-6)
  })

  it("prints flat: the crossing plate lies on its plain face with the rails up, even when lower than plate + rails", () => {
    // 3 above the floor: 2.9 tall, less than 1.2 + 0.25 + 3.9 with the rails.
    for (const patch of [{}, { dividerLowered: true, dividerHeight: 3 }]) {
      const p = bin(TEE, patch)
      expect(binParamErrors(p)).toEqual([])
      const bar = parts(p)[1]
      const placed = transformMesh(exportMesh(bar.solid, wasm, "operations").mesh, bar.transform)
      const { positions: P, indices: I } = placed
      let zMax = -Infinity
      for (let k = 2; k < P.length; k += 3) zMax = Math.max(zMax, P[k])
      let down = 0
      let up = 0
      for (let t = 0; t < I.length; t += 3) {
        const [a, b, cc] = [I[t], I[t + 1], I[t + 2]].map((v) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]])
        const nz = ((b[0] - a[0]) * (cc[1] - a[1]) - (b[1] - a[1]) * (cc[0] - a[0])) / 2
        if ([a, b, cc].every((v) => Math.abs(v[2]) < 1e-4) && nz < 0) down -= nz
        if ([a, b, cc].every((v) => Math.abs(v[2] - zMax) < 1e-4) && nz > 0) up += nz
      }
      const box = bar.solid.boundingBox()
      const length = box.max[1] - box.min[1]
      const height = box.max[2] - box.min[2]
      if (patch.dividerLowered) expect(height).toBeCloseTo(2.9, 6)
      expect(zMax).toBeCloseTo(d + gap + reach, 4)
      expect(down).toBeCloseTo(length * height, 2)
      expect(up).toBeCloseTo(2 * d * height, 2)
    }
  })

  it("refusals: stems on both faces of a plate; rails past the plate's end", () => {
    const both = bin(split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 2])]))
    expect(binParamErrors(both).join(" ")).toMatch(/junções em T dos dois lados; com trilhos nas duas faces a placa não imprime deitada/)
    expect(binParamErrors(bin(split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])))).toEqual([])
    expect(binParamErrors(bin(split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 2])]), {}, [0, 1]))).toEqual([])
    // Lip opening at 39.15.
    const nearEnd = bin(split("x", [1, 1], [split("y", [77.4, 3]), leaf]))
    expect(binParamErrors(nearEnd).join(" ")).toMatch(/junção em T fica perto demais da ponta da divisória 1/)
  })

  it("chains of T junctions, nubs and the lite floor; every part exports closed and lies apart", () => {
    const chain = split("x", [1, 1], [split("y", [1, 1], [leaf, split("x", [1, 1])]), leaf])
    for (const p of [bin(TEE), bin(TEE, { plateNubs: true }), bin(TEE, { floorStyle: "lite" }), bin(chain, { cellsX: 3 })]) {
      expect(binParamErrors(p)).toEqual([])
      const ps = parts(p)
      const comps = ps[0].solid.decompose()
      expect(comps).toHaveLength(1)
      for (const q of comps) q.delete()
      for (const part of ps) {
        const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
      for (let a = 0; a < ps.length; a++) for (let b = a + 1; b < ps.length; b++) expect(overlapVolume(ps[a].solid, ps[b].solid)).toBeLessThan(1e-6)
      const boxes = ps.map((part) => {
        const placed = transformMesh(exportMesh(part.solid, wasm, "operations").mesh, part.transform)
        const min = [Infinity, Infinity, Infinity]
        const max = [-Infinity, -Infinity, -Infinity]
        for (let k = 0; k < placed.positions.length; k++) {
          min[k % 3] = Math.min(min[k % 3], placed.positions[k])
          max[k % 3] = Math.max(max[k % 3], placed.positions[k])
        }
        return { min, max }
      })
      for (const b of boxes) expect(b.min[2]).toBeCloseTo(0, 4)
      for (let a = 0; a < boxes.length; a++) {
        for (let b = a + 1; b < boxes.length; b++) {
          const [u, v] = [boxes[a], boxes[b]]
          expect(u.max[0] <= v.min[0] || v.max[0] <= u.min[0] || u.max[1] <= v.min[1] || v.max[1] <= u.min[1]).toBe(true)
        }
      }
    }
  })

  it("with nubs the stem passes the ridge on the crossing plate's rails, 0.1 per face at most", () => {
    const [, bar, stem] = parts(bin(TEE, { plateNubs: true }))
    expect(overlapVolume(bar.solid, stem.solid)).toBeLessThan(1e-6)
    const moved = stem.solid.translate([0, 0, 2])
    const hit = bar.solid.intersect(moved)
    owned.push(moved, hit)
    expect(hit.volume()).toBeGreaterThan(0.01)
    const cube = wasm.Manifold.cube([1000, 2 * (d / 2 - 0.1) - 2e-3, 1000])
    const core = cube.translate([-500, -(d / 2 - 0.1) + 1e-3, -500])
    const deep = hit.intersect(core)
    owned.push(cube, core, deep)
    expect(deep.volume()).toBeLessThan(1e-9)
  })
})
