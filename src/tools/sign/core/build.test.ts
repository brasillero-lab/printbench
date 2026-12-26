import { unzipSync } from "fflate"
import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold, signedVolume } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import type { Quality } from "@/shared/lettering/build"
import { layText } from "@/shared/lettering/layout"
import { placedBounds, readThreeMf, type ReadItem } from "@/shared/test/threemf"
import { LETTER_FONTS, loadFont } from "@/shared/text/fonts"
import { buildExport, preview } from "../worker/build"
import { looseAdvice, smallest } from "./advice"
import { buildParts } from "./build"
import { defaults, dimensions, footing, hasTails, largestSize, layout, letterBox, plateFrame, validate, type Field, type Sign } from "./params"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await Promise.all(LETTER_FONTS.map(loadFont))
})

const at = ({ mesh, transform }: ReadItem) => placedBounds(mesh, transform)
const BED = { bedWidth: 260, bedDepth: 260 }
const sign = (p: Partial<Sign>): Sign => ({ ...defaults, ...p })
const plate = (p: Partial<Sign>) => sign({ shape: "plate", relief: 2, size: 25, ...p })

function whole(p: Sign, s: Scope, quality: Quality = "export") {
  const parts = buildParts(wasm, p, quality)
  const letters = s.own(parts.letters)
  const body = parts.body && s.own(parts.body)
  const solid = body ? s.own(letters.add(body)) : letters
  expect(solid.status()).toBe("NoError")
  return { ...parts, letters, body, solid }
}
const bodies = (m: Manifold, s: Scope) => m.decompose().map((c) => s.own(c)).length
const issue = (p: Sign, field: Field) => {
  const found = validate(p)[field]
  return found && messageText(found)
}

it("stands a joined name on a base that prints flat on its back", () => {
  scoped((s) => {
    const { solid, letters, body, links } = whole(defaults, s)
    expect(bodies(solid, s)).toBe(1)
    // The dot of the i.
    expect(links).toBe(1)
    const box = solid.boundingBox()
    expect(box.min[2]).toBe(0)
    expect(box.max[2]).toBeCloseTo(28, 4)
    expect(box.min[1]).toBeCloseTo(-10, 4)
    expect(letters.boundingBox().max[2]).toBeCloseTo(12, 4)
    expect(body!.boundingBox().max[1]).toBeCloseTo(1.6, 4)
    // Nothing overhangs: every section fits inside the one below it.
    for (const z of [0.1, 6, 11.9, 12.1, 20, 27.9]) {
      const above = s.own(solid.slice(z))
      const below = s.own(solid.slice(z - 0.09))
      expect(s.own(above.subtract(below)).area()).toBeLessThan(0.01)
    }
    const size = dimensions(defaults)
    expect(size.width).toBeCloseTo(box.max[0] - box.min[0], 1)
    expect(size.height).toBeCloseTo(box.max[1] - box.min[1], 1)
  })
})

it("shows the desk sign standing with the text facing the front", () => {
  const shown = preview(wasm, defaults, BED)
  const z = shown.body!.positions.filter((_, i) => i % 3 === 2)
  const y = shown.letters.positions.filter((_, i) => i % 3 === 1)
  expect(Math.min(...z)).toBeCloseTo(0, 4)
  expect([Math.min(...y), Math.max(...y)]).toEqual([expect.closeTo(-12, 4), expect.closeTo(0, 4)])
})

it("shows a cedilla and tails in front of a strip that carries the other letters", () => {
  scoped((s) => {
    const p = sign({ text: "Gonçalves", font: "anton" })
    const { solid, letters, body } = whole(p, s)
    expect(bodies(solid, s)).toBe(1)
    const plain = whole({ ...p, text: "Goncalves" }, s)
    const low = letters.boundingBox().min[1]
    expect(low).toBeLessThan(-5)
    expect(plain.letters.boundingBox().min[1]).toBeGreaterThan(-1)
    // The strip is 0.4 of the 12 mm letters: the mark still stands 7.2 mm in front of it.
    const mark = s.own(s.own(letters.slice(6)).intersect([[[-500, -50], [500, -50], [500, -2], [-500, -2]]]))
    expect(mark.area()).toBeGreaterThan(5)
    expect(s.own(mark.intersect(s.own(body!.slice(6)))).area()).toBeLessThan(mark.area() / 2)
    const strip = s.own(s.own(body!.slice(4.7)).subtract(s.own(body!.slice(4.9))))
    expect(strip.bounds().max[1]).toBeCloseTo(1.6, 4)
    expect(solid.boundingBox().min[1]).toBeCloseTo(low - 10, 1)
    expect(dimensions(p).height).toBeCloseTo(solid.boundingBox().max[1] - solid.boundingBox().min[1], 1)
  })
})

it("does not take a thick stroke for a tail", () => {
  const p = sign({ text: "Ana", font: "fredoka", size: 20 })
  expect(hasTails({ ...p, thicken: 2 })).toBe(false)
  expect(hasTails({ ...p, text: "Ang", thicken: 2 })).toBe(true)
})

it("judges tails and the foot by the line that stands on the base", () => {
  const p = sign({ text: "Souza\nJorge", font: "fredoka", size: 40, line2: 30 })
  expect(hasTails(p)).toBe(true)
  expect(hasTails({ ...p, text: "Jorge\nSouza" })).toBe(false)
  // 4% of 40 mm and of 16 mm letters.
  expect(footing({ ...p, line2: 100 })).toBeCloseTo(1.6, 6)
  expect(footing({ ...p, line2: 40 })).toBeCloseTo(0.64, 6)
})

it("ends hidden tails inside a low base", () => {
  const p = sign({ text: "Jorge", font: "chewy", baseHeight: 4, tails: "hide" })
  scoped((s) => {
    const { solid, letters } = whole(p, s)
    expect(solid.boundingBox().min[1]).toBeCloseTo(-4, 4)
    expect(letters.boundingBox().min[1]).toBeCloseTo(0, 4)
    expect(bodies(solid, s)).toBe(1)
  })
})

