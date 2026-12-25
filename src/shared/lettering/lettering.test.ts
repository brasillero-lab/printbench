import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh } from "@/shared/geometry/mesh"
import type { Resolution } from "@/shared/geometry/shapes"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { LETTER_FONTS, loadFont, type LetterFont } from "@/shared/text/fonts"
import { missingChars } from "@/shared/text/layout"
import { fontSamples } from "../../../scripts/font-samples.mjs"
import samples from "./fontSamples.json"
import { acrossBand, splitEdges } from "./band"
import { QUALITY } from "./build"
import { layText, touchingLetters, type TextSettings } from "./layout"
import { drawLinks, linkLines, linkPieces, pieceCount } from "./links"
import { commonHalfStroke, halfStroke, raise, type Edge } from "./relief"
import { hasThinLetters, hasThinStrokes, letterSection } from "./section"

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

it.each([
  ["♥", "❤\uFE0F❤♡💙🖤", 1, 0],
  ["★", "⭐\uFE0F☆🌟", 1, 0],
  ["✨", "✦", 2, 0],
  ["🌸", "🌼🌺✿", 1, 1],
  ["🌙", "☾🌛", 1, 0],
  ["☁", "☁\uFE0F", 1, 0],
  ["👑", "♛", 1, 0],
] as const)("draws %s as tall as a capital in every font, whichever way it is typed", (char, others, pieces, holes) => {
  scoped((s) => {
    const shape = section(style(char, "fredoka"), s)
    const parts = shape.decompose().map((c) => s.own(c))
    expect(parts).toHaveLength(pieces)
    expect(shape.numContour() - parts.length).toBe(holes)
    const { min, max } = shape.bounds()
    expect(min[1]).toBeGreaterThan(-0.4)
    expect(min[1]).toBeLessThan(0.6)
    expect(max[1]).toBeGreaterThan(16)
    expect(max[1]).toBeLessThan(21)
    for (const font of LETTER_FONTS) expect(layText(style(char, font), RES)).toEqual(layText(style(char, "fredoka"), RES))
    const same = layText(style(char, "fredoka"), RES).contours
    for (const other of others.replaceAll("\uFE0F", "")) expect(layText(style(other, "fredoka"), RES).contours).toEqual(same)
    expect(layText(style(others, "fredoka"), RES).chars[0]).toHaveLength([...others.replaceAll("\uFE0F", "")].length)
  })
})

it.each(LETTER_FONTS)("fills the overlap of a letter of %s with a drawing", (font) => {
  scoped((s) => {
    for (const char of "♥★✨🌸🌙☁👑")
      for (const text of [`H${char}`, `${char}H`]) {
        const p = style(text, font)
        const { lines } = layText(p, RES, true)
        const letters = lines[0].map((loops) => s.own(new wasm.CrossSection(loops, "NonZero")))
        const [a, b] = letters
        expect(s.own(a.intersect(b)).area(), text).toBeGreaterThan(0.1)
        expect(section(p, s, true).area(), text).toBeCloseTo(s.own(a.add(b)).area(), 4)
      }
  })
})

