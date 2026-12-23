import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { cleanMesh, exportMesh, isClosedManifold, toMeshData } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binChecks,
  binJunctions,
  binNotes as binNoteMessages,
  binParamErrors as binParamMessages,
  binRemovable,
  buildBin,
  cavityContext,
  checkMessages,
  dividerTop,
  enabledCutouts,
  plateTop,
  withDividerCutout,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { walls, withIds, type Layout } from "./layout"
import { DEFAULT_POCKET_ITEM } from "./pockets"
import { filletKeepOut, filletPolygon, filletSegments, quarterProfile } from "./removable"
import { buildBinParts } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))
const binNotes = (...args: Parameters<typeof binNoteMessages>) => binNoteMessages(...args).map((m) => messageText(m))

// A layout that validates with the fillets off validates at every multiple (the fillet shrinks where it doesn't fit,
// with a note): each fillet's fit uses validation's own checks, so the clamp, the custom refusal and validation agree.
// 2 × 2 × 3 bin: cavity ±40.8 (83.5 / 2 − 0.95), dividers 1.2, plates' rails 0.15 + 1.2 off the plate faces.
const d = 1.2
const FACE = 83.5 / 2 - 0.95
const MULTIPLES = ["full", "half", "quarter"] as const
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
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
function make(layout: Layout, only: number[], patch: Partial<BinParams> = {}, cells: [number, number] = [2, 2]): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: cells[0], cellsY: cells[1], railFilletMode: "off", dividerFilletMode: "off", ...patch, layout: withIds(layout) }
  walls(p.layout, cavityContext(p)).forEach((w, i) => {
    if (only.includes(i)) p = withWallMode(p, w.id, true)
  })
  return p
}
const pocket = (x: number, y: number, id = "p1") => ({ ...DEFAULT_POCKET_ITEM, id, shape: "rect" as const, width: 2, length: 2, clearance: 0, chamfer: 0, depth: 3, x, y })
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
const fastWeld = (p: BinParams, res: Resolution) => isClosedManifold(cleanMesh(toMeshData(own(buildBin(wasm, p, res)))))