it("keeps wide bridges inside the text and above the underside of the base", () => {
  scoped((s) => {
    const joined = sign({ text: "Mimi", font: "anton", size: 141, shape: "letters", link: 12 })
    const { min, max } = whole(joined, s).solid.boundingBox()
    expect(max[0] - min[0]).toBeCloseTo(dimensions(joined).width, 1)
    expect(max[1] - min[1]).toBeCloseTo(dimensions(joined).height, 1)
    const desk = sign({ text: "Ana - Lia", size: 20, baseHeight: 4, link: 12, tails: "hide" })
    const { letters, solid } = whole(desk, s)
    expect(letters.boundingBox().min[1]).toBeGreaterThan(-1e-6)
    expect(solid.boundingBox().min[1]).toBeCloseTo(-4, 4)
    expect(bodies(solid, s)).toBe(1)
  })
})

it("keeps the full thickness when strokes are too narrow for the chamfer, and says which one it used", () => {
  scoped((s) => {
    const p = sign({ text: "H", font: "anton", size: 12, shape: "letters", depth: 6, edge: "chamfer", chamfer: 5 })
    const sizes = (["preview", "export"] as const).map((quality) => {
      const { solid, chamfer } = whole(p, s, quality)
      expect(solid.boundingBox().max[2]).toBeCloseTo(6, 5)
      return chamfer!
    })
    expect(sizes[0]).toBeCloseTo(sizes[1], 1)
    expect(sizes[0]).toBeLessThan(1.5)
    expect(whole({ ...p, chamfer: 0.4 }, s).chamfer).toBeUndefined()
    const parts = whole(sign({ text: "Marina Lu", shape: "letters", join: "loose", edge: "chamfer", chamfer: 5 }), s)
    for (const piece of parts.solid.decompose()) expect(s.own(piece).boundingBox().max[2]).toBeCloseTo(12, 5)
  })
  expect(validate(sign({ shape: "letters", depth: 0.6, edge: "chamfer", chamfer: 0.4 }))).toEqual({})
})

it("holds two lines with at least two bars", () => {
  scoped((s) => {
    for (const shape of ["stand", "letters"] as const) {
      const p = sign({ text: "Família\nSouza", font: "fredoka", shape })
      const { solid } = whole(p, s)
      // The gap between the lines, above the o and below the F.
      const between = [30, 45, 50].map((y) => {
        const cut = s.own(s.own(solid.slice(2)).intersect([[[-500, y], [500, y], [500, y + 0.1], [-500, y + 0.1]]]))
        return cut.numContour()
      })
      expect(Math.min(...between)).toBeGreaterThanOrEqual(2)
      expect(bodies(solid, s)).toBe(1)
    }
  })
})

it("shows an underscore that barely leaves the line", () => {
  scoped((s) => {
    const p = sign({ text: "ana_maria", font: "pacifico" })
    const { letters } = whole(p, s)
    const plain = whole({ ...p, text: "ana maria" }, s)
    const below = (m: Manifold) => s.own(s.own(m.slice(6)).intersect([[[-500, -50], [500, -50], [500, -0.7], [-500, -0.7]]])).area()
    expect(below(letters) - below(plain.letters)).toBeGreaterThan(60)
  })
})

it("keeps two supports under a short line when the bridges are wide", () => {
  scoped((s) => {
    const { solid } = whole(sign({ text: "PARABÉNS\nBIA", font: "anton", link: 9 }), s)
    const cut = s.own(s.own(solid.slice(2)).intersect([[[-500, 50], [500, 50], [500, 50.1], [-500, 50.1]]]))
    expect(cut.numContour()).toBe(2)
  })
})

it("stands an underscore up, and refuses to sink a text whole", () => {
  scoped((s) => {
    const p = sign({ text: "_", font: "fredoka", edge: "balloon" })
    const { solid } = whole(p, s)
    expect(bodies(solid, s)).toBe(1)
    expect(solid.boundingBox().max[1] - solid.boundingBox().min[1]).toBeCloseTo(dimensions(p).height, 1)
    expect(issue({ ...p, tails: "hide" }, "text")).toBe("Nada deste texto fica acima da linha. Mostre as partes abaixo dela ou troque o texto.")
  })
})

it("keeps a neck of 4 mm between letters on a plate with a slim margin", () => {
  scoped((s) => {
    const { body } = whole(plate({ text: "Sant'Ana", font: "pacifico", margin: 1 }), s)
    const inset = s.own(s.own(body!.slice(1)).offset(-1.4, "Round", 2, 90))
    expect(inset.toPolygons().length).toBeLessThanOrEqual(2)
  })
})

it("warns when joined letters hang on by a sliver", () => {
  scoped((s) => {
    const thin = (o: Partial<Sign>, quality?: Quality) => whole(sign({ shape: "letters", font: "bangers", ...o }), s, quality).thin
    // The accent only grazes the letter below it.
    expect(thin({ text: "Vinícius", size: 14 })).toBe(true)
    expect(thin({ text: "Vinícius", size: 14 }, "preview")).toBe(true)
    expect(thin({ text: "Luís", size: 9, thicken: 0.1 })).toBe(true)
    expect(thin({ text: "Vinícius", size: 40 })).toBe(false)
    for (const quality of ["preview", "export"] as const) {
      for (const shape of ["letters", "stand"] as const) expect(thin({ text: "Põe", font: "bungee", size: 59, thicken: 0.9, shape }, quality)).toBe(true)
      for (const thicken of [0.8, 1]) expect(thin({ text: "Põe", font: "bungee", size: 59, thicken }, quality)).toBe(false)
      expect(thin({ text: "Luís", font: "oleo-script", size: 21, thicken: 1.1 }, quality)).toBe(true)
    }
    // On a plate the same contact holds nothing.
    expect(whole(plate({ text: "Vinícius", font: "bangers", size: 14 }), s).thin).toBe(false)
  })
})

