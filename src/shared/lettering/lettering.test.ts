import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { LETTER_FONTS, loadFont, type LetterFont } from "@/shared/text/fonts"
import { missingChars } from "@/shared/text/layout"
import { fontSamples } from "../../../scripts/font-samples.mjs"
import samples from "./fontSamples.json"
import { layText, type TextSettings } from "./layout"
import { drawLinks, linkLines, linkPieces, pieceCount } from "./links"
import { raise } from "./relief"
import { hasThinStrokes, letterSection } from "./section"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await Promise.all(LETTER_FONTS.map(loadFont))
})

const RES = { arcStepDeg: 6 }
const FINE = { rings: 12, segments: 120, tolerance: 0.01 }
const style = (text: string, font: LetterFont): TextSettings => ({ text, font, size: 20, spacing: 0, leading: 150, align: "center" })
const section = (p: TextSettings, s: Scope, touching = false) =>
  s.own(new wasm.CrossSection(layText(p, RES, touching).contours, "NonZero"))
const width = (p: TextSettings) => {
  const { box } = layText(p, RES)
  return box.x1 - box.x0
}
const top = (m: Manifold, x: number, y: number) => m.rayCast([x, y, 100], [x, y, -100])[0].position[2]
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

it.each(LETTER_FONTS)("%s writes Portuguese with 20 mm capitals", (font) => {
  expect(missingChars(font, "ÁÂÃÀÉÊÍÓÔÕÚÜÇáâãàéêíóôõúüç0123456789&.,;:!?'\"-()/")).toEqual([])
  const { box } = layText(style("H", font), RES)
  expect(box.y1).toBeCloseTo(20, 6)
  // Round feet reach a little below the baseline.
  expect(box.y0).toBeGreaterThan(-1.5)
  expect(box.x0).toBeCloseTo(-box.x1, 6)
  for (const word of ["Sofia", "João", "Ação & Café", "Difícil"]) expect(layText(style(word, font), RES).contours.length).toBeGreaterThan(3)
})

it("draws each font's sample from the bundled file", () => {
  expect(samples).toEqual(fontSamples())
  expect(Object.keys(samples).sort()).toEqual([...LETTER_FONTS].sort())
})

it("reads a decomposed accent as the composed letter", () => {
  expect(layText(style("João".normalize("NFD"), "fredoka"), RES)).toEqual(layText(style("João", "fredoka"), RES))
})

it("applies the pairs that a font keeps only under the Latin script", () => {
  // −120 units at 20 mm per 700-unit capital.
  const apart = width(style("T", "fredoka")) + width(style("o", "fredoka"))
  expect(width(style("To", "fredoka"))).toBeLessThan(apart)
})

it("spaces letters and lines by a share of the capital height", () => {
  const plain = style("HH", "anton")
  expect(width({ ...plain, spacing: 25 }) - width(plain)).toBeCloseTo(5, 6)
  const { box } = layText({ ...plain, text: "H\nH", leading: 200 }, RES)
  expect([box.y0, box.y1]).toEqual([expect.closeTo(0, 6), expect.closeTo(60, 6)])
})

it("aligns the ink of short lines", () => {
  const first = (align: TextSettings["align"]) => {
    const { contours, box } = layText({ ...style("I\nMMM", "anton"), align }, RES)
    const xs = contours.flat().filter(([, y]) => y > 25).map(([x]) => x)
    return [Math.min(...xs) - box.x0, box.x1 - Math.max(...xs)]
  }
  expect(first("left")[0]).toBeCloseTo(0, 6)
  expect(first("right")[1]).toBeCloseTo(0, 6)
  const [l, r] = first("center")
  expect(l).toBeCloseTo(r, 6)
})

it("slides separate letters together and leaves a script where it is", () => {
  scoped((s) => {
    expect(pieceCount(section(style("CUSTOM", "anton"), s))).toBe(6)
    expect(pieceCount(section(style("CUSTOM", "anton"), s, true))).toBe(1)
    const word = style("mama", "pacifico")
    expect(layText(word, RES, true).box.x1).toBeCloseTo(layText(word, RES).box.x1, 1)
  })
})

it("never slides a letter over one before its neighbour", () => {
  scoped((s) => {
    for (const [text, font] of [["L'A", "anton"], ["J.P", "fredoka"]] as const) {
      const { lines } = layText(style(text, font), RES, true)
      const [first, , third] = lines[0].map((l) => s.own(new wasm.CrossSection(l, "NonZero")))
      const shared = s.own(first.intersect(third)).area()
      expect(shared / first.area()).toBeLessThan(0.05)
    }
  })
})

it("hangs a line on its neighbour near both ends", () => {
  scoped((s) => {
    const lines = layText(style("MMMM\nMMMM", "anton"), RES).lines.map((l) => s.own(new wasm.CrossSection(l.flat(), "NonZero")))
    const links = linkLines(lines, 3, s)
    const { min, max } = lines[0].bounds()
    const third = (max[0] - min[0]) / 3
    const xs = links.map(([a]) => a[0]).sort((a, b) => a - b)
    expect(xs).toHaveLength(2)
    expect(xs[0]).toBeLessThanOrEqual(min[0] + third + 1e-6)
    expect(xs[1]).toBeGreaterThanOrEqual(max[0] - third - 1e-6)
    // 30 mm between baselines less a 20 mm capital.
    for (const [a, b] of links) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeCloseTo(10, 1)
  })
})