describe("the governing rule: valid with the fillets off ⇒ valid at every multiple", () => {
  it("Codex's repro of 9c26fcd: a 0.6 divider, a 6 mm notch 0.65 past the T, valid with the default ¼ and at every multiple", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsY: 2, dividerThickness: 0.6, layout: withIds(split("x", [1, 1], [split("y", [1, 1]), leaf])) }
    const root = walls(base.layout, cavityContext(base)).find((w) => w.path.length === 0)!
    const p = withDividerCutout(base, root.id, { enabled: true, width: 6, widthUnit: "mm", depth: 6, depthUnit: "mm", radius: 2, offset: 7.534236482016634 })
    expect(p.dividerThickness).toBe(0.6)
    expect(p.dividerFilletMode).toBe("quarter")
    expect(binParamErrors({ ...p, dividerFilletMode: "off" })).toEqual([])
    for (const mode of MULTIPLES) expect(binParamErrors({ ...p, dividerFilletMode: mode })).toEqual([])
    // 0.65, less than ¼'s 0.7
    const near = binJunctions(p).filter((f) => f.radius < 0.7 - 1e-9)
    expect(near.length).toBeGreaterThan(0)
    for (const f of near) expect(f.radius).toBeCloseTo(0.65, 2)
    expect(binNotes(p).join(" ")).toMatch(/filete nos cantos das divisórias reduzido para 0,6\d? mm/)
  })

  it("Codex's rail repros: a pocket 2.1 off a rail, an 8 mm notch 8 mm along the crossing plate (valid with the fillets off), valid at every multiple", () => {
    const withPocket = make(split("x", [1, 1]), [0], { floorTop: 12, pocketItems: [pocket(-5.05, -38.4)] })
    expect(binParamErrors(withPocket)).toEqual([])
    for (const mode of MULTIPLES) expect(binParamErrors({ ...withPocket, railFilletMode: mode })).toEqual([])
    const tee = make(split("x", [1, 1], [split("y", [1, 1]), leaf]), [0, 1])
    const bar = walls(tee.layout, cavityContext(tee)).find((w) => w.path.length === 0)!
    // As close to the T (rails at y ±1.95) as is valid without fillets.
    const notched = (offset: number) => withDividerCutout(tee, bar.id, { enabled: true, width: 8, widthUnit: "mm", depth: 3, depthUnit: "mm", radius: 1, offset })
    const offsets = Array.from({ length: 80 }, (_, k) => 4 + k * 0.1).filter((o) => binParamErrors(notched(o)).length === 0)
    expect(offsets.length).toBeGreaterThan(0)
    for (const o of offsets.slice(0, 5)) for (const mode of MULTIPLES) expect(binParamErrors({ ...notched(o), railFilletMode: mode })).toEqual([])
  })

  it("sweep: pockets, divider notches and wall cutouts near the junctions and rails, both fillets at every multiple", () => {
    let checked = 0
    const layouts: [Layout, number[][]][] = [
      [split("x", [1, 1]), [[], [0]]],
      [split("x", [1, 1], [split("y", [1, 1]), leaf]), [[], [0], [0, 1], [1]]],
      [split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])]), [[], [0]]],
      [split("x", [37.1, 5, 37.1]), [[], [0], [0, 1]]],
    ]
    const pockets = [
      [],
      ...[0.9, 1.05, 1.3, 1.6].flatMap((g) => [[pocket(d / 2 + g + 1, d / 2 + g + 1)], [pocket(1.95 + g + 1, -FACE + g + 1)], [pocket(-1.95 - g - 1, -FACE + g + 1.4)]]),
    ]
    for (const [layout, removable] of layouts) {
      for (const only of removable) {
        for (const items of pockets) {
          const base = make(layout, only, { floorTop: 12, pocketItems: items })
          const w0 = walls(base.layout, cavityContext(base))[0]
          const variants: BinParams[] = [base]
          for (const offset of [3.4, 4.2, 5.1, 6.3]) {
            variants.push(withDividerCutout(base, w0.id, { enabled: true, width: 4, widthUnit: "mm", depth: 5, depthUnit: "mm", radius: 1.5, offset }))
          }
          for (const offset of [-8.2, 0, 8.2]) {
            const cut = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 6, widthUnit: "mm" as const, depth: 6, depthUnit: "mm" as const, radius: 2, offset }
            variants.push({ ...base, wallCutouts: { ...base.wallCutouts, front: cut } })
          }
          for (const v of variants) {
            if (binParamErrors(v).length) continue
            checked++
            for (const rail of MULTIPLES) for (const div of MULTIPLES) expect(binParamErrors({ ...v, railFilletMode: rail, dividerFilletMode: div })).toEqual([])
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(150)
  })
})

describe("the governing rule on a lite floor", () => {
  it("sweep: T junctions near thin screw bosses (cut back under a plate) stay valid at every multiple", () => {
    // Lite, floor 6.9 over the 6 mm screw: under 0.95 of cap, so a plate's slot (T fillets included) must keep 1.5 + 0.95
    // off the boss sites (±8, ±34).
    let checked = 0
    for (const floorTop of [6.9]) {
      for (let a = 26; a <= 40; a += 0.5) {
        for (let b = 28; b <= 37; b += 0.5) {
          const p = make(split("y", [b, 80.4 - b], [leaf, split("x", [a, 80.4 - a])]), [0, 1], { floorStyle: "lite", holes: "magnet+screw", floorTop })
          if (binParamErrors(p).length) continue
          checked++
          for (const mode of MULTIPLES) expect(binParamErrors({ ...p, railFilletMode: mode })).toEqual([])
        }
      }
    }
    expect(checked).toBeGreaterThan(100)
  })
})

