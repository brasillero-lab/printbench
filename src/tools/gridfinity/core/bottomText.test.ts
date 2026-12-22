import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { loadAllFonts } from "@/shared/text/fonts"
import { layoutText, blockContours } from "@/shared/text/layout"
import {
  DEFAULT_BIN,
  binBottomText,
  binNotes as binNoteMessages,
  binParamErrors as binParamMessages,
  binSizeLabel,
  bottomTextLines,
  textFoot,
  buildBin,
  cavityContext,
  withHeightMode,
  withWallMode,
  type BinParams,
} from "./bin"
import { planBox } from "./bottomText"
import { DEFAULT_WALL_CUTOUT, DEFAULT_WALL_CUTOUTS } from "./cutouts"
import { walls, withIds, type Layout } from "./layout"
import { buildBinParts, vaseInsertFeet } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))
const binNotes = (...args: Parameters<typeof binNoteMessages>) => binNoteMessages(...args).map((m) => messageText(m))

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

const TEXT: Partial<BinParams> = { textSizeLine: true, textFree: "Parafusos M3" }
const bin = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, ...patch })
const build = (p: BinParams, res: Resolution = EXPORT_RESOLUTION) => own(buildBin(wasm, p, res))
const noText = (p: BinParams): BinParams => ({ ...p, textSizeLine: false, textFree: "" })
const engraved = (p: BinParams, res: Resolution = EXPORT_RESOLUTION): Manifold => own(build(noText(p), res).subtract(build(p, res)))
const sliceAt = (p: BinParams, z: number, res: Resolution = EXPORT_RESOLUTION): CrossSection => {
  const m = buildBin(wasm, p, res)
  try {
    return own(m.slice(z))
  } finally {
    m.delete()
  }
}
const xorArea = (a: CrossSection, b: CrossSection) => own(a.subtract(b)).area() + own(b.subtract(a)).area()
/**
 * simplify(1e-9): the slices share the hole outlines up to float noise, and the 2D subtract can leave
 * a zero-width sliver there that offset() would grow.
 */
const lettersAt015 = (material: CrossSection, p: BinParams, res: Resolution = EXPORT_RESOLUTION) =>
  own(own(material.subtract(sliceAt(p, 0.15, res))).simplify(1e-9))

/** Front-left foot of a 4 × 3 bin at (−63, −42); spec bottom face 35.6 wide, R0.8. */
const FACE_HALF = 17.8

describe("bottom text: parameters", () => {
  it("off by default, depth 0.3, automatic size", () => {
    expect(DEFAULT_BIN.textSizeLine).toBe(false)
    expect(DEFAULT_BIN.textFree).toBe("")
    expect(DEFAULT_BIN.textDepth).toBe(0.3)
    expect(DEFAULT_BIN.textSize).toBe(0)
    expect(binBottomText(DEFAULT_BIN).plan).toBeNull()
  })

  it("line 1 is the bin size, pt-BR, in units or mm", () => {
    expect(binSizeLabel(bin({ cellsX: 2, cellsY: 1, heightUnits: 3 }))).toBe("2×1×3")
    expect(binSizeLabel(bin({ cellsX: 1.5, cellsY: 1, footDivision: 2 }))).toBe("1,5×1×3")
    expect(binSizeLabel({ ...bin({}), heightMode: "external", heightMm: 24.5 })).toBe("2×1×24,5mm")
    expect(binSizeLabel(withHeightMode(bin({ heightUnits: 4 }), "external"))).toBe("2×1×28mm")
    expect(bottomTextLines(bin({ textSizeLine: true, textFree: "  Ímãs  " }))).toEqual(["2×1×3", "Ímãs"])
    expect(bottomTextLines(bin({ textFree: "   " }))).toEqual([])
  })
})

