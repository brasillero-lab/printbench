import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { MIN_CEILING_ANGLE, keepOutDistance, patternPrism, patternSection } from "@/shared/geometry/pattern"
import { scoped } from "@/shared/geometry/scope"
import { xorVolume } from "@/shared/test/geometry"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, seatedFootZOnBaseplate } from "./baseplate"
import {
  DEFAULT_BIN,
  binAdvisories,
  binChecks,
  binParamErrors,
  binPatternCounts,
  binPatternPlan,
  binTabs,
  buildBin,
  cavityContext,
  patternCutter,
  seatedFootZOnBin,
  vaseChecks,
  type BinParams,
} from "./bin"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { LEAF, splitEqual, withIds } from "./layout"
import { errorMessages } from "./errors"
import { DEFAULT_FLOOR_PATTERN, DEFAULT_WALL_PATTERN, FLOOR_PATTERN_STYLE_LABELS, WALL_PATTERN_STYLE_LABELS, patternValueErrors, type FloorPattern, type WallPattern } from "./patterns"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: (Manifold | CrossSection)[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends Manifold | CrossSection>(m: T): T => {
  owned.push(m)
  return m
}
const bin = (p: BinParams, res = EXPORT_RESOLUTION) => own(buildBin(wasm, p, res))

const ONLY_FRONT = { front: true, back: false, left: false, right: false }
const NO_WALLS = { front: false, back: false, left: false, right: false }
const walls = (w: Partial<WallPattern>, patch: Partial<BinParams> = {}): BinParams => ({ ...DEFAULT_BIN, ...patch, wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, ...w } })
const floor = (f: Partial<FloorPattern>, patch: Partial<BinParams> = {}): BinParams => ({ ...DEFAULT_BIN, ...patch, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, ...f } })

function split(p: BinParams, axis: "x" | "y", n: number): BinParams {
  return { ...p, layout: splitEqual(withIds(LEAF), [], axis, n, cavityContext(p)) }
}

/** 4 × 3 × 6 in 12 compartments with full tabs and rounded scoops: every feature the walls keep out of. */
function heavy(patch: Partial<BinParams> = {}): BinParams {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6, holes: "magnet+screw", magnetRelease: "inner", tabStyle: "full", scoopStyle: "rounded", ...patch }
  const ctx = cavityContext(p)
  let l = splitEqual(withIds(LEAF), [], "x", 4, ctx)
  for (let i = 0; i < 4; i++) l = splitEqual(l, [i], "y", 3, ctx)
  return { ...p, layout: l }
}

function box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number): Manifold {
  const square = own(wasm.CrossSection.square([x1 - x0, y1 - y0]))
  const prism = own(square.extrude(z1 - z0))
  return own(prism.translate([x0, y0, z0]))
}

function piecesIn(m: Manifold, z: number, x0: number, y0: number, x1: number, y1: number): number {
  const slice = own(m.slice(z))
  const square = own(wasm.CrossSection.square([x1 - x0, y1 - y0]))
  const rect = own(square.translate([x0, y0]))
  return own(slice.intersect(rect)).toPolygons().length
}

function closed(m: Manifold): void {
  const { mesh, warning } = exportMesh(m, wasm, "operations")
  expect(warning).toBeUndefined()
  expect(isClosedManifold(mesh)).toBe(true)
}