it("decides what meets on the outline of the file, in the preview too", () => {
  scoped((s) => {
    for (const [o, thin] of [
      [{ text: "Bia", font: "fredoka", size: 38 }, undefined],
      // The dot only grazes the i in the file.
      [{ text: "Bia", font: "fredoka", size: 40 }, true],
      [{ text: "Cláudia", font: "pacifico", size: 14, thicken: 0.2 }, true],
      [{ text: "Cláudia", font: "pacifico", size: 14, thicken: 0.2, shape: "stand" }, true],
    ] as const) {
      const p = sign({ shape: "letters", thicken: 0.5, ...o })
      const [a, b] = (["preview", "export"] as const).map((quality) => whole(p, s, quality))
      expect([a.links, a.pieces, a.thin], o.text).toEqual([b.links, b.pieces, b.thin])
      const parts = s.own(s.own(b.solid.slice(p.depth / 2)).offset(-0.4, "Round", 2, 90)).decompose().map((c) => s.own(c)).filter((c) => c.area() > 0.05)
      expect(b.thin).toBe(p.shape === "stand" ? thin : parts.length > 1)
      if (thin !== undefined) expect(b.thin).toBe(thin)
    }
  })
})

it("bridges gaps too small for the preview to show", () => {
  scoped((s) => {
    for (const o of [
      { text: "50%", font: "bangers", size: 18, thicken: 0.1, shape: "stand" },
      { text: "Luís\nSilva", font: "lora", size: 46, thicken: 2.6, shape: "letters" },
      { text: "%", font: "fredoka", size: 135, thicken: 2.5, shape: "stand" },
    ] as const) {
      const { solid, links } = whole(sign(o), s)
      expect(bodies(solid, s), o.text).toBe(1)
      expect(whole(sign(o), s, "preview").links).toBe(links)
    }
  })
})

it("names touching letters that the rows miss", () => {
  const at = (text: string, font: Sign["font"], thicken = 0) => looseAdvice(wasm, loose({ text, font, size: 40, thicken }), BED).touching
  expect(at("IVY", "lilita")).toMatchObject({ a: "V", b: "Y", count: 1 })
  expect(at("Luís", "bangers", 0.5)?.spacing).toBeGreaterThan(0)
})

it("announces the length that joined letters have in the file", () => {
  scoped((s) => {
    // Each join moves the next letter, so small differences would add up.
    for (const [text, font, size, width] of [["2026", "chewy", 109, 260.04], ["Miguel", "lora", 70, 259.93]] as const) {
      const p = sign({ text, font, size, shape: "letters" })
      for (const quality of ["preview", "export"] as const) {
        const { min, max } = whole(p, s, quality).solid.boundingBox()
        expect(max[0] - min[0], `${text} ${quality}`).toBeCloseTo(width, 1)
      }
      expect(dimensions(p).width).toBeCloseTo(width, 1)
    }
  })
})

it("does not call the crossing of two joined letters a thin stroke", () => {
  scoped((s) => expect(whole(sign({ text: "Ana Lia", font: "atkinson", shape: "letters" }), s).thin).toBe(false))
})

it("notices loose letters that touch", () => {
  scoped((s) => {
    const p = sign({ text: "Ana", shape: "letters", join: "loose" })
    expect(whole(p, s).fused).toBe(true)
    expect(whole({ ...p, spacing: 40 }, s)).toMatchObject({ fused: false, pieces: 3 })
    expect(whole({ ...p, text: "Lia", font: "lilita" }, s)).toMatchObject({ fused: false, pieces: 4 })
    expect(whole({ ...p, text: "Lia", font: "lilita", thicken: 3 }, s).fused).toBe(true)
  })
})

it("keeps loose letters apart and ties joined ones into one solid", () => {
  scoped((s) => {
    const p = sign({ text: "Lia", font: "lilita", shape: "letters", depth: 10 })
    const loose = whole({ ...p, join: "loose" }, s)
    expect(loose.pieces).toBe(4)
    expect(bodies(loose.solid, s)).toBe(4)
    const joined = whole({ ...p, join: "joined" }, s)
    expect([joined.pieces, bodies(joined.solid, s), joined.links]).toEqual([1, 1, 1])
    const words = whole({ ...p, text: "Ana Lia\nBar", join: "joined" }, s)
    expect(bodies(words.solid, s)).toBe(1)
    expect(words.links).toBeGreaterThanOrEqual(3)
  })
})

it("rests a bridge of the chosen width on the baseline", () => {
  scoped((s) => {
    for (const link of [4, 8]) {
      const { solid } = whole(sign({ text: "I I", font: "anton", shape: "letters", depth: 5, link }), s)
      const strip = s.own(s.own(wasm.CrossSection.square([0.1, 200], true)).intersect(s.own(solid.slice(2))))
      expect(strip.area() / 0.1).toBeCloseTo(link, 2)
      expect(strip.bounds().min[1]).toBeCloseTo(0, 2)
    }
  })
})

it.each([
  ["Ana Lia", "righteous", 2.5],
  ["OI!\ntudo bem", "atkinson", 1],
  ["João é 27", "bangers", 1.5],
] as const)("follows %j in %s with one plate and no holes", (text, font, margin) => {
  scoped((s) => {
    const { solid, body } = whole(plate({ text, font, margin }), s)
    expect(bodies(body!, s)).toBe(1)
    expect(body!.genus()).toBe(0)
    expect(bodies(solid, s)).toBe(1)
    const box = body!.boundingBox()
    const size = dimensions(plate({ text, font, margin }))
    expect(size.width).toBeCloseTo(box.max[0] - box.min[0], 1)
    expect(size.height).toBeCloseTo(box.max[1] - box.min[1], 1)
  })
})

it("keeps the margin all around the letters", () => {
  scoped((s) => {
    const { body, letters } = whole(plate({ text: "Maria", font: "fredoka", margin: 3 }), s)
    const outline = s.own(body!.slice(2))
    const ink = s.own(letters.slice(5))
    expect(s.own(s.own(ink.offset(2.95, "Round", 2, 90)).subtract(outline)).area()).toBeLessThan(0.05)
    expect(s.own(s.own(ink.offset(3.05, "Round", 2, 90)).subtract(outline)).area()).toBeGreaterThan(1)
  })
})