it("ties loose pieces with the shortest links, resting on the baseline between straight sides", () => {
  scoped((s) => {
    const posts = s.own(new wasm.CrossSection([rect(0, 0, 4, 20), rect(10, 0, 14, 20), rect(0, 23, 4, 27)]))
    const links = linkPieces(posts, 2)
    expect(links).toHaveLength(2)
    const across = links.find(([a, b]) => Math.abs(a[0] - b[0]) > 1)!
    expect(across.map(([, y]) => y)).toEqual([1, 1])
    const tied = drawLinks(wasm, posts, links, 2, 48, s)
    expect(pieceCount(tied)).toBe(1)
    // 6 × 2 mm across and 3 × 2 mm up, plus round ends that stick out of a corner.
    expect(tied.area() - posts.area()).toBeGreaterThan(17.9)
    expect(tied.area() - posts.area()).toBeLessThan(20)
    expect(tied.bounds().min[1]).toBeCloseTo(0, 6)
    expect(linkPieces(tied, 2)).toEqual([])
  })
})

const circle = (r: number, s: Scope): CrossSection => s.own(wasm.CrossSection.circle(r, 120))

it("rounds a disc into half an ellipsoid on a straight side", () => {
  scoped((s) => {
    const m = s.own(raise(wasm, circle(5, s), 4, { kind: "balloon" }, FINE))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    // 3 of the 4 mm are round: π·25·1 + ⅔·π·25·3.
    expect(m.volume() / (Math.PI * 25 * 3)).toBeCloseTo(1, 1)
    expect(top(m, 0.05, 0.05)).toBeCloseTo(4, 1)
    // At half the radius, the ellipse stands at 1 + 3·√¾.
    expect(top(m, 2.5, 0)).toBeCloseTo(3.598, 1)
    expect(s.own(m.slice(0.9)).area()).toBeCloseTo(s.own(m.slice(0.1)).area(), 3)
  })
})

it("cuts a 45° chamfer and lowers the crown of a stroke that is narrower than it", () => {
  scoped((s) => {
    const m = s.own(raise(wasm, s.own(new wasm.CrossSection([rect(0, 0, 10, 40), rect(20, 0, 22, 40)])), 6, { kind: "chamfer", width: 2 }, FINE))
    expect(m.status()).toBe("NoError")
    expect(top(m, 5, 20)).toBeCloseTo(6, 5)
    expect(top(m, 1, 20)).toBeCloseTo(5, 5)
    expect(top(m, 21, 20)).toBeLessThan(5.01)
    expect(top(m, 21, 20)).toBeGreaterThan(4.5)
    expect(s.own(m.slice(3.9)).area()).toBeCloseTo(480, 3)
  })
})

it("extends below the floor without changing the crown", () => {
  scoped((s) => {
    for (const kind of ["straight", "balloon"] as const) {
      const m = s.own(raise(wasm, circle(5, s), 4, { kind }, FINE, 0.5))
      const { min, max } = m.boundingBox()
      expect([min[2], max[2]]).toEqual([expect.closeTo(-0.5, 5), expect.closeTo(4, 5)])
    }
  })
})

it.each(["balloon", "chamfer"] as const)("exports a certified %s word with its counters open", (kind) => {
  scoped((s) => {
    const word = section(style("Boa9", "fredoka"), s)
    const m = s.own(raise(wasm, word, 5, kind === "chamfer" ? { kind, width: 1 } : { kind }, FINE))
    expect(m.genus()).toBe(word.numContour() - 2 * pieceCount(word) + 1)
    expect(exportMesh(m, wasm, "mesh").warning).toBeUndefined()
  })
})

it("fills the pinholes of a glyph and keeps its counters", () => {
  scoped((s) => {
    const eight = letterSection(wasm, { ...style("8", "fredoka"), thicken: 0 }, { ...RES, segments: 60, tolerance: 0.01 }, false, s)
    expect([pieceCount(eight), eight.numContour()]).toEqual([1, 3])
  })
})

it("frees every letter it checks for thin strokes", () => {
  scoped((s) => {
    const word = section({ ...style("lua lua", "damion"), size: 8 }, s)
    const seen: CrossSection[] = []
    const spied = Object.create(word, {
      decompose: {
        value: () => {
          const parts = word.decompose()
          seen.push(...parts)
          return parts
        },
      },
    }) as CrossSection
    scoped((inner) => expect(hasThinStrokes(spied, { ...RES, segments: 60, tolerance: 0.01 }, inner)).toBe(true))
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.every((c) => (c as unknown as { isDeleted: () => boolean }).isDeleted())).toBe(true)
  })
})

it.each([
  ["P", "righteous"],
  ["F", "anton"],
] as const)("certifies the balloon crown of %s in %s, which vanishes along a thin strip", (text, font) => {
  scoped((s) => {
    const word = letterSection(wasm, { ...style(text, font), size: 14, thicken: 0 }, { arcStepDeg: 4, segments: 90, tolerance: 0.01 }, false, s)
    const m = s.own(raise(wasm, word, 2, { kind: "balloon" }, { rings: 10, segments: 90, tolerance: 0.01 }))
    expect(exportMesh(m, wasm, "mesh").warning).toBeUndefined()
    expect(m.boundingBox().max[2]).toBeCloseTo(2, 5)
  })
})

it.for(LETTER_FONTS)("certifies every character of %s with a shaped edge", { tags: ["deep"] }, (font) => {
  const q = { arcStepDeg: 4, rings: 10, segments: 90, tolerance: 0.01 }
  for (const size of [9, 14, 30])
    for (const text of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÁÃÇÉÍÓÕÚáãçéíóõú&!?.,")
      for (const edge of [{ kind: "balloon" }, { kind: "chamfer", width: size / 30 }] as const)
        scoped((s) => {
          const letter = letterSection(wasm, { ...style(text, font), size, thicken: 0 }, q, false, s)
          expect(() => exportMesh(s.own(raise(wasm, letter, size / 7, edge, q)), wasm, "mesh"), `${text} ${size} ${edge.kind}`).not.toThrow()
        })
})