describe("wall pattern on the real bin", () => {
  it("2 × 1 × 3, front only: 9 holes in one row, genus 9, closed export", () => {
    const p = walls({ sides: ONLY_FRONT })
    expect(binPatternCounts(p)).toEqual({ walls: 9, dividers: 0, floor: 0 })
    const m = bin(p)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(9)
    // The front wall spans y −20.75 to −19.8; the band runs 7 + 2 to 19.35 − 2, hexagons centred at 13.175 ± 3.46.
    expect(piecesIn(m, 13.175, -50, -20.85, 50, -19.65)).toBe(10)
    expect(piecesIn(m, 9.5, -50, -20.85, 50, -19.65)).toBe(1)
    expect(piecesIn(m, 17, -50, -20.85, 50, -19.65)).toBe(1)
    closed(m)
  })

  it("takes material only out of the walls' band: lip, tabs, scoops, dividers and fillets untouched", () => {
    const base = heavy()
    const p = { ...base, wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true } }
    const removed = own(bin(base, PREVIEW_RESOLUTION).subtract(bin(p, PREVIEW_RESOLUTION)))
    expect(removed.volume()).toBeGreaterThan(100)
    const H = 42
    // Above the lip's support chamfer (42 − 1.65) and below the floor: nothing.
    expect(own(removed.intersect(box(-90, -70, 90, 70, H - 1.65, 50))).volume()).toBeLessThan(1e-6)
    expect(own(removed.intersect(box(-90, -70, 90, 70, -1, 7))).volume()).toBeLessThan(1e-6)
    // Nothing inside the cavity beyond the walls: the inner faces are at ±(83.5 − 0.95), ±(62.75 − 0.95).
    expect(own(removed.intersect(box(-82.5, -61.75, 82.5, 61.75, 0, 50))).volume()).toBeLessThan(1e-6)
    // Tabs on the back wall: their span, from the support's foot up, keeps the wall whole.
    for (const t of binTabs(p).tabs) {
      expect(own(removed.intersect(box(t.x0, t.y0 - 2, t.x1, t.y1 + 2, t.zTop - t.height, t.zTop))).volume()).toBeLessThan(1e-6)
    }
    // Dividers at x = −82.8 + 40.5 + 0.6 (4 × 40.5 + 3 × 1.2 = 165.6): each junction, its 0.7 fillet and the 2 mm border.
    for (const x of [-41.7, 0, 41.7]) expect(own(removed.intersect(box(x - 0.6 - 0.7 - 1.99, -70, x + 0.6 + 0.7 + 1.99, 70, 0, 50))).volume()).toBeLessThan(1e-6)
  })

  it("keeps every hole the border away from every keep-out (analytic, all faces)", () => {
    const base = heavy({ wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...DEFAULT_WALL_CUTOUT, enabled: true } } })
    const p = { ...base, wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, dividers: true }, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, fill: "whole" as const } }
    let checked = 0
    for (const f of binPatternPlan(p)) {
      for (const h of f.layout.holes) {
        for (const k of f.face.keepOut) {
          expect(keepOutDistance(h, k)).toBeGreaterThanOrEqual(f.spec.border - 1e-9)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(500)
  })

  it("holes on the fixed dividers: one per row segment, genus adds up", () => {
    const p = split(walls({ sides: NO_WALLS, dividers: true }, { heightUnits: 6 }), "x", 2)
    const n = binPatternCounts(p)
    // One divider across the 39.6 cavity, less its 0.7 end fillets and the 2 border: centres within ±14.1; 7 to 41.65
    // less the border: 30.65 tall. Four rows of hex 6 / 2 (27.7) at pitch 8, offset by 4: −10, −2, 6, 14 and −14, −6, 2, 10.
    expect(n).toEqual({ walls: 0, dividers: 16, floor: 0 })
    const m = bin(p)
    expect(m.genus()).toBe(16)
    closed(m)
  })

  it("standing holes print without support: every layer stands on the one below within 30° (sliced every 0.2)", () => {
    for (const style of ["hex", "square", "slot"] as const) {
      const p = walls({ sides: ONLY_FRONT, style }, { heightUnits: 6 })
      const m = bin(p, PREVIEW_RESOLUTION)
      const step = 0.2 / Math.tan((MIN_CEILING_ANGLE * Math.PI) / 180) + 1e-3
      const wall = (z: number) => {
        const slice = own(m.slice(z))
        const square = own(wasm.CrossSection.square([100, 1.2]))
        return own(slice.intersect(own(square.translate([-50, -20.85]))))
      }
      let worst = 0
      for (let z = 9; z < 40.35; z += 0.2) {
        const below = own(wall(z - 0.2).offset(step, "Miter", 4))
        worst = Math.max(worst, own(wall(z).subtract(below)).area())
      }
      expect(worst).toBeLessThan(1e-4)
    }
  })
})

/** One subtract per hole on the patternless bin. */
function holeByHole(p: BinParams): Manifold {
  return scoped((s) => {
    let m = buildBin(wasm, { ...p, wallPattern: { ...p.wallPattern, enabled: false }, floorPattern: { ...p.floorPattern, enabled: false } }, PREVIEW_RESOLUTION)
    for (const f of binPatternPlan(p)) {
      for (const poly of patternSection(wasm, [f.layout], s).toPolygons()) {
        const hole = s.own(new wasm.CrossSection([poly], "Positive"))
        const prism = patternPrism(hole, f.frame, s)!
        const next = m.subtract(prism)
        m.delete()
        m = next
      }
    }
    return m
  })
}