it("fills the space between two lines", () => {
  scoped((s) => {
    const p = plate({ text: "Quarto da\nMaria Júlia" })
    const outline = s.own(whole(p, s).body!.slice(0.5))
    // 25 mm letters, 37.5 mm between lines: the gap is centred near y = 31.
    const gap = s.own(outline.intersect([[[-500, 30.9], [500, 30.9], [500, 31], [-500, 31]]]))
    const upper = layText({ ...p, text: "Quarto da" }, { arcStepDeg: 15 }).box
    expect(gap.numContour()).toBe(1)
    expect(gap.area() / 0.1).toBeGreaterThan(upper.x1 - upper.x0)
  })
})

/** The middle of each hole, from the left, and the solid outline around them. */
function drilled(p: Sign, s: Scope) {
  const { body, solid } = whole(p, s)
  expect(bodies(solid, s)).toBe(1)
  expect(body!.genus()).toBe(2)
  const box = body!.boundingBox()
  const size = dimensions(p)
  expect(size.width).toBeCloseTo(box.max[0] - box.min[0], 1)
  expect(size.height).toBeCloseTo(box.max[1] - box.min[1], 1)
  const loops = s.own(body!.slice(0.5)).toPolygons()
  const area = (l: Vec2[]) => l.reduce((a, [x, y], i) => a + x * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * y, 0) / 2
  const holes = loops.filter((l) => area(l) < 0).map((l) => [0, 1].map((k) => l.reduce((a, v) => a + v[k], 0) / l.length))
  holes.sort((a, b) => a[0] - b[0])
  expect(holes).toHaveLength(2)
  return { holes, box, outline: s.own(new wasm.CrossSection(loops.filter((l) => area(l) > 0))) }
}

it.each([
  ["Ateliê 🌸\nBotânico", "lora", 32, 130, 8],
  ["Ateliê Botânico\n🌸 Flores", "alfa-slab", 28, 130, 8],
  ["Ateliê 🌸\nBotânico", "pacifico", 40, 250, 5],
  // The wide line ends in a low letter, far below the ear.
  ["Lar\ndoce lar", "lora", 40, 150, 5],
  ["Café\nda Maria", "pacifico", 40, 150, 5],
  // Short lines half way up.
  ["Maria Clara\ne\nJoão Pedro", "lora", 32, 130, 5],
  ["Dra. Conceição\nDentista\nCRO 1\nAtende aqui", "atkinson", 32, 130, 5],
  // A margin thinner than an ear.
  ["Quarto da\nMaria Júlia", "lora", 32, 150, 1],
] as const)("holds %j in %s, %i mm tall with lines at %i percent and a margin of %i, by two firm screws half way up", (text, font, size, leading, margin) => {
  scoped((s) => {
    const { holes, box, outline } = drilled(plate({ text, font, leading, margin, size, mount: "screws" }), s)
    for (const [x, y] of holes) {
      expect(y).toBeCloseTo((box.min[1] + box.max[1]) / 2, 0)
      // 6.2 mm from the axis to the edge of the ear.
      expect(Math.min(x - box.min[0], box.max[0] - x)).toBeCloseTo(Math.max(6.2, margin - 6.2), 0)
    }
    // An ear is 12.4 mm wide. Without 5.5 mm all around, what is left still goes from one screw to the other.
    const core = s.own(outline.offset(-5.5, "Round", 2, 48)).decompose().map((c) => s.own(c).bounds())
    expect(core.some((c) => c.min[0] < holes[0][0] + 1 && c.max[0] > holes[1][0] - 1)).toBe(true)
    // No long arm either: 14 mm in from each ear, the plate is at least twice as tall as one.
    for (const x of [holes[0][0] + 20, holes[1][0] - 20]) {
      const column = s.own(outline.intersect([[[x, -500], [x + 0.1, -500], [x + 0.1, 500], [x, 500]]]))
      const y = holes[0][1]
      const pieces = column.decompose().map((part) => s.own(part))
      const support = pieces.find((part) => {
        const { min, max } = part.bounds()
        return min[1] <= y && y <= max[1]
      })
      expect((support?.area() ?? 0) / 0.1).toBeGreaterThan(24)
    }
  })
})

function widthAt(m: Manifold, y: number, s: Scope) {
  const strip = s.own(s.own(m.slice(0.5)).intersect([[[-500, y], [500, y], [500, y + 0.1], [-500, y + 0.1]]]))
  return strip.area() / 0.1
}

it("fills the same width behind the second line in preview and both files", () => {
  const p = plate({ text: "Chá\ne\nArte\n❤", font: "fredoka", size: 40, leading: 200, line1: 44, line2: 20, line3: 36, mount: "screws" })
  scoped((s) => {
    const shown = preview(wasm, p, BED).body!
    const files = (["3mf", "3mf-colors"] as const).map((format) => {
      const { file } = buildExport(wasm, p, BED, format)
      const { mesh } = readThreeMf(file.data).items[0]
      expect(isClosedManifold(mesh)).toBe(true)
      return mesh
    })
    for (const mesh of [shown, ...files]) {
      const m = s.own(rawManifold(wasm, mesh, "untrusted"))
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(2)
      expect(widthAt(m, 111.636, s)).toBeCloseTo(53.48, 1)
    }
  })
})

it("grows the support gradually as the top line becomes wider than the third", () => {
  scoped((s) => {
    const p = plate({ text: "Papai\ne\nMamãe\n❤", font: "lora", size: 60, line2: 20, line3: 35, mount: "screws" })
    for (const [line1, width] of [[46, 109.8], [47, 111.97]]) {
      const { body } = whole({ ...p, line1 }, s)
      expect(widthAt(body!, 125.786, s)).toBeCloseTo(width, 1)
    }
  })
})

