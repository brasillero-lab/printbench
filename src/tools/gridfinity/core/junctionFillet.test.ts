import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { cleanMesh, exportMesh, isClosedManifold, toMeshData } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binJunctions,
  binNotes as binNoteMessages,
  binParamErrors as binParamMessages,
  binRemovable,
  buildBin,
  buildSlidingLid,
  cavityContext,
  dividerFillet,
  dividerTop,
  enabledDividerCutouts,
  plateTop,
  withDividerCutout,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_POCKET_ITEM } from "./pockets"
import { compartments, walls, withIds, type Layout } from "./layout"
import { buildBinParts, type BinPart } from "./vase"
import { BENCH_CASES } from "@/tools/gridfinity/bench/cases"
import { loadAllFonts } from "@/shared/text/fonts"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))
const binNotes = (...args: Parameters<typeof binNoteMessages>) => binNoteMessages(...args).map((m) => messageText(m))

// Not in the spec. Radius: a multiple of the inner corner radius, outer R3.75 (spec) less the wall: 3.75 − 0.95 = 2.8;
// ¼× 0.7, ½× 1.4, 1× 2.8; with a 1.5 wall ¼× is 0.5625. 2 × 2 × 3 bin: cavity ±40.8 (83.5 / 2 − 0.95), divider 1.2,
// floor 7, divider top 20.65 (7 × 3 − 0.35). Along the diagonal the arc is R(√2 − 1) from the sharp corner.
const d = 1.2
const FACE = 83.5 / 2 - 0.95
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadAllFonts()
})
const owned: { delete(): void }[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends { delete(): void }>(m: T): T => {
  owned.push(m)
  return m
}
const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({
  kind: "split",
  axis,
  weights,
  children: children ?? weights.map(() => ({ kind: "leaf" as const })),
})
const leaf: Layout = { kind: "leaf" }
const WALL = split("x", [1, 1])
const TEE = split("x", [1, 1], [split("y", [1, 1]), leaf])
const CROSS = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
const bin = (layout: Layout, patch: Partial<BinParams> = {}): BinParams => ({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, ...patch, layout: withIds(layout) })
const body = (p: BinParams): Manifold => own(buildBin(wasm, p, EXPORT_RESOLUTION))
const parts = (p: BinParams): BinPart[] => buildBinParts(wasm, p, EXPORT_RESOLUTION).map((x) => (own(x.solid), x))
function solidAt(m: Manifold, z: number): (x: number, y: number) => boolean {
  const slice = own(m.slice(z))
  return (x, y) => {
    const sq = wasm.CrossSection.square([2e-6, 2e-6], true)
    const at = sq.translate([x, y])
    const hit = slice.intersect(at)
    const a = hit.area()
    for (const k of [sq, at, hit]) k.delete()
    return a > 1e-16
  }
}
function arcDistance(has: (x: number, y: number) => boolean, x: number, y: number, ux: number, uy: number, max: number): number {
  let lo = 0.003
  let hi = max
  expect(has(x + ux * lo, y + uy * lo)).toBe(true)
  expect(has(x + ux * hi, y + uy * hi)).toBe(false)
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2
    if (has(x + ux * mid, y + uy * mid)) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => own(own(wasm.Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0]))
const vol = (m: Manifold) => own(m).volume()
const S = Math.SQRT1_2

describe("fillets at the divider junctions", () => {
  it("radius: a multiple of the inner corner radius (3.75 − wall), ¼ by default; follows the wall", () => {
    expect(DEFAULT_BIN.dividerFilletMode).toBe("quarter")
    expect(dividerFillet(DEFAULT_BIN)).toBeCloseTo(0.7, 12)
    expect(dividerFillet({ ...DEFAULT_BIN, dividerFilletMode: "half" })).toBeCloseTo(1.4, 12)
    expect(dividerFillet({ ...DEFAULT_BIN, dividerFilletMode: "full" })).toBeCloseTo(2.8, 12)
    expect(dividerFillet({ ...DEFAULT_BIN, dividerFilletMode: "off" })).toBe(0)
    expect(dividerFillet({ ...DEFAULT_BIN, dividerFilletMode: "custom", dividerFilletRadius: 0.9 })).toBe(0.9)
    expect(dividerFillet({ ...DEFAULT_BIN, wallThickness: 1.5 })).toBeCloseTo(0.5625, 12)
  })

  // [name, layout, corners: (x, y, direction into the compartment)]
  const sites: [string, Layout, [number, number, number, number][]][] = [
    ["divider meets the outer wall", WALL, [[d / 2, -FACE, 1, 1], [-d / 2, -FACE, -1, 1], [d / 2, FACE, 1, -1], [-d / 2, FACE, -1, -1]]],
    ["T junction (both corners beside the stem; the far side stays flat)", TEE, [[-d / 2, d / 2, -1, 1], [-d / 2, -d / 2, -1, -1]]],
    ["crossing (all four corners)", CROSS, [[d / 2, d / 2, 1, 1], [-d / 2, d / 2, -1, 1], [d / 2, -d / 2, 1, -1], [-d / 2, -d / 2, -1, -1]]],
  ]
  const radii: [string, Partial<BinParams>, number][] = [
    ["¼× 0.7", {}, 0.7],
    ["½× 1.4", { dividerFilletMode: "half" }, 1.4],
    ["1× 2.8", { dividerFilletMode: "full" }, 2.8],
    ["¼× with a 1.5 wall, 0.5625", { wallThickness: 1.5 }, 0.5625],
  ]
  for (const [site, layout, corners] of sites) {
    it.each(radii)(`slice at mid-height shows the quarter circle: ${site}, %s`, (_, patch, R) => {
      const p = bin(layout, patch)
      expect(binParamErrors(p)).toEqual([])
      const face = 83.5 / 2 - p.wallThickness
      const has = solidAt(body(p), (p.floorTop + dividerTop(p)) / 2)
      for (const [x, y0, ux, uy] of corners) {
        const y = Math.abs(y0) === FACE ? Math.sign(y0) * face : y0
        const s = arcDistance(has, x, y, ux * S, uy * S, R)
        expect(s).toBeCloseTo(R * (Math.SQRT2 - 1), 4)
        expect(s * S).toBeCloseTo(R * (1 - S), 4)
        // halfway along a face the fillet stands R(1 − √3/2) ≈ 0.134R off it
        expect(has(x + (ux * R) / 2, y + uy * 0.12 * R)).toBe(true)
        expect(has(x + (ux * R) / 2, y + uy * 0.15 * R)).toBe(false)
        expect(has(x + ux * 0.12 * R, y + (uy * R) / 2)).toBe(true)
        expect(has(x + ux * (R + 0.02), y + uy * 0.02)).toBe(false)
      }
    })
  }

  it("the far side of a T stays flat: no fillet where the through wall continues", () => {
    const has = solidAt(body(bin(TEE, { dividerFilletMode: "full" })), 14)
    for (const y of [-2, 0, 2]) expect(has(d / 2 + 0.02, y)).toBe(false)
  })

  it("full divider height, never along the floor; only inside the corner squares", () => {
    for (const [layout, n] of [[WALL, 4], [TEE, 8], [CROSS, 12]] as const) {
      // WALL 2 compartments × 2; TEE 3 + 3 left, 2 right; CROSS 4 × 3
      for (const [mode, R] of [["quarter", 0.7], ["full", 2.8]] as const) {
        const p = bin(layout, { dividerFilletMode: mode })
        const a = body(p)
        const b = body({ ...p, dividerFilletMode: "off" })
        expect(vol(b.subtract(a))).toBeLessThan(1e-6)
        const added = own(a.subtract(b))
        // (1 − π/4)·R² per corner from the floor top to 20.65; at the outer wall only up to 21 − (2.6 − 0.95) = 19.35.
        const area = (1 - Math.PI / 4) * R * R
        const outer = binJunctions(p).filter((f) => Math.abs(Math.abs(f.y) - FACE) < 1e-6 || Math.abs(Math.abs(f.x) - FACE) < 1e-6).length
        expect(binJunctions(p)).toHaveLength(n)
        expect(added.volume()).toBeGreaterThan(area * ((n - outer) * (dividerTop(p) - p.floorTop) + outer * (19.35 - p.floorTop)) * 0.99)
        expect(added.volume()).toBeLessThan(area * n * (dividerTop(p) - p.floorTop) * 1.02)
        const corners = binJunctions(p).map((f) => {
          const [x0, x1] = f.sx > 0 ? [f.x, f.x + R] : [f.x - R, f.x]
          const [y0, y1] = f.sy > 0 ? [f.y, f.y + R] : [f.y - R, f.y]
          return box(x0, x1, y0, y1, -1, 50)
        })
        expect(vol(added.subtract(own(wasm.Manifold.union(corners))))).toBeLessThan(1e-6)
        expect(vol(added.intersect(box(-60, 60, -60, 60, dividerTop(p) + 1e-3, 40)))).toBeLessThan(1e-6)
        expect(vol(added.intersect(box(-60, 60, -60, 60, -1, p.floorTop - 1e-3)))).toBeLessThan(1e-6)
        if (n > outer) expect(vol(added.intersect(box(-60, 60, -60, 60, dividerTop(p) - 0.1, dividerTop(p))))).toBeGreaterThan(0.1 * area * (n - outer) * 0.99)
      }
    }
  })

  it("the floor junction stays sharp: just above the floor, along the faces away from the corners, nothing", () => {
    const p = bin(WALL, { dividerFilletMode: "full" })
    const has = solidAt(body(p), p.floorTop + 0.02)
    for (const y of [-30, 0, 30]) expect(has(d / 2 + 0.02, y)).toBe(false)
    for (const x of [-30, -10, 10, 30]) expect(has(x, -FACE + 0.02)).toBe(false)
  })

  it("compartment sizes (as the panel reports them) are the rectangles between walls, unchanged", () => {
    for (const mode of ["off", "quarter", "full"] as const) {
      const p = bin(CROSS, { dividerFilletMode: mode })
      expect(compartments(p.layout, cavityContext(p)).map((c) => c.rect)).toEqual(compartments(bin(CROSS).layout, cavityContext(bin(CROSS))).map((c) => c.rect))
    }
  })

  it("the export stays on the fast weld path (no rebuild): as without the fillet, at both resolutions", () => {
    // A 2D merge of walls and fillets moved faces by the 2D rounding and sent this export through the rebuild
    // (+27 % export time), invisible to the closed-mesh checks.
    const heavy = BENCH_CASES.find((c) => c.id === "bin-heavy")!
    for (const part of [heavy.part, heavy.edited]) {
      if (part.kind !== "bin") throw new Error("bin-heavy is a bin")
      for (const res of [EXPORT_RESOLUTION, PREVIEW_RESOLUTION]) {
        for (const mode of ["quarter", "full"] as const) {
          const m = own(buildBin(wasm, { ...part.params, dividerFilletMode: mode }, res))
          expect(isClosedManifold(cleanMesh(toMeshData(m)))).toBe(true)
        }
      }
    }
  })

  it("every part exports closed and the body is one solid: wall, T, crossing, each multiple, with tabs, scoops, magnets", () => {
    for (const layout of [WALL, TEE, CROSS]) {
      for (const mode of ["quarter", "half", "full"] as const) {
        const m = body(bin(layout, { dividerFilletMode: mode, tabStyle: "full", scoopStyle: "rounded", holes: "magnet" }))
        expect(m.status()).toBe("NoError")
        const comps = m.decompose()
        expect(comps).toHaveLength(1)
        for (const q of comps) q.delete()
        const { mesh, warning } = exportMesh(m, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
    }
  })

  describe("where the radius doesn't fit: the multiples are reduced (a note), a custom radius is refused (the largest that fits, rounded down)", () => {
    // cavity x ±40.8, 81.6 − 1.2 = 80.4 between the walls
    const narrow = (patch: Partial<BinParams>) => ({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(split("x", [5, 75.4])) })
    const radii = (p: BinParams) => [...new Set(binJunctions(p).map((f) => Math.round(f.radius * 1000) / 1000))].sort((a, b) => a - b)

    it("beside the cavity's rounded corner: 5 − 2.8 = 2.2 left on the outer wall; 1× reduced there, a custom 2.8 refused", () => {
      const full = narrow({ dividerFilletMode: "full" })
      expect(binParamErrors(full)).toEqual([])
      expect(radii(full)).toEqual([2.2, 2.8])
      expect(binNotes(full)).toContain("Compartimento 1: filete nos cantos das divisórias reduzido para 2,2 mm em 2 cantos (falta espaço para 2,8 mm).")
      expect(binNotes(narrow({ dividerFilletMode: "half" })).join(" ")).not.toMatch(/filete nos cantos/)
      expect(binParamErrors(narrow({ dividerFilletMode: "custom", dividerFilletRadius: 2.8 })).join(" ")).toMatch(
        /Compartimento 1: o filete nos cantos das divisórias \(2,8 mm\) não cabe em 2 cantos .*; cabe no máximo 2,2 mm ali\. Escolha "metade do canto da caixa" \(1,4 mm\), um raio personalizado até 2,2 mm \(o que cabe em toda a caixa\)/
      )
      expect(binParamErrors(narrow({ dividerFilletMode: "custom", dividerFilletRadius: 2.2 }))).toEqual([])
    })

    it("two fillets on one side share it: a 5 compartment between two dividers takes 2.5 each", () => {
      const p = (patch: Partial<BinParams>) => ({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(split("x", [37.1, 5, 37.1])) })
      // 81.6 − 2 × 1.2 = 79.2 shared 37.1 : 5 : 37.1
      expect(binParamErrors(p({ dividerFilletMode: "full" }))).toEqual([])
      expect(binNotes(p({ dividerFilletMode: "full" }))).toContain("Compartimento 2: filete nos cantos das divisórias reduzido para 2,5 mm em 4 cantos (falta espaço para 2,8 mm).")
      expect(binParamErrors(p({ dividerFilletMode: "custom", dividerFilletRadius: 2.8 })).join(" ")).toMatch(/Compartimento 2: .*cabe no máximo 2,5 mm/)
      expect(binParamErrors(p({ dividerFilletMode: "custom", dividerFilletRadius: 2.5 }))).toEqual([])
    })

    it("the limit shown is rounded down, so the radius it suggests validates", () => {
      for (const w of [3.006, 4.2049, 5.0071, 3.3333]) {
        const p = (r: number) => ({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, dividerFilletMode: "custom" as const, dividerFilletRadius: r, layout: withIds(split("x", [w, 80.4 - w])) })
        const msg = binParamErrors(p(2.8)).join(" ")
        const m = /cabe no máximo ([\d,]+) mm/.exec(msg)
        expect(m).not.toBeNull()
        expect(binParamErrors(p(Number(m![1].replace(",", "."))))).toEqual([])
        expect(/até ([\d,]+) mm/.exec(msg)![1]).toBe(m![1])
      }
      // 3.006 − 2.8 = 0.206: "0,2", not the "0,21" plain rounding would show (and refuse).
      expect(binParamErrors({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, dividerFilletMode: "custom", dividerFilletRadius: 2.8, layout: withIds(split("x", [3.006, 80.4 - 3.006])) }).join(" ")).toMatch(/cabe no máximo 0,2 mm/)
    })

    it("layouts valid without the fillet stay valid at every multiple (sweep of narrow compartments by walls, corners and plates)", () => {
      let checked = 0
      const mixed = (layout: Layout, only: number[], cells: [number, number]) => {
        let p: BinParams = { ...DEFAULT_BIN, cellsX: cells[0], cellsY: cells[1], dividerFilletMode: "off", layout: withIds(layout) }
        walls(p.layout, cavityContext(p)).forEach((w, i) => {
          if (only.includes(i)) p = withWallMode(p, w.id, true)
        })
        return p
      }
      for (const w of [1, 1.5, 2, 3, 4, 5, 6, 8]) {
        const layouts: [Layout, number[], [number, number]][] = [
          [split("x", [w, 80.4 - w]), [], [2, 1]],
          [split("x", [37.1, w, 79.2 - 37.1 - w]), [], [2, 1]],
          [split("x", [w, w, 79.2 - 2 * w]), [0], [2, 1]],
          [split("x", [37.1, w, 79.2 - 37.1 - w]), [0], [2, 1]],
          [split("x", [1, 1], [split("y", [w, 80.4 - w]), leaf]), [], [2, 2]],
          [split("x", [1, 1], [split("y", [w, 80.4 - w]), leaf]), [0], [2, 2]],
          [split("y", [w, 80.4 - w], [leaf, split("x", [w, 80.4 - w])]), [], [2, 2]],
        ]
        for (const [layout, only, cells] of layouts) {
          const base = mixed(layout, only, cells)
          if (binParamErrors(base).length) continue
          checked++
          for (const mode of ["full", "half", "quarter"] as const) expect(binParamErrors({ ...base, dividerFilletMode: mode })).toEqual([])
        }
      }
      expect(checked).toBeGreaterThan(40)
    })

    it("a custom radius under 0.1 (the export's shortest curve segment) is none, with a note; tabs and scoops still export clean", () => {
      const p = bin(CROSS, { dividerFilletMode: "custom", dividerFilletRadius: 1e-7, tabStyle: "full", scoopStyle: "rounded" })
      expect(binParamErrors(p)).toEqual([])
      expect(binJunctions(p)).toEqual([])
      expect(binNotes(p)).toContain("Filete nos cantos das divisórias: um raio abaixo de 0,1 mm (o menor segmento de curva do export) não faz filete.")
      expect(binNotes({ ...p, dividerFilletRadius: 0.099 }).join(" ")).not.toMatch(/0,1 mm é menos/)
      expect(dividerFillet({ ...p, dividerFilletRadius: 0.1 })).toBe(0.1)
      for (const r of [1e-7, 0.1]) {
        const { mesh, warning } = exportMesh(body({ ...p, dividerFilletRadius: r }), wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
    })

    it("no room at all in a corner: omitted, with a note", () => {
      // 0.075 per fillet is under the 0.1 minimum.
      const p = (patch: Partial<BinParams>) => ({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(split("x", [37.1, 0.15, 79.2 - 37.1 - 0.15])) })
      expect(binParamErrors(p({ dividerFilletMode: "off" }))).toEqual([])
      expect(binParamErrors(p({}))).toEqual([])
      expect(binNotes(p({})).join(" ")).toMatch(/Compartimento 2: filete nos cantos das divisórias omitido em 4 cantos/)
    })

    it("custom radius and mode checked", () => {
      for (const r of [-1, Number.NaN]) {
        expect(binParamErrors(bin(TEE, { dividerFilletMode: "custom", dividerFilletRadius: r })).join(" ")).toMatch(/raio personalizado deve ser um número ≥ 0/)
      }
      expect(binParamErrors(bin(TEE, { dividerFilletMode: "dome" as never })).join(" ")).toMatch(/opção inválida/)
      expect(binParamErrors(bin(TEE, { dividerFilletRadius: -1 }))).toEqual([])
      expect(binParamErrors({ ...DEFAULT_BIN, dividerFilletMode: "custom", dividerFilletRadius: 99 })).toEqual([])
    })
  })

  describe("removable plates", () => {
    const mixed = (layout: Layout, only: number[], patch: Partial<BinParams> = {}, cells: [number, number] = [2, 2]) => {
      let p: BinParams = { ...DEFAULT_BIN, cellsX: cells[0], cellsY: cells[1], ...patch, layout: withIds(layout) }
      walls(p.layout, cavityContext(p)).forEach((w, i) => {
        if (only.includes(i)) p = withWallMode(p, w.id, true)
      })
      return p
    }

    it("no fillet in a corner a plate forms: a fixed stem ending on a removable plate gets fillets only at the outer wall", () => {
      const p = mixed(TEE, [0])
      expect(binParamErrors(p)).toEqual([])
      const fs = binJunctions(p)
      expect(fs).toHaveLength(2)
      for (const f of fs) expect(f.x).toBeCloseTo(-FACE, 9)
      expect(binJunctions(mixed(CROSS, [0, 1, 2]))).toEqual([])
    })

    it("the channels and the plates' fit don't change: same bin inside every channel and slot, plates seated with no overlap", () => {
      const p = mixed(TEE, [0], { dividerFilletMode: "full" })
      expect(binParamErrors(p)).toEqual([])
      const [a, plate] = parts(p)
      const [b] = parts({ ...p, dividerFilletMode: "off" })
      const plan = binRemovable(p)
      for (const ch of plan.channels) {
        const across: [number, number] = [ch.pos - d / 2 - 0.15, ch.pos + d / 2 + 0.15]
        const [x0, x1, y0, y1] = ch.axis === "x" ? [...across, ...ch.along] : [...ch.along, ...across]
        const k = box(x0, x1, y0, y1, p.floorTop - 1, plateTop(p) + 1)
        const ma = own(a.solid.intersect(k))
        const mb = own(b.solid.intersect(k))
        expect(vol(ma.subtract(mb)) + vol(mb.subtract(ma))).toBeLessThan(1e-6)
      }
      expect(vol(a.solid.intersect(plate.solid))).toBeLessThan(1e-6)
    })

    it("a fixed corner near a plate's rails gets the room left: 5 − 1.35 − 1.4 (rail fillet) = 2.25 (1× reduced, a custom 2.8 refused)", () => {
      const p = (patch: Partial<BinParams>) => mixed(split("x", [37.1, 5, 37.1]), [0], patch, [2, 1])
      expect(binParamErrors(p({ dividerFilletMode: "full" }))).toEqual([])
      expect(binNotes(p({ dividerFilletMode: "full" })).join(" ")).toMatch(/Compartimento 2: filete nos cantos das divisórias reduzido para 2,25 mm em 2 cantos/)
      expect(binParamErrors(p({ dividerFilletMode: "custom", dividerFilletRadius: 2.8 })).join(" ")).toMatch(/Compartimento 2: .*cabe no máximo 2,25 mm/)
      expect(binParamErrors(p({ dividerFilletMode: "custom", dividerFilletRadius: 2.25 }))).toEqual([])
      // With the rail fillet off, the rails alone leave 3.65: 2.8 fits.
      expect(binParamErrors(p({ dividerFilletMode: "full", railFilletMode: "off" }))).toEqual([])
    })
  })

  it("pockets keep clear of the corner fillets: the fillet is reduced to keep the 0.9 wall, never the pocket refused", () => {
    // Pocket 0.9 off both dividers: valid at ¼ (arc (0.9 − 0.205)·√2 ≈ 0.98 off the corner); ½ and 1× are reduced.
    const at = (patch: Partial<BinParams>) =>
      bin(CROSS, { floorTop: 12, ...patch, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", shape: "rect" as const, width: 2, length: 2, clearance: 0, chamfer: 0, depth: 3, x: d / 2 + 0.9 + 1, y: d / 2 + 0.9 + 1 }] })
    for (const mode of ["off", "quarter", "half", "full"] as const) expect(binParamErrors(at({ dividerFilletMode: mode }))).toEqual([])
    const corner = (p: BinParams) => binJunctions(p).find((f) => Math.abs(f.x - d / 2) < 1e-9 && Math.abs(f.y - d / 2) < 1e-9)!
    expect(corner(at({})).radius).toBeCloseTo(0.7, 9)
    for (const mode of ["half", "full"] as const) {
      const r = corner(at({ dividerFilletMode: mode })).radius
      expect(r).toBeGreaterThan(0.7)
      expect(r).toBeLessThan(1.4)
      expect(binNotes(at({ dividerFilletMode: mode })).join(" ")).toMatch(/filete nos cantos das divisórias reduzido para/)
    }
    expect(binParamErrors(at({ dividerFilletMode: "custom", dividerFilletRadius: 1.4 })).join(" ")).toMatch(/cabe no máximo [\d,]+ mm ali/)
  })

  it("divider cutouts: a notch near a junction leaves the fillet the room to it (reduced, never refused); a custom radius is refused", () => {
    const base = bin(TEE)
    const root = walls(base.layout, cavityContext(base)).find((w) => w.path.length === 0)!
    const notch = (offset: number, patch: Partial<BinParams> = {}) =>
      withDividerCutout({ ...base, ...patch }, root.id, { enabled: true, width: 6, widthUnit: "mm", depth: 6, depthUnit: "mm", radius: 2, offset })
    const [n] = enabledDividerCutouts(notch(0))
    const half = (n.shape.u1 - n.shape.u0) / 2
    const offset = d / 2 + 2 + half
    for (const mode of ["off", "quarter", "half", "full"] as const) expect(binParamErrors(notch(offset, { dividerFilletMode: mode }))).toEqual([])
    const full = binJunctions(notch(offset, { dividerFilletMode: "full" })).filter((f) => f.walls.includes(root.id) && f.y > 0 && Math.abs(f.y - d / 2) < 1e-9)
    expect(full.length).toBeGreaterThan(0)
    for (const f of full) expect(f.radius).toBeCloseTo(2, 6)
    expect(binParamErrors(notch(offset, { dividerFilletMode: "custom", dividerFilletRadius: 2.8 })).join(" ")).toMatch(/cabe no máximo 2 mm ali/)
    expect(binParamErrors(notch(offset, { dividerFilletMode: "custom", dividerFilletRadius: 2 }))).toEqual([])
  })

  it("lite floor: the fillets go down into the feet with the dividers, a vertical prism (no overhang)", () => {
    // root wall at x = −40.8 + 60.3 + 0.6 = 20.1; the corner (19.5, 20.7) is in the back-right foot's hollow
    const p = bin(split("x", [3, 1], [split("y", [3, 1]), leaf]), { floorStyle: "lite" })
    expect(binParamErrors(p)).toEqual([])
    const m = body(p)
    for (const z of [3, 14]) {
      const s = arcDistance(solidAt(m, z), 20.1 - d / 2, 20.1 + d / 2, -S, S, 0.7)
      expect(s).toBeCloseTo(0.7 * (Math.SQRT2 - 1), 4)
    }
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()
  })

  it("vase mode: not built (a vase divider is attached at one end only), with a note", () => {
    const p = bin(TEE, { vaseMode: true })
    expect(binParamErrors(p)).toEqual([])
    expect(binJunctions(p)).toEqual([])
    expect(binNotes(p)).toContain("Modo vaso: sem filete nos cantos das divisórias (cada divisória do vaso fica presa numa ponta por camada).")
    expect(binNotes({ ...p, dividerFilletMode: "off" })).not.toContain("Modo vaso: sem filete nos cantos das divisórias (cada divisória do vaso fica presa numa ponta por camada).")
  })

  it("bottom text and the sliding lid: valid, closed, and the closed lid clears the filleted bin", () => {
    const text = bin(CROSS, { dividerFilletMode: "full", textSizeLine: true, textFree: "M3" })
    expect(binParamErrors(text)).toEqual([])
    for (const part of parts(text)) expect(isClosedManifold(exportMesh(part.solid, wasm, "operations").mesh)).toBe(true)
    const lidded = bin(CROSS, { dividerFilletMode: "full", slidingLid: true })
    expect(binParamErrors(lidded)).toEqual([])
    const lid = own(buildSlidingLid(wasm, lidded, EXPORT_RESOLUTION)!)
    expect(vol(body(lidded).intersect(lid))).toBeLessThan(1e-6)
  })
})