describe("pattern cutter", () => {
  it("one batched cutter equals subtracting hole by hole (symmetric difference, genus)", () => {
    const p = split({ ...walls({ dividers: true }), floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true } }, "x", 2)
    const fast = bin(p, PREVIEW_RESOLUTION)
    const slow = own(holeByHole(p))
    // Numeric noise of ~60 sequential booleans on this bin (3.9e-6 mm³ measured), not a shape difference.
    expect(xorVolume(fast, slow)).toBeLessThan(1e-5)
    expect(fast.genus()).toBe(slow.genus())
  })

  it("the faces' prisms are disjoint, so composing them is their union", () => {
    const p = heavy({ wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, dividers: true }, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true } })
    scoped((s) => {
      const composed = patternCutter(wasm, p, s)!
      const parts = binPatternPlan(p).map((f) => patternPrism(patternSection(wasm, [f.layout], s), f.frame, s)).filter((m): m is Manifold => !!m)
      const union = s.own(wasm.Manifold.union(parts))
      expect(composed.status()).toBe("NoError")
      // ~1e-6 mm³ of float noise between the meshes; an overlap would be whole mm³.
      expect(composed.volume()).toBeCloseTo(union.volume(), 4)
      expect(composed.volume()).toBeCloseTo(parts.reduce((a, m) => a + m.volume(), 0), 4)
    })
  })
})

describe("floor pattern (sieve)", () => {
  it("2 × 1 × 3 whole hexes: 4 per foot in a 32 face, genus 8, nothing cut outside the faces", () => {
    const p = floor({ fill: "whole" })
    // Face ±16: hex 10 (point +y, 11.55 tall) at pitch 12, rows 10.39 apart: two rows of two at x = 3, −9 and −3, 9.
    expect(binPatternCounts(p).floor).toBe(8)
    const m = bin(p)
    expect(m.genus()).toBe(8)
    const plain = bin(DEFAULT_BIN)
    const removed = own(plain.subtract(m))
    // Only inside each foot's 35.6 bottom face less the 1.8 border, from below the foot to just above the floor.
    for (const x of [-21, 21]) expect(own(removed.intersect(box(x - 16, -16, x + 16, 16, -1, 7.5))).volume()).toBeCloseTo(removed.volume() / 2, 6)
    expect(own(removed.intersect(box(-50, -30, 50, 30, 7.5, 30))).volume()).toBeLessThan(1e-6)
    closed(m)
  })

  it("keeps clear of magnets, screws and the release slots", () => {
    const base: BinParams = { ...DEFAULT_BIN, holes: "magnet+screw", magnetRelease: "inner" }
    const p = { ...base, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true } }
    const removed = own(bin(base, PREVIEW_RESOLUTION).subtract(bin(p, PREVIEW_RESOLUTION)))
    expect(removed.volume()).toBeGreaterThan(10)
    // Magnet Ø6.5 at (±13, ±13) of each cell plus the 1.8 border; the release slot runs inward from each.
    const zone = own(wasm.Manifold.cylinder(9, 3.25 + 1.79, 3.25 + 1.79, 64))
    for (const cx of [-21, 21]) for (const [sx, sy] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      expect(own(removed.intersect(own(zone.translate([cx + sx * 13, sy * 13, -1])))).volume()).toBeLessThan(1e-6)
    }
  })

  it("keeps clear of a divider that crosses a foot", () => {
    // 2 × 3: three compartments of (81.6 − 2 × 1.2) / 3 = 26.4, dividers at ±13.8 inside the feet's faces (x 3.2 to
    // 38.8), running past the middle row of feet from y −61.8 to 61.8.
    const base = split({ ...DEFAULT_BIN, cellsY: 3 }, "x", 3)
    const p = { ...base, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, fill: "whole" as const, size: 4 } }
    expect(binPatternCounts(p).floor).toBeGreaterThan(0)
    const removed = own(bin(base, PREVIEW_RESOLUTION).subtract(bin(p, PREVIEW_RESOLUTION)))
    expect(removed.volume()).toBeGreaterThan(1)
    for (const x of [-13.8, 13.8]) expect(own(removed.intersect(box(x - 0.6 - 1.79, -70, x + 0.6 + 1.79, 70, -1, 8))).volume()).toBeLessThan(1e-6)
  })

  it("a lite floor with a high bottom: the holes stay inside the foot's bottom face, so its outside is unchanged", () => {
    // At liteBottom 4 the hollow is 2 × 0.95 inside the foot there (≈ 38.5), wider than the 35.6 bottom face.
    const base: BinParams = { ...DEFAULT_BIN, floorStyle: "lite", liteBottom: 4 }
    const p = { ...base, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, size: 4, border: 0.9 } }
    const outer = (m: Manifold) => {
      const slice = own(m.slice(0.01))
      const area = (q: readonly (readonly [number, number])[]) => Math.abs(q.reduce((a, v, i) => a + v[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * v[1], 0)) / 2
      return slice.toPolygons().map(area).sort((a, b) => b - a).slice(0, 2)
    }
    const m = bin(p)
    expect(m.genus()).toBeGreaterThan(0)
    const [a, b] = [outer(bin(base)), outer(m)]
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6))
  })

  it("crops each foot by its own free region (as one foot alone)", () => {
    // Squares of 15 on the 2 × 1 × 3 floor. The phase with most free centres puts four whole squares
    // at ±8.5 from each foot's centre (1 to 16, inside the 33.8 free square's 16.9).
    const p = floor({ style: "square", size: 15, strength: 2, border: 0.9 })
    scoped((s) => {
      const feet = binPatternPlan(p)
      const together = patternSection(wasm, feet.map((f) => f.layout), s).area()
      const alone = feet.reduce((a, f) => a + patternSection(wasm, [f.layout], s).area(), 0)
      expect(alone).toBeCloseTo(2 * 4 * 225, 6)
      expect(together).toBeCloseTo(alone, 6)
    })
  })

  it("cropped holes still cut when every lattice centre is blocked", () => {
    // 1 × 1 with a thumbscrew in the middle: a hex of 40 centred on it, cut by the face and the thumbscrew's boss.
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 1, thumbscrew: true }
    const p = { ...base, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, size: 40 } }
    expect(binPatternCounts(p).floor).toBe(1)
    const removed = own(bin(base, PREVIEW_RESOLUTION).subtract(bin(p, PREVIEW_RESOLUTION)))
    expect(removed.volume()).toBeGreaterThan(4000)
    expect(removed.genus()).toBe(1)
  })

  it("lite floor: the holes go through the 1 mm foot bottom into its hollow", () => {
    const p = floor({ fill: "whole" }, { floorStyle: "lite" })
    // The hollow's bottom is the foot at z = 1 (37.2) less 2 × 0.95: 35.3, less the border: ±15.85, the same 4 per foot.
    expect(binPatternCounts(p).floor).toBe(8)
    const m = bin(p)
    expect(m.genus()).toBe(8)
    closed(m)
  })

  it("seats on a Frame and a Weighted plate, and a bin stacks on it, as without holes", () => {
    const p = { ...floor({}), wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true } }
    const m = bin(p)
    for (const style of ["frame", "weighted"] as const) {
      const plateParams = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, cellsY: 1, style }
      const plate = own(buildBaseplate(wasm, plateParams, EXPORT_RESOLUTION))
      const seat = seatedFootZOnBaseplate(plateParams, { cellsX: 2, cellsY: 1 })
      expect(own(plate.intersect(own(m.translate([0, 0, seat])))).volume()).toBeLessThan(1e-3)
      expect(own(plate.intersect(own(m.translate([0, 0, seat - 0.05])))).volume()).toBeGreaterThan(0.1)
    }
    const seat = seatedFootZOnBin(p)
    expect(seat).toBeCloseTo(21 - 0.35, 6)
    const upper = bin({ ...DEFAULT_BIN })
    expect(own(m.intersect(own(upper.translate([0, 0, seat])))).volume()).toBeLessThan(1e-3)
    expect(own(m.intersect(own(upper.translate([0, 0, seat - 0.05])))).volume()).toBeGreaterThan(0.1)
  })
})