it.each(["straight", "balloon", "chamfer"] as const)("raises every drawing with a %s finish into a certified solid", (kind) => {
  scoped((s) => {
    for (const size of [8, 14, 40, 150]) {
      const flat = letterSection(wasm, { ...style("♥★✨🌸🌙☁👑", "lora"), size, thicken: 0 }, QUALITY.export, false, s)
      const edge: Edge = kind === "chamfer" ? { kind, width: 0.4 } : { kind }
      const solid = s.own(raise(wasm, flat, size / 5, edge, QUALITY.export))
      expect(solid.boundingBox().max[2]).toBeCloseTo(size / 5, 3)
      expect(() => exportMesh(solid, wasm, "mesh")).not.toThrow()
      expect(solid.decompose().map((m) => s.own(m))).toHaveLength(8)
    }
  })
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

it("gives each line its own height, and a gap that follows both", () => {
  const heights = (p: TextSettings) => layText(p, RES).lines.map((line) => {
    const ys = line.flat(2).map(([, y]) => y)
    return [Math.min(...ys), Math.max(...ys)]
  })
  const p = style("H\nH\nH", "anton")
  const near = (rows: number[][]) => rows.map((row) => row.map((y) => expect.closeTo(y, 6)))
  // 10 mm between lines when the larger is 20 mm at 150%, and 5 mm when both are 10 mm.
  expect(heights(p)).toEqual(near([[60, 80], [30, 50], [0, 20]]))
  expect(heights({ ...p, line1: 50 })).toEqual(near([[60, 70], [30, 50], [0, 20]]))
  expect(heights({ ...p, line2: 50, line3: 50 })).toEqual(near([[35, 55], [15, 25], [0, 10]]))
  // One line has the height that the person typed.
  expect(layText({ ...style("H", "anton"), line1: 50 }, RES)).toEqual(layText(style("H", "anton"), RES))
  // Spacing is a share of each line.
  const wide = (line2: number) => width({ ...style("I\nHH", "anton"), line2, spacing: 50 })
  expect(wide(50)).toBeCloseTo(wide(100) / 2, 6)
})

it.each(LETTER_FONTS)("lets no line of %s run into the other when one of them shrinks", (font) => {
  // The least distance along any upright between the ink of the two lines.
  const gap = (text: string, sizes: Partial<TextSettings> = {}) => {
    const [above, below] = layText({ ...style(text, font), ...sizes }, RES).lines.map((line) => line.flat())
    const ys = (loops: Vec2[][], x: number, pick: typeof Math.max) =>
      pick(...loops.flatMap((loop) => loop.flatMap((b, i) => {
        const a = loop.at(i - 1)!
        return (a[0] <= x) === (b[0] <= x) ? [] : [a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]
      })))
    return Math.min(...Array.from({ length: 1200 }, (_, i) => -150 + i / 4).map((x) => ys(above, x, Math.min) - ys(below, x, Math.max)))
  }
  // A shorter line also moves sideways, so a tail can end above another letter and graze it.
  for (const text of ["Jorge\nDENTISTA", "Quarto da\nÁgata"]) {
    const equal = gap(text)
    if (equal > 0.4) for (const small of [30, 50, 70]) for (const line of ["line1", "line2"] as const) expect(gap(text, { [line]: small }), `${text} ${line} ${small}`).toBeGreaterThan(-0.05)
  }
  // Lines set closer than their height, which the letters without tails or accents allow.
  for (const text of ["ANNA\nana", "AAAA\nmmmm"])
    for (const leading of [90, 95]) if (gap(text, { leading }) > 0) for (const line2 of [20, 30, 60]) expect(gap(text, { leading, line2 }), `${text} ${leading} ${line2}`).toBeGreaterThan(0)
})

it("measures the strokes of a letter again where it is smaller", () => {
  scoped((s) => {
    const thin = (o: Partial<TextSettings>) => hasThinLetters(wasm, { ...style("Ana Maria\nMaria", "atkinson"), size: 14, thicken: 0, ...o }, { ...QUALITY.preview }, s)
    expect(thin({})).toBe(false)
    expect(thin({ line2: 50 })).toBe(true)
  })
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

it.each([
  ["Z", "pacifico"],
  ["T", "bangers"],
  ["7", "oleo-script"],
] as const)("keeps a 150 mm %s in %s within the chord of its true curve", (text, font) => {
  const at = (res: Resolution) => layText({ ...style(text, font), size: 150 }, res).contours
  const off = (drawn: Vec2[][], [x, y]: Vec2) => Math.min(...drawn.flatMap((l) => l.map(([bx, by], i) => {
    const [ax, ay] = l.at(i - 1)!
    const [dx, dy] = [bx - ax, by - ay]
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(x - ax - t * dx, y - ay - t * dy)
  })))
  const curve = at({ arcStepDeg: 1 }).flat()
  const worst = (res: Resolution) => Math.max(...curve.map((p) => off(at(res), p)))
  expect(worst({ arcStepDeg: 4 })).toBeGreaterThan(0.1)
  expect(worst({ arcStepDeg: 4, chord: 0.02 })).toBeLessThan(0.025)
  expect(worst({ arcStepDeg: 12, chord: 0.1 })).toBeLessThan(0.11)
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

/** mm: the deepest dent and the highest ridge, square to the surface that the distance from the outline calls for. */
function flaws(m: Manifold, outline: CrossSection, ideal: (inset: number) => number) {
  const sides = outline.toPolygons().flatMap((l) => l.map((a, i) => [a, l[(i + 1) % l.length]]))
  const away = (x: number, y: number) => {
    let best = Infinity
    for (const [[ax, ay], [bx, by]] of sides) {
      const [dx, dy] = [bx - ax, by - ay]
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy))
    }
    return best
  }
  const { triVerts, vertProperties, numProp } = m.getMesh()
  let [dent, ridge] = [0, 0]
  for (let f = 0; f < triVerts.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [...vertProperties.slice(triVerts[f + k] * numProp, triVerts[f + k] * numProp + 3)])
    // Walls and the floor are not part of the crown.
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0.01) continue
    for (const w of [[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4], [1, 9, 9], [9, 1, 9], [9, 9, 1]]) {
      const n = w[0] + w[1] + w[2]
      const [x, y, z] = [0, 1, 2].map((k) => (w[0] * a[k] + w[1] * b[k] + w[2] * c[k]) / n)
      const d = away(x, y)
      if (d < 0.05) continue
      const off = (z - ideal(d)) / Math.hypot(1, (ideal(d + 0.001) - ideal(d - 0.001)) / 0.002)
      dent = Math.max(dent, -off)
      ridge = Math.max(ridge, off)
    }
  }
  return { dent, ridge }
}

const EXPORT = { arcStepDeg: 4, chord: 0.02, rings: 9, segments: 90, tolerance: 0.01 }

it.each([
  ["MAX", "lilita", 14, 4, 0.07],
  ["MAX", "bungee", 14, 4, 0.06],
  ["MAX", "alfa-slab", 14, 2, 0.05],
  ["Lucas", "pacifico", 14, 2, 0.05],
  // Long straight stems, where one triangle can span a whole stroke. Under one print layer.
  ["Lucas", "alfa-slab", 40, 10, 0.15],
  ["MAX", "anton", 40, 10, 0.15],
  ["HEIL", "alfa-slab", 60, 8, 0.15],
] as const)("leaves no groove or ridge on the balloon strokes of %s in %s at %d mm", (text, font, size, depth, limit) => {
  scoped((s) => {
    const word = letterSection(wasm, { ...style(text, font), size, thicken: 0 }, EXPORT, false, s)
    const half = halfStroke(word) - 0.03
    const rise = Math.min(half, 0.75 * depth)
    const { dent, ridge } = flaws(s.own(raise(wasm, word, depth, { kind: "balloon" }, EXPORT)), word, (d) => depth - rise + rise * Math.sqrt(1 - (1 - Math.min(1, d / half)) ** 2))
    expect(dent).toBeLessThan(limit)
    expect(ridge).toBeLessThan(limit)
  })
})

it("cuts a clean chamfer across strokes that are narrower than it", () => {
  scoped((s) => {
    const word = letterSection(wasm, { ...style("Íris", "pacifico"), size: 9, thicken: 0 }, EXPORT, false, s)
    const { dent, ridge } = flaws(s.own(raise(wasm, word, 1.5, { kind: "chamfer", width: 0.6 }, EXPORT)), word, (d) => 0.9 + Math.min(0.6, d))
    expect(dent).toBeLessThan(0.06)
    expect(ridge).toBeLessThan(0.06)
  })
})

it.each([
  ["LUIZ", "atkinson"],
  ["LUIZ", "alfa-slab"],
  // The inner contour turns back on itself where the bar of the 5 meets its stem.
  ["257", "alfa-slab"],
  // Two long strokes that meet at a sharp angle take many cuts to settle.
  ["V", "anton"],
  ["Z7", "atkinson"],
] as const)("cuts a clean chamfer almost as wide as the strokes of %s in %s", (text, font) => {
  scoped((s) => {
    const word = letterSection(wasm, { ...style(text, font), size: 40, thicken: 0 }, EXPORT, false, s)
    const width = 0.8 * commonHalfStroke(word, s)
    const { dent, ridge } = flaws(s.own(raise(wasm, word, 10, { kind: "chamfer", width }, EXPORT)), word, (d) => 10 - width + Math.min(width, d))
    expect(dent).toBeLessThan(0.15)
    expect(ridge).toBeLessThan(0.15)
  })
})

it("raises the crest of a narrow stroke to its own height", () => {
  scoped((s) => {
    // A 10 mm stroke next to a 4 mm one. At 2 of the 5 mm, the ellipse stands at 1 + 3·√(1 − 0.6²).
    const m = s.own(raise(wasm, s.own(new wasm.CrossSection([rect(0, 0, 10, 40), rect(20, 0, 24, 40)])), 4, { kind: "balloon" }, { ...FINE, rings: 3 }))
    // Level all along, not only halfway.
    for (const y of [3, 10, 20.1, 30, 37]) expect(top(m, 22, y)).toBeCloseTo(3.4, 1)
    expect(top(m, 5, 20.1)).toBeCloseTo(4, 1)
  })
})

it("measures the widest stroke of several pieces", () => {
  scoped((s) => {
    const shapes = s.own(new wasm.CrossSection([rect(0, 0, 3, 40), rect(10, 0, 18, 30), rect(30, 0, 60, 2)]))
    expect(halfStroke(shapes)).toBeGreaterThan(3.9)
    expect(halfStroke(shapes)).toBeLessThanOrEqual(4)
    // The widest stroke is in the piece with the most outline for its area.
    const comb = [[0, 0], [40, 0], [40, 1], [9, 1], [9, 9], [1, 9], [1, 1], [0, 1]] as Vec2[]
    const block = s.own(new wasm.CrossSection([comb.map(([x, y]): Vec2 => [x, y]), rect(50, 0, 57, 90)]))
    expect(halfStroke(block)).toBeGreaterThan(3.9)
  })
})

it("never cuts a triangle so low that rounding could turn it over", () => {
  const cut = (height: number) => {
    const points: Vec2[] = [[0, 0], [10, 0], [5, height], [5, -3]]
    const middle = () => points.push([2.5, 0]) - 1
    return splitEdges(points, [[0, 1, 2], [1, 0, 3]], () => true, middle).length
  }
  // The smallest part of a face can be a sixteenth of it, and it has to stand 0.0001 mm tall.
  expect(cut(0.0015)).toBe(2)
  expect(cut(0.0017)).toBe(4)
  // Three points in line: the swap would leave one of its triangles flat.
  const line: Vec2[] = [[0, 0], [5, 0.00001], [10, 0], [5, 8]]
  expect(acrossBand(line, [[0, 1, 3], [1, 2, 3]])).toHaveLength(2)
  expect(acrossBand(line, [[0, 1, 3], [1, 2, 3]]).some((f) => !f.includes(3))).toBe(false)
})

it("swaps long triangles for ones that cross the band", () => {
  // A flat strip with a bend: the first triangulation runs along the bottom.
  const points: Vec2[] = [[0, 0], [5, -0.2], [10, 0], [10, 1], [5, 0.8], [0, 1]]
  const area = (faces: readonly (readonly number[])[]) => faces.reduce((sum, [a, b, c]) => {
    const twice = (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[b][1] - points[a][1]) * (points[c][0] - points[a][0])
    expect(twice).toBeGreaterThan(0)
    return sum + twice / 2
  }, 0)
  const before = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]]
  const after = acrossBand(points, before)
  expect(area(after)).toBeCloseTo(area(before), 9)
  expect(after.some((f) => f.includes(0) && f.includes(2))).toBe(false)
  expect(after.some((f) => f.includes(1) && f.includes(4))).toBe(true)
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
    const eight = letterSection(wasm, { ...style("8", "fredoka"), thicken: 0 }, { ...RES, chord: 0.02, segments: 60, tolerance: 0.01 }, false, s)
    expect([pieceCount(eight), eight.numContour()]).toEqual([1, 3])
  })
})