describe("geometry follow-ups", () => {
  it("exports stay on the fast weld path: lite (fillets off and on), nubs, slide, T, lip styles, scoops and tabs, both resolutions", () => {
    const cases: BinParams[] = [
      // Fillets off once exported 268 zero-area triangles with the pads built in 2D.
      make(split("x", [5, 75.4]), [0], { floorStyle: "lite" }),
      make(split("x", [5, 75.4]), [0], { floorStyle: "lite", railFilletMode: "half" }),
      // 2D-merged rails once moved faces ~3.6e-9.
      make(split("x", [5, 5, 69.2]), [0, 1], { scoopStyle: "rounded", railFilletMode: "half", dividerFilletMode: "quarter" }),
      make(split("x", [1, 1]), [0], { plateNubs: true, railFilletMode: "half" }),
      make(split("x", [1, 30]), [0], { railFilletMode: "half" }),
      make(split("x", [1, 1], [split("y", [1, 1]), leaf]), [0, 1], { railFilletMode: "full", tabStyle: "full", scoopStyle: "rounded" }),
      make(split("x", [1, 1], [split("y", [1, 1]), leaf]), [0], { railFilletMode: "half", dividerFilletMode: "half", tabStyle: "left", scoopStyle: "chamfered" }),
      make(split("x", [1, 1]), [0], { lipStyle: "reduced", railFilletMode: "half", tabStyle: "full" }),
      make(split("x", [1, 1]), [0], { lipStyle: "minimum", railFilletMode: "half", scoopStyle: "rounded" }),
    ]
    for (const p of cases) {
      expect(binParamErrors(p)).toEqual([])
      for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) expect(fastWeld(p, res)).toBe(true)
      expect(exportMesh(own(buildBin(wasm, p, EXPORT_RESOLUTION)), wasm, "operations").warning).toBeUndefined()
    }
  })

  it("two T junctions' keep-outs together leave no tab tip under 0.9 (Codex: 1.80 → 0.517)", () => {
    const p = make(split("y", [1, 1], [leaf, split("x", [37.1, 5, 37.1])]), [0, 1, 2], { tabStyle: "full", tabDepth: 40, plateWidthClearance: 0.4, railFilletMode: "half" })
    expect(binParamErrors(p)).toEqual([])
    const [body] = buildBinParts(wasm, p, EXPORT_RESOLUTION).map((x) => own(x.solid) && x)
    const k = own(own(wasm.Manifold.cube([5, 3.2, 30])).translate([-2.5, 0.8, p.floorTop + 1]))
    const pieces = own(body.solid.intersect(k)).decompose()
    const widths = pieces.map((m) => {
      const b = m.boundingBox()
      const v = m.volume()
      m.delete()
      return v > 1e-6 ? b.max[0] - b.min[0] : Infinity
    })
    expect(widths.some((w) => w < Infinity)).toBe(true)
    for (const w of widths) expect(w).toBeGreaterThanOrEqual(0.9 - 1e-6)
  })

  it("a T fillet never touches a tab wherever its plate sits (0.3 width / 0.4 length clearance, shifts ±0.2 along, ±0.15 across)", () => {
    // Left tab 2.95 wide, 38.75 deep, 10°. At 0.8 (0.4 travel, more than the arc envelope's slack) the keep-out must
    // follow the travel, not the 0.15 clearance.
    for (const [tabStyle, length] of [["left", 0.4], ["full", 0.4], ["full", 0.8]] as const) {
    const p = make(split("y", [1, 1], [leaf, split("x", [1, 1])]), [0, 1], { tabStyle, tabWidth: 2.95, tabDepth: 38.75, tabAngle: 10, plateLengthClearance: length })
    const t = length / 2
    // tab region x 0.6 … 3.55, from its front 2.05 back
    const overlaps = (q: BinParams) => {
      expect(binParamErrors(q)).toEqual([])
      const ps = buildBinParts(wasm, q, EXPORT_RESOLUTION).map((x) => (own(x.solid), x))
      const tab = own(own(wasm.Manifold.cube([40.2, 38.75, 30])).translate([0.6, 2.05, q.floorTop]))
      const body = own(ps[0].solid.intersect(tab))
      const bar = ps.find((x) => x.name === "divisória 1")!.solid
      return [-t, 0, t].flatMap((dx) => [-0.15, 0, 0.15].map((dy) => own(body.intersect(own(bar.translate([dx, dy, 0])))).volume()))
    }
    // The T's rails alone touch the tab by 6e-5 mm³ at a 0.2 shift; the fillet must add nothing.
    const off = overlaps({ ...p, railFilletMode: "off" })
    const half = overlaps({ ...p, railFilletMode: "half" })
    half.forEach((v, i) => expect(v).toBeLessThan(off[i] + 1e-6))
    }
  })

  it("a T fillet's keep-out covers its built profile at both resolutions wherever the plate sits (every vertex, shifted by the travel)", () => {
    for (const length of [0.2, 0.4, 0.8]) {
      const p = make(split("y", [1, 1], [leaf, split("x", [1, 1])]), [0, 1], { plateLengthClearance: length, railFilletMode: "half" })
      const plan = binRemovable(p)
      const tees = plan.fillets.filter((f) => f.owner !== null && f.radius > 0)
      expect(tees.length).toBe(2)
      for (const f of tees) {
        const strips = filletKeepOut(f)
        expect(f.travel!.across).toBeCloseTo(Math.max(0.15, length / 2), 9)
        const [ta, tb] = [f.travel!.across, f.travel!.along]
        for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
          for (const [x, y] of filletPolygon(f, filletSegments(f.radius, res))) {
            if (y < f.along + 1e-9 || Math.abs(x - f.across) < 1e-9 || (x - f.across) * f.out < 0) continue
            for (const dx of [-ta, 0, ta]) for (const dy of [-tb, 0, tb]) {
              expect(strips.some((r) => x + dx >= r.x0 - 1e-9 && x + dx <= r.x1 + 1e-9 && y + dy >= r.y0 - 1e-9 && y + dy <= r.y1 + 1e-9)).toBe(true)
            }
          }
        }
      }
    }
  })

  it("the custom radius suggested is the bin-wide room: 5 / 5 / 69.2 names 0,85 everywhere, and 0,85 validates", () => {
    const p = (r: number) => make(split("x", [5, 5, 69.2]), [0, 1], { railFilletMode: "custom", railFilletRadius: r }, [2, 1])
    // One check per plate: its head sentence, then the advice as a detail.
    const msgs = binChecks(p(1.4)).map((c) => checkMessages(c).map((m) => messageText(m)).join(" "))
    expect(msgs).toHaveLength(2)
    expect(binChecks(p(1.4)).map((c) => c.details?.map((m) => messageText(m, "en")))).toEqual([
      ['Choose "a quarter of the bin corner" (0,7 mm), a custom radius up to 0,85 mm (what fits the whole bin) or turn off the fillet.'],
      ['Choose "a quarter of the bin corner" (0,7 mm), a custom radius up to 0,85 mm (what fits the whole bin) or turn off the fillet.'],
    ])
    expect(msgs[0]).toMatch(/Divisória removível 1: .*cabe no máximo 0,85 mm ali\. .*até 0,85 mm \(o que cabe em toda a caixa\)/)
    expect(msgs[1]).toMatch(/Divisória removível 2: .*cabe no máximo 1,15 mm ali\. .*até 0,85 mm \(o que cabe em toda a caixa\)/)
    expect(binParamErrors(p(0.85))).toEqual([])
  })

  it("near-edge, default fillets: a 2 × 1 × 3 split 5 : 5 : 69.2 keeps its exact per-corner radii and notes, removable or fixed", () => {
    // 81.6 − 2 × 1.2 = 79.2 shared 5 : 5 : 69.2; rails ½ = 1.4, corners ¼ = 0.7
    const row = (removable: boolean): BinParams => {
      let p: BinParams = { ...DEFAULT_BIN, layout: withIds(split("x", [5, 5, 69.2])) }
      if (removable) for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
      return p
    }
    // Beside the left wall the R2.8 cavity corner leaves 5 − 1.35 − 2.8 = 0.85; between the plates 2.3 / 2 = 1.15; else 1.4.
    const plates = row(true)
    expect(binParamErrors(plates)).toEqual([])
    const radii = binRemovable(plates).fillets.map((f) => Math.round(f.radius * 1000) / 1000).sort((x, y) => x - y)
    expect(radii).toEqual([0.85, 0.85, 1.15, 1.15, 1.15, 1.15, 1.4, 1.4])
    expect(binNotes(plates)).toEqual([
      "Divisória removível 1: filete na raiz dos trilhos reduzido para 0,85 mm em 4 cantos (falta espaço ao lado do trilho para 1,4 mm).",
      "Divisória removível 2: filete na raiz dos trilhos reduzido para 1,15 mm em 2 cantos (falta espaço ao lado do trilho para 1,4 mm).",
    ])
    // ¼ fits everywhere; at 1× beside the cavity corner 5 − 2.8 = 2.2, between dividers 5 / 2 = 2.5, else 2.8.
    const fixed = row(false)
    expect(binParamErrors(fixed)).toEqual([])
    expect(binNotes(fixed).join(" ")).not.toMatch(/filete nos cantos/)
    const full = { ...fixed, dividerFilletMode: "full" as const }
    expect(binParamErrors(full)).toEqual([])
    expect([...new Set(binJunctions(full).map((f) => Math.round(f.radius * 1000) / 1000))].sort((x, y) => x - y)).toEqual([2.2, 2.5, 2.8])
    expect(binNotes(full)).toEqual([
      "Compartimento 1: filete nos cantos das divisórias reduzido para 2,2 mm em 2 cantos (falta espaço para 2,8 mm).",
      "Compartimento 2: filete nos cantos das divisórias reduzido para 2,5 mm em 4 cantos (falta espaço para 2,8 mm).",
    ])
  })

  it("notes count the omitted corners apart and name the smallest radius built", () => {
    const p = make(split("x", [2, 5, 72.2]), [0, 1], { railFilletMode: "half" }, [2, 1])
    expect(binParamErrors(p)).toEqual([])
    expect(binNotes(p)).toContain("Divisória removível 1: filete na raiz dos trilhos reduzido para 1,15 mm em 2 cantos e omitido em 2 (falta espaço ao lado do trilho para 1,4 mm).")
  })

  it("end facets meet the walls at the nominal tangent points (R from the corner), at half a segment's angle", () => {
    // Junction: WALL, corner (0.6, −FACE), ¼ 0.7; rail: front rail's corner (1.95, −FACE), ½ 1.4.
    const j = make(split("x", [1, 1]), [], { dividerFilletMode: "quarter" })
    const r = make(split("x", [1, 1]), [0], { railFilletMode: "half" })
    for (const [p, x0, R] of [[j, d / 2, 0.7], [r, 1.95, 1.4]] as const) {
      const has = solidAt(own(buildBin(wasm, p, EXPORT_RESOLUTION)), (p.floorTop + plateTop(p)) / 2)
      // 0.03 short of the tangent point the arc stands ≥ 0.03²/(2R) off the wall.
      expect(has(x0 + R - 0.03, -FACE + 1e-4)).toBe(true)
      expect(has(x0 + R + 0.01, -FACE + 1e-4)).toBe(false)
      const xs = p === j ? d / 2 : 1.95
      expect(has(xs + 1e-4, -FACE + R - 0.03)).toBe(true)
      expect(has(xs + 1e-4, -FACE + R + 0.01)).toBe(false)
    }
  })

  it("end facets pass exactly through the tangent points at half a segment's angle; where two fillets meet, no overshoot", () => {
    // The end facet (sunk vertex → first arc vertex) crosses the face exactly R from the corner, at 45°/n.
    const j = make(split("x", [1, 1]), [], { dividerFilletMode: "quarter" })
    const f = binJunctions(j).find((x) => x.sx === 1 && x.sy === 1)!
    expect(f.overshoot).toBe(true)
    const n = filletSegments(f.radius, EXPORT_RESOLUTION)
    const local = quarterProfile(f.radius, n, f.behind, f.behind)
    const [, , sunk, v1] = local
    const crossing = sunk[0] + ((v1[0] - sunk[0]) * (0 - sunk[1])) / (v1[1] - sunk[1])
    expect(crossing).toBeCloseTo(f.radius, 12)
    expect((Math.atan2(v1[1] - sunk[1], sunk[0] - v1[0]) * 180) / Math.PI).toBeCloseTo(45 / n, 9)
    expect(sunk[1]).toBeCloseTo(-1e-4, 12)
    // The two corner fillets on each side meet at the middle (2.5 + 2.5); neither runs its sunk vertex past R.
    const narrow = make(split("x", [37.1, 5, 37.1]), [], { cellsY: 1, dividerFilletMode: "full" })
    const meet = binJunctions(narrow).filter((x) => Math.abs(x.radius - 2.5) < 1e-6)
    expect(meet.length).toBe(4)
    for (const m of meet) expect(m.overshoot).toBe(false)
    const rails = binRemovable(make(split("x", [37.1, 5, 37.1]), [0, 1], { cellsY: 1, railFilletMode: "half" })).fillets.filter((x) => Math.abs(x.radius - 1.15) < 1e-6)
    expect(rails.length).toBeGreaterThan(0)
    for (const r of rails) expect(r.overshoot).toBe(false)
  })

  it("a multiple below the 0.1 minimum (a thick wall's small corner) says so in a note instead of vanishing", () => {
    // 3.55 wall: inner corner 3.75 − 3.55 = 0.2, ¼ = 0.05
    let p = make(split("x", [1, 1, 1]), [], { wallThickness: 3.55, railFilletMode: "quarter", dividerFilletMode: "quarter" })
    p = withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
    expect(binParamErrors(p)).toEqual([])
    expect(binJunctions(p)).toEqual([])
    expect(binRemovable(p).fillets).toEqual([])
    const notes = binNotes(p)
    expect(notes).toContain("Filete na raiz dos trilhos: um quarto do canto da caixa daria 0,05 mm, abaixo de 0,1 mm (o menor segmento de curva do export); sem filete.")
    expect(notes).toContain("Filete nos cantos das divisórias: um quarto do canto da caixa daria 0,05 mm, abaixo de 0,1 mm (o menor segmento de curva do export); sem filete.")
  })

  it("an outer wall cutout takes the fillets beside it down with the wall: above its bottom none stands free", () => {
    const cut = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 6, widthUnit: "mm" as const, depth: 6, depthUnit: "mm" as const, radius: 2 }
    const p = make(split("x", [1, 1]), [], { lip: false, dividerFilletMode: "quarter", wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: cut } })
    expect(binParamErrors(p)).toEqual([])
    const m = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    const top = dividerTop(p)
    const above = solidAt(m, top - 0.3)
    const below = solidAt(m, p.floorTop + 1)
    expect(above(d / 2 + 0.1, -FACE + 0.05)).toBe(false)
    expect(below(d / 2 + 0.1, -FACE + 0.02)).toBe(true)
    // The cutout only refuses rails, so the rail fillet (to x 3.35) reaches into its span; vertical sides and a small
    // radius keep the cut edge at the opening's edge over its whole depth.
    const q = (offset: number) =>
      make(split("x", [1, 1]), [0], { lip: false, railFilletMode: "half", wallCutoutAngle: 90, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...cut, radius: 0.5, offset } } })
    const offset = Array.from({ length: 120 }, (_, k) => 3 + k * 0.05).find((o) => binParamErrors(q(o)).length === 0)!
    const [{ shape }] = enabledCutouts(q(offset))
    expect(shape.u0).toBeGreaterThan(1.95)
    expect(shape.u0).toBeLessThan(3.35 - 0.2)
    const mq = own(buildBin(wasm, q(offset), EXPORT_RESOLUTION))
    const x = shape.u0 + 0.6
    let cutHeights = 0
    for (let z = shape.zBottom + 0.1; z < plateTop(q(offset)); z += 0.1) {
      const has = solidAt(mq, z)
      if (has(x, -FACE - 0.3)) continue
      cutHeights++
      expect(has(x, -FACE + 0.02)).toBe(false)
    }
    expect(cutHeights).toBeGreaterThan(20)
    const low = solidAt(mq, q(offset).floorTop + 1)
    expect(low(x, -FACE - 0.3)).toBe(true)
    expect(low(x, -FACE + 0.02)).toBe(true)
  })
})