describe("pattern validation", () => {
  it("refuses webs and borders under the 0.9 minimum wall", () => {
    expect(binParamErrors(walls({ strength: 0.6 })).map((m) => messageText(m))).toContain("A parede entre os furos nas paredes (0,6 mm) é mais fina que a parede mínima (0,9 mm, duas linhas de extrusão).")
    expect(binParamErrors(floor({ border: 0.5 })).map((m) => messageText(m))).toContain("A margem dos furos no fundo (0,5 mm) é mais fina que a parede mínima (0,9 mm).")
    expect(binParamErrors(walls({ size: 1.7 })).map((m) => messageText(m))).toContain("O furo nas paredes (1,7 mm) é menor que o mínimo de 1,8 mm (quatro linhas de extrusão): com bico de 0,4 um furo assim não sai limpo.")
    expect(binParamErrors(walls({ size: 1.8 }))).toEqual([])
  })

  it("refuses patterns in vase mode", () => {
    const texts = vaseChecks({ ...walls({}), floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true }, vaseMode: true }).map((c) => messageText(c.message))
    expect(texts).toContain("O modo vaso não aceita furos nas paredes: cada furo abre a parede e a camada deixa de ter um contorno só.")
    expect(texts).toContain("O modo vaso não aceita fundo furado: o fundo do vaso fica sobre pés-inserto colados.")
  })

  it("keeps them dormant in a solid bin: no error, nothing cut", () => {
    const p = { ...walls({}), solid: true }
    expect(binChecks(p).filter((c) => c.rule === "bin.pattern")).toEqual([])
    expect(bin(p, PREVIEW_RESOLUTION).genus()).toBe(0)
  })

  it("refuses more holes than the preview can take", () => {
    const dense = heavy({
      wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, dividers: true, size: 2, strength: 0.9, border: 0.9 },
      floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, size: 2, strength: 0.9, border: 0.9 },
    })
    const refusal = binChecks(dense).find((c) => c.rule === "bin.pattern" && c.instance === "count")!
    expect(messageText(refusal.message)).toMatch(/^Muitos furos: 2\.\d{3} \(o limite é 1\.500, para a prévia continuar rápida\)\. Aumente o tamanho ou o espaçamento dos furos\.$/)
    expect(refusal.fields).toEqual(["wallPattern", "floorPattern"])
    let thrown: unknown
    try {
      bin(dense, PREVIEW_RESOLUTION)
    } catch (e) {
      thrown = e
    }
    expect((errorMessages(thrown) ?? []).map((m) => messageText(m)).join(" ")).toMatch(/Muitos furos/)
  })

  it("warns when no hole fits, with the band it measured", () => {
    const notes = binAdvisories(walls({ size: 10 })).filter((c) => c.rule === "bin.pattern")
    // 3-unit bin: 7 + 2 to 19.35 − 2 = 8.35; a point-up hex of 10 is 11.55 tall.
    expect(notes.map((c) => messageText(c.message))).toEqual(["Nenhum furo cabe nas paredes: a faixa livre tem 8,35 mm de altura e cada furo precisa de 11,55 mm. Diminua o furo ou a margem."])
    expect(binAdvisories(walls({ dividers: true, sides: NO_WALLS })).map((c) => messageText(c.message))).toContain("Sem divisórias fixas, o padrão fica só nas paredes externas.")
  })
})