describe("bottom text: placement", () => {
  it("is centred on the front-left foot and stays a minimum wall (0.9) inside its face", () => {
    const p = bin({ cellsX: 4, cellsY: 3, heightUnits: 6, ...TEXT })
    const plan = binBottomText(p).plan!
    expect(plan.centre).toEqual([-63, -42])
    const cut = engraved(p)
    const box = cut.boundingBox()
    // Face shrunk by 0.9 (two perimeters).
    expect(box.min[0]).toBeGreaterThan(-63 - FACE_HALF + 0.9 - 1e-6)
    expect(box.max[0]).toBeLessThan(-63 + FACE_HALF - 0.9 + 1e-6)
    expect(box.min[1]).toBeGreaterThan(-42 - FACE_HALF + 0.9 - 1e-6)
    expect(box.max[1]).toBeLessThan(-42 + FACE_HALF - 0.9 + 1e-6)
    expect(box.max[0]).toBeLessThan(-63 + 21)
    expect(box.max[1]).toBeLessThan(-42 + 21)
  })

  it("engraves exactly the depth into the bottom face (0.3)", () => {
    const p = bin({ cellsX: 2, cellsY: 1, ...TEXT })
    const cut = engraved(p)
    const box = cut.boundingBox()
    expect(box.min[2]).toBeCloseTo(0, 6)
    expect(box.max[2]).toBeCloseTo(0.3, 6)
    const a = own(cut.slice(0.05)).area()
    expect(a).toBeGreaterThan(20)
    expect(own(cut.slice(0.25)).area()).toBeCloseTo(a, 6)
    expect(cut.volume()).toBeCloseTo(a * 0.3, 3)
    const deep = engraved({ ...p, textDepth: 0.6 }).boundingBox()
    expect(deep.max[2]).toBeCloseTo(0.6, 6)
  })

  const checkMargin = (
    holes: BinParams["holes"],
    holeLayout: BinParams["holeLayout"],
    magnetRelease: BinParams["magnetRelease"],
    cells: { cellsX: number; cellsY: number },
    res: Resolution,
    offsets: readonly (readonly [number, number])[]
  ) => {
    const material = sliceAt(bin({ ...cells, holes, holeLayout, magnetRelease }), 0.15, res)
    for (const [textOffsetX, textOffsetY] of offsets) {
      const p = bin({ ...cells, holes, holeLayout, magnetRelease, ...TEXT, textOffsetX, textOffsetY })
      expect(binParamErrors(p)).toEqual([])
      const text = lettersAt015(material, p, res)
      const grown = own(text.offset(0.89, "Round", 2, 32))
      const label = `${holes} ${cells.cellsX}×${cells.cellsY} (${textOffsetX}, ${textOffsetY}) @${res.arcStepDeg}`
      expect(text.area(), label).toBeGreaterThan(1)
      expect(own(grown.subtract(material)).area(), label).toBeLessThan(1e-6)
    }
  }

  it.each([
    ["magnet", "all", "off", { cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION, [[0, 0], [-6, 6]]],
    ["magnet+screw", "all", "inner", { cellsX: 3, cellsY: 2 }, PREVIEW_RESOLUTION, [[0, 0], [-6, 6]]],
    ["magnet", "all", "outer", { cellsX: 1, cellsY: 1 }, PREVIEW_RESOLUTION, [[0, 0], [5, -4]]],
    ["screw", "corners", "off", { cellsX: 3, cellsY: 2 }, EXPORT_RESOLUTION, [[0, 0], [5, -4]]],
  ] as const)(
    "keeps ≥ 0.9 from holes, release slots and the foot profile (real slices): %s, %s, release %s",
    (holes, holeLayout, magnetRelease, cells, res, offsets) => {
      checkMargin(holes, holeLayout, magnetRelease, cells, res, offsets)
    }
  )

  it.each([
    ["magnet", "all", "off"],
    ["magnet+screw", "all", "inner"],
    ["magnet", "all", "outer"],
    ["screw", "corners", "off"],
  ] as const)(
    "deep: full Cartesian margin matrix (sizes × offsets × resolutions): %s, %s, release %s",
    { tags: ["deep"] },
    (holes, holeLayout, magnetRelease) => {
      for (const cells of [
        { cellsX: 1, cellsY: 1 },
        { cellsX: 3, cellsY: 2 },
      ]) {
        for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
          checkMargin(holes, holeLayout, magnetRelease, cells, res, [
            [0, 0],
            [-6, 6],
            [5, -4],
          ])
        }
      }
    }
  )

  it("the margin check can fail: grown by 1.2 it reaches a hole on a 1×1 with magnets", () => {
    const p = bin({ cellsX: 1, cellsY: 1, holes: "magnet", ...TEXT })
    const material = sliceAt(noText(p), 0.15)
    const text = lettersAt015(material, p)
    expect(text.area()).toBeGreaterThan(1)
    expect(own(own(text.offset(1.2, "Round", 2, 32)).subtract(material)).area()).toBeGreaterThan(0.01)
  })

  it("refuses an offset that pushes the text into a hole, and accepts a smaller one", () => {
    const base = bin({ cellsX: 1, cellsY: 1, holes: "magnet", textFree: "AB", textSize: 3 })
    expect(binParamErrors(base)).toEqual([])
    // (−13, +13) as read turned over is (−13, −13) in the bin: right on a hole.
    expect(binParamErrors({ ...base, textOffsetX: -13, textOffsetY: 13 }).join(" ")).toMatch(/não cabe/)
    expect(binParamErrors({ ...base, textOffsetX: -4, textOffsetY: 2 })).toEqual([])
  })

  it("reads right when the bin is turned over (mirror), and not mirrored", () => {
    const p = bin({ cellsX: 1, cellsY: 1, textFree: "FR", textSize: 6 })
    const plan = binBottomText(p).plan!
    const cut = engraved(p)
    // Turned over about X: (x, y, z) → (x, −y, −z).
    const seen = own(own(cut.slice(0.15)).mirror([0, 1]))
    const [cx, cy] = plan.centre
    const block = layoutText("atkinson", ["FR"], 6, "center")
    const written = own(new wasm.CrossSection(blockContours("atkinson", block, EXPORT_RESOLUTION, ([u, v]: Vec2) => [cx + u, -cy + v]), "NonZero"))
    const mirrored = own(own(written.mirror([1, 0])).translate([2 * cx, 0]))
    const xor = (a: CrossSection, b: CrossSection) => own(a.subtract(b)).area() + own(b.subtract(a)).area()
    expect(xor(seen, written)).toBeLessThan(1e-3 * written.area())
    expect(xor(seen, mirrored)).toBeGreaterThan(0.3 * written.area())
  })

  it("auto-fits: the largest size that fits; one step more is refused", () => {
    // 35.6 − 2 × 0.9 = 33.8, less the corner faceting allowance.
    const p = bin({ cellsX: 2, cellsY: 1, textFree: "Gridfinity Parafuso" })
    const plan = binBottomText(p).plan!
    expect(plan.auto).toBe(true)
    const b = planBox(plan)
    expect(b.x1 - b.x0).toBeGreaterThan(33.7)
    expect(b.x1 - b.x0).toBeLessThan(33.8)
    expect(binParamErrors({ ...p, textSize: plan.size - 0.01 })).toEqual([])
    expect(binParamErrors({ ...p, textSize: plan.size + 0.01 }).join(" ")).toMatch(/não cabe/)
    // Auto size caps at 10 (cap height).
    const short = binBottomText(bin({ cellsX: 2, cellsY: 1, textFree: "A" })).plan!
    expect(short.size).toBe(10)
    const tight = binBottomText(bin({ cellsX: 1, cellsY: 1, holes: "magnet", ...TEXT })).plan!
    expect(tight.size).toBeGreaterThan(2)
    expect(tight.size).toBeLessThan(plan.size + 5)
  })

  it("warns (does not refuse) when the strokes get thinner than one perimeter (0.45)", () => {
    const small = bin({ cellsX: 1, cellsY: 1, footDivision: 4, textSizeLine: true })
    expect(binParamErrors(small)).toEqual([])
    expect(binNotes(small).join(" ")).toMatch(/menos que um perímetro \(0,45 mm/)
    expect(binNotes(bin({ cellsX: 2, cellsY: 1, ...TEXT })).join(" ")).not.toMatch(/perímetro/)
    // Atkinson's H stroke is 139/668 of the cap height: 0.45 mm needs a cap of 2.16 mm.
    expect(binNotes(bin({ textFree: "AB", textSize: 2.1 })).join(" ")).toMatch(/perímetro/)
    expect(binNotes(bin({ textFree: "AB", textSize: 2.2 })).join(" ")).not.toMatch(/perímetro/)
  })

  it("refuses characters the font lacks, a bad depth and a text too deep for the floor", () => {
    expect(binParamErrors(bin({ textFree: "a→b" })).join(" ")).toMatch(/não tem o caractere “→”/)
    expect(binParamErrors(bin({ textFree: "a", textDepth: 0 })).join(" ")).toMatch(/profundidade/)
    // Floor top 7: 6.2 + 0.9 > 7.
    expect(binParamErrors(bin({ textFree: "a", textDepth: 6.2 })).join(" ")).toMatch(/reduza a profundidade/)
    expect(binParamErrors(bin({ textFree: "a", textDepth: 6 }))).toEqual([])
  })
})

describe("bottom text: combinations", () => {
  it("export topology: closed, no zero-area triangles, genus unchanged", () => {
    for (const p of [
      bin({ cellsX: 4, cellsY: 3, heightUnits: 6, holes: "magnet+screw", magnetRelease: "inner", supportlessHoles: true, ...TEXT }),
      bin({ cellsX: 1, cellsY: 1, holes: "magnet", ...TEXT, textFont: "barlow-condensed", textAlign: "left" }),
    ]) {
      const m = build(p)
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(build(noText(p)).genus())
      const { mesh } = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(mesh)).toBe(true)
      expect(zeroAreaCount(mesh)).toBe(0)
    }
  })

  it("lite floor: a solid pad keeps the lite wall (0.95) between the letters and the hollow; exterior unchanged", () => {
    const p = bin({ cellsX: 2, cellsY: 1, floorStyle: "lite", holes: "magnet", ...TEXT })
    expect(binParamErrors(p)).toEqual([])
    const plan = binBottomText(p).plan!
    const b = planBox(plan)
    const m = build(p)
    const box = (z: number) => {
      const r = own(own(wasm.CrossSection.square([b.x1 - b.x0, b.y1 - b.y0])).translate([b.x0, b.y0]))
      return own(own(m.slice(z)).intersect(r)).area() / r.area()
    }
    // liteBottom = 1 < 0.3 + 0.95: solid up to 1.25 above the letters.
    expect(box(1.2)).toBeCloseTo(1, 6)
    expect(box(1.3)).toBeLessThan(0.5)
    expect(own(build(noText(p)).slice(1.2)).area()).toBeLessThan(own(m.slice(1.2)).area())
    const out = own(build(noText(p)).subtract(m))
    expect(out.boundingBox().max[2]).toBeCloseTo(0.3, 6)
    const extra = own(m.subtract(build(noText(p))))
    expect(extra.boundingBox().max[2]).toBeCloseTo(1.25, 6)
    expect(m.genus()).toBe(build(noText(p)).genus())
  })

  it("vase mode: the text goes on the front-left foot insert; the body and the other feet are untouched", () => {
    for (const vaseInserts of ["all", "corners"] as const) {
      const p = bin({ cellsX: 2, cellsY: 2, vaseMode: true, vaseInserts, holes: "magnet", ...TEXT })
      expect(binParamErrors(p)).toEqual([])
      const withText = buildBinParts(wasm, p, PREVIEW_RESOLUTION)
      const without = buildBinParts(wasm, noText(p), PREVIEW_RESOLUTION)
      withText.forEach((part) => own(part.solid))
      without.forEach((part) => own(part.solid))
      const diffs = withText.map((part, i) => without[i].solid.volume() - part.solid.volume())
      const changed = diffs.map((d, i) => (Math.abs(d) > 1e-6 ? withText[i].name : null)).filter(Boolean)
      expect(changed).toEqual(["pé 1"])
      const cut = own(without[1].solid.subtract(withText[1].solid)).boundingBox()
      expect(cut.min[0]).toBeGreaterThan(-21 - FACE_HALF)
      expect(cut.max[0]).toBeLessThan(-21 + FACE_HALF)
      expect(cut.max[2]).toBeCloseTo(0.3, 6)
    }
  })

  it("vase mode: the text foot is always one of the chosen inserts (½ feet, corner magnets)", () => {
    // 4 × 4 grid of 21 mm feet: the corner feet hold magnets, so the text leaves the front-left foot. Auto keeps the
    // even columns of the front row, so it lands at x = +10.5 there, not at −10.5.
    const expected = { corners: null, edges: [-10.5, -31.5], auto: [10.5, -31.5] } as const
    for (const vaseInserts of ["corners", "edges", "auto"] as const) {
      const p = bin({ cellsX: 2, cellsY: 2, footDivision: 2, vaseMode: true, vaseInserts, holes: "magnet", textFree: "A" })
      const foot = textFoot(p)
      expect(foot, vaseInserts).toEqual(expected[vaseInserts])
      if (foot) expect(vaseInsertFeet(p), vaseInserts).toContainEqual(foot)
      else expect(binParamErrors(p).join(" "), vaseInserts).toMatch(/texto/i)
    }
    const p = bin({ cellsX: 2, cellsY: 2, footDivision: 2, vaseMode: true, vaseInserts: "auto", holes: "magnet", textFree: "A" })
    const withText = buildBinParts(wasm, p, PREVIEW_RESOLUTION)
    const without = buildBinParts(wasm, noText(p), PREVIEW_RESOLUTION)
    withText.forEach((part) => own(part.solid))
    without.forEach((part) => own(part.solid))
    const changed = withText.filter((part, i) => Math.abs(without[i].solid.volume() - part.solid.volume()) > 1e-6)
    expect(changed).toHaveLength(1)
  })

  it("sub-grid feet: the first small foot that takes the text, away from the corner holes", () => {
    // ½ feet: the corner hole is 2.5 from the front-left foot's centre, so the text moves along the front row.
    const p = bin({ cellsX: 2, cellsY: 1, footDivision: 2, holes: "magnet", ...TEXT })
    expect(binParamErrors(p)).toEqual([])
    const plan = binBottomText(p).plan!
    expect(plan.centre).toEqual([-10.5, -10.5])
    expect(messageText(plan.footLabel)).toBe("col 2, lin 1")
    expect(messageText(plan.footLabel, "en")).toBe("col 2, row 1")
    expect(binBottomText({ ...p, holes: "none" }).plan!.centre).toEqual([-31.5, -10.5])
    const text = own(engraved(p).slice(0.15))
    const material = own(build(noText(p)).slice(0.15))
    expect(own(own(text.offset(0.89, "Round", 2, 32)).subtract(material)).area()).toBeLessThan(1e-6)
  })

  it("removable dividers, tabs, scoops and cutouts don't change the text", () => {
    const split: Layout = { kind: "split", axis: "x", weights: [1, 1], children: [{ kind: "leaf" }, { kind: "leaf" }] }
    const p = bin({ ...TEXT, layout: withIds(split), tabStyle: "full", scoopStyle: "rounded" })
    const q = withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
    const r = bin({ ...TEXT, wallCutouts: { ...DEFAULT_WALL_CUTOUTS, left: { ...DEFAULT_WALL_CUTOUT, enabled: true } } })
    // Symmetric difference, not area: a moved or mirrored inscription keeps its area.
    const ref = own(engraved(bin(TEXT)).slice(0.15))
    expect(ref.area()).toBeGreaterThan(20)
    for (const c of [p, q, r]) {
      expect(binParamErrors(c)).toEqual([])
      expect(xorArea(own(engraved(c).slice(0.15)), ref)).toBeLessThan(1e-6)
    }
  })
})