it("keeps the margin across the gaps when the middle line is level with the screws", () => {
  scoped((s) => {
    for (const line1 of [99, 100]) {
      const p = plate({ text: "A\nA A A\nA", font: "atkinson", size: 40, line1, mount: "screws" })
      const { holes, outline } = drilled(p, s)
      const y = holes[0][1]
      const strip = s.own(outline.intersect([[[-500, y - 4.9], [500, y - 4.9], [500, y + 4.9], [-500, y + 4.9]]]))
      expect(strip.numContour()).toBe(1)
    }
  })
})

it("moves the screws only as much as the plate grows with its letters", () => {
  const share = (size: number) => {
    const p = plate({ text: "Café\nda Maria", font: "pacifico", size, mount: "screws" })
    const { screws, y0, y1 } = plateFrame(p, letterBox(p))
    expect(screws[0][1]).toBe(screws[1][1])
    return (screws[0][1] - y0) / (y1 - y0)
  }
  for (let size = 8; size <= 150; size++) expect(share(size)).toBeCloseTo(0.5, 6)
})

it("keeps the announced width when the margin is wider than the text", () => {
  scoped((s) => drilled(plate({ text: "j", font: "lora", size: 8, margin: 15, mount: "screws" }), s))
})

const loose = (p: Partial<Sign>) => sign({ shape: "letters", join: "loose", ...p })

it("judges loose pieces one by one on the bed, joined pairs included", () => {
  const p = loose({ text: "FELIZ\nANIVERSÁRIO", font: "fredoka", size: 120, depth: 25 })
  const bed = { bedWidth: 220, bedDepth: 220 }
  expect(layout(p, bed).overflows).toBe(true)
  expect(looseAdvice(wasm, p, bed).tooBig).toBeUndefined()
  // The joined I and V are the widest piece, about 133 mm.
  const { tooBig } = looseAdvice(wasm, p, { bedWidth: 130, bedDepth: 125 })
  expect(tooBig!.width).toBeGreaterThan(130)
  expect(tooBig!.max).toBeGreaterThan(110)
})

it("suggests a height at which every piece really fits, or none", () => {
  scoped((s) => {
    const cases = [
      loose({ text: "Marina", size: 120, thicken: 3 }),
      loose({ text: "Ana Lu", font: "pacifico", size: 150, thicken: 1 }),
      loose({ text: "WWW", font: "fredoka", size: 150, spacing: -20 }),
    ]
    for (const p of cases) {
      const { max } = looseAdvice(wasm, p, BED).tooBig!
      for (const piece of whole({ ...p, size: max! }, s).solid.decompose()) {
        const { min, max: top } = s.own(piece).boundingBox()
        const [w, h] = [top[0] - min[0], top[1] - min[1]]
        expect(Math.min(w, h)).toBeLessThanOrEqual(260)
        expect(Math.max(w, h)).toBeLessThanOrEqual(260)
      }
    }
    const wall = loose({ text: "M".repeat(40), font: "fredoka", thicken: 3, spacing: -20 })
    expect(looseAdvice(wasm, wall, BED).tooBig!.max).toBeUndefined()
  })
})

it("names touching letters and a spacing that really parts them", () => {
  scoped((s) => {
    const party = loose({ text: "ANIVERSÁRIO", font: "fredoka", size: 120 })
    expect(looseAdvice(wasm, party, BED).touching).toMatchObject({ a: "I", b: "V", count: 1 })
    const cases = [
      party,
      loose({ text: "AVATAR LTDA", font: "atkinson" }),
      loose({ text: "Lia Souza", font: "chewy", thicken: 2 }),
      loose({ text: "AV", font: "fredoka", size: 25, thicken: 3 }),
      loose({ text: "Te", font: "fredoka", size: 15, thicken: 3 }),
    ]
    for (const p of cases) {
      const { touching } = looseAdvice(wasm, p, BED)
      expect(!!touching).toBe(whole(p, s).fused)
      for (const quality of ["preview", "export"] as const)
        if (touching) expect(whole({ ...p, spacing: touching.spacing }, s, quality).fused).toBe(false)
    }
    expect(looseAdvice(wasm, loose({ text: "Lia", font: "lilita" }), BED)).toEqual({})
  })
})

it("names letters that touch only on a line smaller than the others", () => {
  scoped((s) => {
    // At the height of the first line, V and a stand apart.
    const p = loose({ text: "MM\nVa", font: "fredoka", size: 40, line2: 25, thicken: 0.5 })
    expect(looseAdvice(wasm, { ...p, line2: 100 }, BED)).toEqual({})
    const { touching } = looseAdvice(wasm, p, BED)
    expect(touching).toMatchObject({ a: "V", b: "a", count: 1 })
    expect(whole(p, s).fused).toBe(true)
    expect(whole({ ...p, spacing: touching!.spacing }, s).fused).toBe(false)
  })
})

it("points to the line spacing when only letters of two lines touch", () => {
  scoped((s) => {
    const p = loose({ text: "Jorge\nÁgata", font: "fredoka", leading: 110 })
    const { touching, leading } = looseAdvice(wasm, p, BED)
    expect(touching).toBeUndefined()
    expect(leading).toBeGreaterThan(110)
    expect(whole(p, s).fused).toBe(true)
    expect(whole({ ...p, leading: leading! }, s)).toMatchObject({ fused: false, pieces: 11 })
  })
})

it("searches whole steps from any typed fraction and always ends", () => {
  for (const from of [119.3, 120, 90.0000001, -3.7, 249.9])
    for (const least of [-10, 121, 135, 250, 251]) {
      const seen: number[] = []
      const found = smallest(from, 5, 250, (v) => {
        seen.push(v)
        if (seen.length > 40) throw new Error("no end")
        return v >= least
      })
      const first = (Math.floor(from / 5) + 1) * 5
      const expected = Math.max(first, Math.ceil(least / 5) * 5)
      expect(found).toBe(expected <= 250 ? expected : undefined)
    }
  const p = loose({ text: "Ana\nÁ", font: "fredoka", leading: 119.3 })
  const { leading } = looseAdvice(wasm, p, BED)
  expect(leading).toBeGreaterThan(119.3)
  scoped((s) => expect(whole({ ...p, leading: leading! }, s).fused).toBe(false))
})