describe("pattern sweep", { tags: ["deep"] }, () => {
  it("every style × lip × feet × floor × tray builds closed, with genus = whole holes", () => {
    for (const style of ["hex", "square", "slot"] as const) {
      for (const lip of [{ lip: true, lipStyle: "normal" }, { lip: true, lipStyle: "reduced" }, { lip: true, lipStyle: "minimum" }, { lip: false }] as const) {
        for (const footDivision of [1, 2, 4]) {
          for (const floorStyle of ["solid", "lite"] as const) {
            for (const floorFillet of floorStyle === "lite" ? [0] : [0, 2]) {
              const p = split(
                {
                  ...DEFAULT_BIN,
                  cellsX: 2,
                  cellsY: 2,
                  heightUnits: 4,
                  ...lip,
                  footDivision,
                  floorStyle,
                  floorFillet,
                  wallThickness: lip.lip && lip.lipStyle === "minimum" ? 1.2 : 0.95,
                  wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, style, dividers: true },
                  floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, style, fill: "whole", size: 5 },
                },
                "x",
                2
              )
              expect(binParamErrors(p)).toEqual([])
              const n = binPatternCounts(p)
              const m = bin(p, PREVIEW_RESOLUTION)
              expect(m.genus()).toBe(n.walls + n.dividers + n.floor)
              closed(m)
              owned.splice(0).forEach((x) => x.delete())
            }
          }
        }
      }
    }
  })
})

describe("pattern messages", () => {
  it("name the walls or the floor, in both languages", () => {
    const [wall] = patternValueErrors("paredes", { ...DEFAULT_WALL_PATTERN, enabled: true, strength: 0.6 })
    expect(messageText(wall)).toBe("A parede entre os furos nas paredes (0,6 mm) é mais fina que a parede mínima (0,9 mm, duas linhas de extrusão).")
    expect(messageText(wall, "en")).toBe("The wall between the holes in the walls (0,6 mm) is thinner than the minimum wall (0,9 mm, two extrusion lines).")
    const [floor] = patternValueErrors("fundo", { ...DEFAULT_FLOOR_PATTERN, enabled: true, border: 0.5 })
    expect(messageText(floor)).toBe("A margem dos furos no fundo (0,5 mm) é mais fina que a parede mínima (0,9 mm).")
  })

  it("style labels are keys, wall and floor apart", () => {
    expect(messageText({ key: WALL_PATTERN_STYLE_LABELS.square })).toBe("Losangos")
    expect(messageText({ key: FLOOR_PATTERN_STYLE_LABELS.square })).toBe("Quadrados")
    expect(messageText({ key: FLOOR_PATTERN_STYLE_LABELS.square }, "en")).toBe("Squares")
  })
})