it("looks for thin strokes in each letter, not where two of them graze", () => {
  scoped((s) => {
    const thin = (text: string, font: LetterFont) => hasThinLetters(wasm, { ...style(text, font), size: 14, thicken: 0 }, EXPORT, s)
    expect(thin("MARIA", "bangers")).toBe(false)
    expect(thin("MARIA", "oleo-script")).toBe(false)
    expect(thin("Ana", "anton")).toBe(true)
  })
})

it("names letters that barely graze", () => {
  expect(touchingLetters({ ...style("MARIA", "oleo-script"), size: 40, thicken: 0 })).toEqual({ pairs: [["M", "A"]], spacing: 2 })
})

it("frees every letter it checks for thin strokes", () => {
  scoped((s) => {
    const word = section({ ...style("lua lua", "pacifico"), size: 8 }, s)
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
    scoped((inner) => expect(hasThinStrokes(spied, { ...RES, chord: 0.02, segments: 60, tolerance: 0.01 }, inner)).toBe(true))
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.every((c) => (c as unknown as { isDeleted: () => boolean }).isDeleted())).toBe(true)
  })
})

it.each([
  ["P", "righteous"],
  ["F", "anton"],
] as const)("certifies the balloon crown of %s in %s, which vanishes along a thin strip", (text, font) => {
  scoped((s) => {
    const word = letterSection(wasm, { ...style(text, font), size: 14, thicken: 0 }, { arcStepDeg: 4, chord: 0.02, segments: 90, tolerance: 0.01 }, false, s)
    const m = s.own(raise(wasm, word, 2, { kind: "balloon" }, EXPORT))
    expect(exportMesh(m, wasm, "mesh").warning).toBeUndefined()
    expect(m.boundingBox().max[2]).toBeCloseTo(2, 5)
  })
})

it.for(LETTER_FONTS)("certifies every character of %s with a shaped edge", { tags: ["deep"] }, (font) => {
  const q = EXPORT
  for (const size of [9, 14, 30])
    for (const text of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÁÃÇÉÍÓÕÚáãçéíóõú&!?.,")
      for (const kind of ["balloon", "narrow", "wide"] as const)
        scoped((s) => {
          const letter = letterSection(wasm, { ...style(text, font), size, thicken: 0 }, q, false, s)
          // As wide as the tools allow, for the relief below.
          const width = kind === "narrow" ? size / 30 : Math.min(size / 7 - 0.2, 0.8 * commonHalfStroke(letter, s))
          const edge: Edge = kind === "balloon" ? { kind } : { kind: "chamfer", width }
          expect(() => exportMesh(s.own(raise(wasm, letter, size / 7, edge, q)), wasm, "mesh"), `${text} ${size} ${kind}`).not.toThrow()
        })
})