it("finds a height for a script word that joins as it shrinks", () => {
  const p = loose({ text: "Alessandra", font: "pacifico", size: 150, thicken: 1 })
  expect(looseAdvice(wasm, p, BED).tooBig!.max).toBeGreaterThan(38)
})

it("names the tallest letters that fit the bed", () => {
  const p = plate({ text: "Maria Júlia", size: 40, mount: "screws" })
  const size = largestSize(p, BED)!
  expect(layout({ ...p, size }, BED).overflows).toBe(false)
  expect(layout({ ...p, size: size + 1 }, BED).overflows).toBe(true)
  const round = plate({ text: "Maria Júlia", plate: "rect", radius: 15 })
  expect(largestSize(round, { bedWidth: 100, bedDepth: 100 })).toBeUndefined()
  expect(largestSize({ ...p, text: "M".repeat(60) }, { bedWidth: 100, bedDepth: 100 })).toBeUndefined()
})

it.each([
  ["Base", sign({ text: "Gonçalves\nLia", size: 20, edge: "balloon" }), "mesa"],
  ["Base", sign({ text: "Jorge", size: 20, tails: "hide", edge: "chamfer" }), "mesa"],
  ["Placa", plate({ text: "Zoé", mount: "screws", edge: "balloon" }), "placa"],
] as const)("parts the colors of %s and letters without a gap or an overlap", (name, p, slug) => {
  // Narrow enough to turn the sign, both colors together.
  const bed = { bedWidth: dimensions(p).width - 1, bedDepth: 260 }
  expect(layout(p, bed).turned).toBe(true)
  const { file } = buildExport(wasm, p, bed, "3mf-colors")
  const base = file.filename.replace("-cores.3mf", "")
  expect(base).toMatch(new RegExp(`^letreiro-.*-${slug}-\\d+mm$`))
  const { items } = readThreeMf(file.data)
  expect(items.map((o) => [o.assembly, o.name])).toEqual([["Letreiro", name], ["Letreiro", "Letras"]])
  scoped((s) => {
    const [body, letters] = items.map(({ mesh }) => {
      expect(isClosedManifold(mesh)).toBe(true)
      const m = s.own(rawManifold(wasm, mesh, "untrusted"))
      expect(m.status()).toBe("NoError")
      return m
    })
    const solid = s.own(whole(p, s).solid.rotate([0, 0, 90]))
    expect(s.own(body.intersect(letters)).volume()).toBeLessThan(0.01)
    expect((body.volume() + letters.volume()) / solid.volume()).toBeCloseTo(1, 4)
    expect(s.own(solid.subtract(s.own(body.add(letters)))).volume()).toBeLessThan(0.05)
    // Apart by a hair, they would no longer be one solid.
    expect(bodies(s.own(body.add(letters)), s)).toBe(1)
  })
  expect(Object.keys(unzipSync(buildExport(wasm, p, bed, "stl-colors").file.data))).toEqual([`${base}-${name.toLowerCase()}.stl`, `${base}-letras.stl`])
})

it("keeps the strip behind the letters whole and in the color of the base", () => {
  scoped((s) => {
    const parts = buildParts(wasm, sign({ text: "Gonçalves", font: "anton" }), "export", true)
    const [letters, body] = [s.own(parts.letters), s.own(parts.body!)]
    expect(bodies(body, s)).toBe(1)
    // The strip takes the first 4.8 mm of the 12 mm letters, up to 1.6 mm above the line.
    const low = (z: number) => s.own(s.own(letters.slice(z)).intersect([[[-500, -0.5], [500, -0.5], [500, 1.5], [-500, 1.5]]])).area()
    expect(low(4.7)).toBeLessThan(0.01)
    expect(low(4.9)).toBeGreaterThan(50)
  })
})

it("leaves no sliver of a hidden tail in the color of the letters", () => {
  const p = sign({ text: "g", font: "anton", size: 20, tails: "hide" })
  scoped((s) => {
    const parts = buildParts(wasm, p, "export", true)
    s.own(parts.body!)
    expect(bodies(s.own(parts.letters), s)).toBe(1)
  })
})

it("builds lines of two sizes as one certified piece in every shape and finish", () => {
  const files = [
    plate({ text: "Quarto da\nHelena", line1: 50 }),
    plate({ text: "Dra. Conceição\nDentista", font: "atkinson", line2: 60, plate: "rect", mount: "screws", edge: "balloon" }),
    sign({ text: "Família\nSouza 2026", line2: 40, edge: "chamfer", size: 30 }),
    sign({ text: "Quarto da\nJorge", line1: 45, shape: "letters", edge: "balloon", size: 30 }),
  ]
  for (const p of files) {
    const { items } = readThreeMf(buildExport(wasm, p, { bedWidth: 400, bedDepth: 400 }, "3mf").file.data)
    expect(items).toHaveLength(1)
    const { min, max } = at(items[0])
    const size = dimensions(p)
    expect(max[0] - min[0]).toBeCloseTo(size.width, 1)
    expect(max[1] - min[1]).toBeCloseTo(size.height, 1)
    scoped((s) => expect(bodies(whole(p, s).solid, s)).toBe(1))
  }
  // The names in the issue: the smaller first line leaves the name at 40 mm and the sign on the bed.
  const door = plate({ text: "Quarto da\nHelena", font: "fredoka", size: 40 })
  expect(layout(door, BED).overflows).toBe(true)
  expect(layout({ ...door, line1: 50 }, BED).overflows).toBe(false)
  expect(issue({ ...door, line1: 10 }, "line1")).toBe("Use de 20 a 100% da altura das letras.")
  expect(validate({ ...door, text: "Helena", line1: 10 })).toEqual({})
})

it("stands a drawing beside a name like a letter, in one piece, and loose as a piece of its own", () => {
  scoped((s) => {
    for (const edge of ["straight", "balloon"] as const) {
      const { solid } = whole(sign({ text: "Helena ❤\uFE0F", edge, size: 25 }), s)
      expect(bodies(solid, s)).toBe(1)
      expect(bodies(whole(sign({ text: "Bento ♥★✨🌸🌙☁👑", shape: "letters", font: "fredoka", edge, size: 25 }), s).solid, s)).toBe(1)
    }
    const p = loose({ text: "Bento ♥", font: "fredoka", edge: "balloon", spacing: 20 })
    expect(whole(p, s)).toMatchObject({ fused: false, pieces: 6 })
    expect(readThreeMf(buildExport(wasm, p, { bedWidth: 400, bedDepth: 400 }, "3mf").file.data).items.map((o) => o.name)).toEqual(["1 B", "2 e", "3 n", "4 t", "5 o", "6 ♥"])
  })
})

it("sinks raised letters into the plate and stops them at its face", () => {
  scoped((s) => {
    const { solid, body, letters } = whole(plate({ text: "Bia", font: "lilita" }), s)
    expect(s.own(letters.intersect(body!)).volume() / s.own(letters.slice(5)).area()).toBeCloseTo(0.4, 2)
    expect(solid.boundingBox().max[2]).toBeCloseTo(6, 4)
    expect(s.own(solid.slice(4.01)).area()).toBeCloseTo(s.own(letters.slice(5)).area(), 1)
  })
})

it("recesses a 4 mm countersunk head at each end, clear of the letters", () => {
  for (const shape of ["rect", "contour"] as const)
    scoped((s) => {
      const { body, letters, solid } = whole(plate({ text: "Sala", font: "anton", plate: shape, mount: "screws" }), s)
      expect(body!.genus()).toBe(2)
      expect(bodies(solid, s)).toBe(1)
      const holes = (z: number) => {
        const slice = s.own(body!.slice(z))
        return slice.toPolygons().map((loop) => ({
          area: loop.reduce((a, [x, y], i) => a + (x * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * y) / 2, 0),
          x: loop.reduce((a, [x]) => a + x, 0) / loop.length,
          y: loop.reduce((a, [, y]) => a + y, 0) / loop.length,
        })).filter((l) => l.area < 0)
      }
      const diameters = (z: number) => holes(z).map((h) => 2 * Math.sqrt(-h.area / Math.PI))
      for (const d of diameters(0.5)) expect(d).toBeCloseTo(4.5, 1)
      for (const d of diameters(3.9)) expect(d).toBeCloseTo(8.4, 1)
      // A 90° cone: 1 mm below the rim, the recess is 2 mm narrower.
      for (const d of diameters(2.5)) expect(d).toBeCloseTo(6.4, 1)
      expect(diameters(0.5)).toHaveLength(2)
      for (const { x, y } of holes(3.9)) {
        const at = (dx: number, r: number) => {
          const head = s.own(s.own(wasm.Manifold.cylinder(6, r, r, 90)).translate([x + dx, y, 4]))
          return s.own(head.intersect(letters)).volume()
        }
        expect(at(0, 4.2 + 1.95)).toBe(0)
        expect(at(-Math.sign(x) * 14, 4.2)).toBeGreaterThan(1)
        // 2 mm of plate outside the head.
        const wall = s.own(s.own(wasm.Manifold.cylinder(1, 6.15, 6.15, 90)).translate([x, y, 0.3]))
        expect(s.own(wall.subtract(body!)).volume()).toBeCloseTo(Math.PI * 2.25 ** 2, 0)
      }
    })
})

it("rounds or squares the corners of a rectangular plate", () => {
  scoped((s) => {
    const area = (radius: number) => s.own(whole(plate({ plate: "rect", radius }), s).body!.slice(1)).area()
    const { width, height } = dimensions(plate({ plate: "rect" }))
    expect(area(0)).toBeCloseTo(width * height, 0)
    expect(area(0) - area(10)).toBeCloseTo((4 - Math.PI) * 100, 0)
  })
})

it("refuses corners so round that a letter would hang over the plate", () => {
  const p = plate({ text: "HAH", font: "anton", plate: "rect", margin: 3, thicken: 0.4 })
  const refusal = issue({ ...p, radius: 18 }, "radius")!
  expect(refusal).toMatch(/^Reduza o raio dos cantos para até/)
  const max = Number(refusal.match(/até ([\d,]+) mm/)![1].replace(",", "."))
  // The H's own corner is 3.4 mm from both edges: (r − 3.4)·√2 = r − 0.9 gives 9.4, shown in half millimetres.
  expect(max).toBe(9)
  scoped((s) => {
    const { body, letters } = whole({ ...p, radius: max }, s)
    expect(s.own(s.own(letters.slice(5)).subtract(s.own(body!.slice(1)))).area()).toBeLessThan(1e-6)
  })
})

it("thickens strokes on both sides and warns about thin ones", () => {
  scoped((s) => {
    const thin = sign({ text: "lua", font: "pacifico", size: 10, shape: "letters", depth: 3 })
    expect(whole(thin, s).thin).toBe(true)
    expect(whole({ ...thin, thicken: 0.5 }, s).thin).toBe(false)
    expect(whole({ ...thin, size: 60 }, s).thin).toBe(false)
    expect(dimensions({ ...thin, thicken: 0.5 }).width - dimensions(thin).width).toBeCloseTo(1, 6)
  })
})

it("explains every refusal instead of changing the value", () => {
  expect(issue(sign({ text: " \n " }), "text")).toBe("Digite pelo menos uma letra.")
  expect(issue(sign({ text: "Oi ♪" }), "text")).toBe("Tire ♪ do texto. A fonte Pacifico não tem esse caractere.")
  expect(issue(sign({ text: "Oi 🔥♥⚽♪" }), "text")).toBe("Tire 🔥 ⚽ do texto. Os desenhos disponíveis estão abaixo do texto.")
  // Another font has this one.
  expect(issue(sign({ text: "Play ▶", font: "fredoka" }), "text")).toBe("Tire ▶ do texto. A fonte Fredoka Bold não tem esse caractere.")
  expect(issue(sign({ text: "Play ▶", font: "bungee" }), "text")).toBeUndefined()
  // Emoji made of several characters, as the person sees them.
  for (const emoji of ["1\uFE0F\u20E3", "❤\uFE0F\u200D🔥", "🇧🇷", "👍🏽", "👩\u200D👧"])
    expect(issue(sign({ text: `Bia ${emoji}${emoji}` }), "text")).toBe(`Tire ${emoji} do texto. Os desenhos disponíveis estão abaixo do texto.`)
  expect(issue(sign({ text: "a".repeat(61) }), "text")).toBe("Use até 60 letras.")
  expect(issue(sign({ text: "a\nb\nc\nd\ne" }), "text")).toBe("Use até 4 linhas.")
  expect(issue(sign({ size: 200 }), "size")).toBe("Use de 8 a 150 mm.")
  expect(issue(sign({ spacing: -30 }), "spacing")).toBe("Use de -20 a 60% da altura das letras.")
  expect(issue(sign({ edge: "chamfer", depth: 2, chamfer: 2 }), "chamfer")).toBe("Reduza o chanfro para até 1,8 mm ou aumente a espessura das letras.")
  expect(issue(sign({ depth: 30 }), "baseDepth")).toBe("Aumente a profundidade da base para pelo menos 30 mm, a espessura das letras.")
  expect(issue(sign({ radius: 40 }), "radius")).toBe("Reduza o raio dos cantos para até 28 mm.")
  expect(issue(plate({ mount: "screws", plateDepth: 3 }), "plateDepth")).toBe("Aumente a espessura da placa para pelo menos 3,8 mm ou use um parafuso menor.")
  const low = plate({ text: "on", font: "atkinson", size: 8, margin: 1, plate: "rect", radius: 0, mount: "screws" })
  const need = issue(low, "margin")!
  expect(need).toMatch(/^Aumente a margem para pelo menos/)
  const min = Number(need.match(/menos ([\d,]+) mm/)![1].replace(",", "."))
  expect(validate({ ...low, margin: min })).toEqual({})
  expect(validate({ ...low, margin: min - 0.5 }).margin).toBeDefined()
  expect(() => buildParts(wasm, sign({ text: "" }), "export")).toThrow()
})

it("ignores the values of options that are not in use", () => {
  expect(validate(sign({ plateDepth: 99, chamfer: 99, leading: 999 }))).toEqual({})
  expect(validate(sign({ shape: "letters", baseHeight: 0, radius: 99, spacing: 99 }))).toEqual({})
})

it.each(["balloon", "chamfer", "straight"] as const)("exports one closed %s object on the bed", (edge) => {
  const p = plate({ text: "Zoé", font: "fredoka", edge, relief: 3 })
  const { file, triangles } = buildExport(wasm, p, BED, "3mf")
  expect(file.filename).toBe("letreiro-zoe-fredoka-placa-25mm.3mf")
  const objects = readThreeMf(file.data).items
  expect(objects.map((o) => o.name)).toEqual(["Letreiro"])
  expect(isClosedManifold(objects[0].mesh)).toBe(true)
  expect(at(objects[0]).min[2]).toBe(0)
  expect(objects[0].mesh.indices.length / 3).toBe(triangles)
  scoped((s) => {
    const volume = whole(p, s).solid.volume()
    expect(signedVolume(objects[0].mesh) / volume).toBeCloseTo(1, 4)
    // The preview is coarser, never a different shape.
    expect(whole(p, s, "preview").solid.volume() / volume).toBeCloseTo(1, 1)
  })
})

it("exports each loose letter as its own object, and one mesh in STL", () => {
  const p = sign({ text: "Lia", font: "lilita", shape: "letters", join: "loose" })
  const objects = readThreeMf(buildExport(wasm, p, BED, "3mf").file.data).items
  expect(objects.map((o) => o.name)).toEqual(["1 L", "2 i", "3 i", "4 a"])
  const script = buildExport(wasm, { ...p, text: "Ana Lu", font: "pacifico" }, BED, "3mf")
  expect(readThreeMf(script.file.data).items.map((o) => o.name)).toEqual(["1 Ana", "2 Lu"])
  const dotted = buildExport(wasm, { ...p, text: "F. ã", font: "fredoka", edge: "balloon" }, BED, "3mf")
  expect(readThreeMf(dotted.file.data).items.map((o) => o.name)).toEqual(["1 F", "2 .", "3 ã", "4 ã"])
  for (const o of objects) expect(at(o).min[2]).toBe(0)
  const stl = buildExport(wasm, p, BED, "stl")
  expect(stl.file.data.byteLength).toBe(84 + 50 * stl.triangles)
})

it("turns a long sign to fit a narrow bed and warns when it cannot", () => {
  const { width } = dimensions(defaults)
  const narrow = { bedWidth: 100, bedDepth: width + 1 }
  expect(layout(defaults, narrow)).toMatchObject({ turned: true, overflows: false })
  const [object] = readThreeMf(buildExport(wasm, defaults, narrow, "3mf").file.data).items
  const { min, max } = at(object)
  expect(max[1] - min[1]).toBeCloseTo(width, 1)
  expect(layout(defaults, { bedWidth: 100, bedDepth: 100 }).overflows).toBe(true)
})

it.for(LETTER_FONTS)("builds every shape and finish of %s as certified solids", { tags: ["deep"] }, (font) => {
  for (const shape of ["letters", "plate", "stand"] as const)
    for (const edge of ["straight", "chamfer", "balloon"] as const)
      for (const plate of shape === "plate" ? (["contour", "rect"] as const) : (["contour"] as const)) {
        const p = sign({ font, shape, edge, plate, text: "Ação & Lia\nJorge 8", mount: "screws", size: 25, depth: 6 })
        expect(validate(p)).toEqual({})
        expect(readThreeMf(buildExport(wasm, p, BED, "3mf").file.data).items, `${shape} ${edge} ${plate}`).toHaveLength(1)
      }
})
