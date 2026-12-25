import { strFromU8, unzipSync } from "fflate"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold, signedVolume, weld } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import type { Quality } from "@/shared/lettering/build"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { LETTER_FONTS, loadFont } from "@/shared/text/fonts"
import { buildExport } from "../worker/build"
import { buildParts } from "./build"
import { defaults, dimensions, frame, largestSize, layout, validate, type Field, type Keychain } from "./params"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await Promise.all(LETTER_FONTS.map(loadFont))
})

const BED = { bedWidth: 260, bedDepth: 260 }
const tag = (p: Partial<Keychain>): Keychain => ({ ...defaults, edge: "straight", ...p })

function whole(p: Keychain, s: Scope, quality: Quality = "export") {
  const parts = buildParts(wasm, p, quality)
  const letters = s.own(parts.letters)
  const plate = s.own(parts.plate)
  const solid = s.own(letters.add(plate))
  expect(solid.status()).toBe("NoError")
  return { ...parts, letters, plate, solid }
}
const bodies = (m: Manifold, s: Scope) => m.decompose().map((c) => s.own(c)).length
const issue = (p: Keychain, field: Field) => {
  const found = validate(p)[field]
  return found && messageText(found)
}
const cylinder = (p: Keychain, r: number, s: Scope) => {
  const [x, y] = frame(p).centre
  return s.own(s.own(wasm.Manifold.cylinder(20, r, r, 180)).translate([x, y, -5]))
}

it.each([
  { text: "Maria" },
  { text: "Ana Li", side: "top", position: 0 },
  { text: "Lua", font: "pacifico", side: "right", position: 100 },
  { text: "L i", font: "anton", side: "top", position: 45 },
  { text: "Dream\nBig", font: "chewy", position: 90 },
  { text: "T", font: "anton", position: 20 },
  { text: "Casa", plate: "rect", radius: 3, position: 100 },
  { text: "Zoé", plate: "rect", radius: 3, side: "top", position: 0 },
] as Partial<Keychain>[])("keeps %o in one piece with a free hole and a full wall around it", (o) => {
  const p = tag({ bevel: 0, ...o })
  expect(validate(p)).toEqual({})
  scoped((s) => {
    const { solid, plate, letters } = whole(p, s)
    expect(bodies(solid, s)).toBe(1)
    expect(plate.genus()).toBe(1)
    // The hole is open, and one a tenth wider is not.
    expect(s.own(cylinder(p, 2.49, s).intersect(solid)).volume()).toBeLessThan(1e-6)
    expect(s.own(cylinder(p, 2.55, s).intersect(solid)).volume()).toBeGreaterThan(0.5)
    // 2.5 mm of material all around: π·(5² − 2.5²)·3.
    const ring = s.own(cylinder(p, 5, s).subtract(cylinder(p, 2.5, s)))
    expect(s.own(ring.intersect(plate)).volume()).toBeCloseTo(Math.PI * 18.75 * 3, 0)
    // No letter comes closer to the hole than the plate's margin.
    expect(s.own(cylinder(p, 2.5 + 2.45, s).intersect(letters)).volume()).toBeLessThan(1e-6)
    const box = plate.boundingBox()
    const size = dimensions(p)
    expect(size.width).toBeCloseTo(box.max[0] - box.min[0], 1)
    expect(size.height).toBeCloseTo(box.max[1] - box.min[1], 1)
  })
})

it("rests the hole against the outline of the letters", () => {
  scoped((s) => {
    const p = tag({ text: "Maria", bevel: 0 })
    const { letters } = whole(p, s)
    // The nearest letter is exactly one margin away from the hole.
    expect(s.own(cylinder(p, 2.5 + 2.6, s).intersect(letters)).volume()).toBeGreaterThan(0)
  })
})

/** mm of material from the centre of the hole outwards, past the free bore. */
function outward(p: Keychain, plate: Manifold, s: Scope) {
  const [x, y] = frame(p).centre
  const w = 0.05
  const strip = p.side === "top" ? [[x - w, y], [x + w, y], [x + w, y + 500], [x - w, y + 500]] : p.side === "left" ? [[x - 500, y - w], [x, y - w], [x, y + w], [x - 500, y + w]] : [[x, y - w], [x + 500, y - w], [x + 500, y + w], [x, y + w]]
  return s.own(s.own(plate.slice(0.2)).intersect([strip as [number, number][]])).area() / (2 * w)
}

it("keeps the hole at the outside of the backing, one wall away from the open", () => {
  for (const o of [
    { text: "BIA LIA\nAMIGA", size: 36, leading: 200, side: "top" },
    { text: "BIA LIA\nAMIGA", size: 36, leading: 200, side: "left", position: 50 },
    { text: "Ana\nMaria Eduarda\nLu", side: "top", position: 40 },
    { text: "Ana\nMaria Eduarda\nLu", side: "right", position: 90 },
    { text: "O I\nI O", font: "anton", side: "top", leading: 250 },
    { text: "U", font: "righteous", size: 60, margin: 9.4, side: "top" },
    { text: "[ [\nMIA", font: "alfa-slab", size: 60, margin: 10, spacing: -1, side: "top" },
    { text: "C", font: "fredoka", size: 60, margin: 9, side: "right" },
    // The hole is much closer to one side of the notch than to the other.
    ...[42, 43, 58].map((position) => ({ text: "| |\nU", font: "alfa-slab", size: 59, spacing: 3, margin: 12, side: "top", position })),
    // A wide bar joins the two words.
    { text: "L u", font: "righteous", size: 60, margin: 12, side: "top" },
    { text: "L T", font: "righteous", size: 41, spacing: 57, margin: 11.6, side: "top", position: 33 },
    { text: "A A", font: "lilita", size: 50, spacing: 19, margin: 11.1, thicken: 1, side: "top", position: 48, hole: 3.6, wall: 2.5 },
  ] as Partial<Keychain>[]) {
    const p = tag({ bevel: 0, ...o })
    for (const quality of ["preview", "export"] as const)
      scoped((s) => {
        const { plate } = whole(p, s, quality)
        const wall = outward(p, plate, s)
        expect(wall, JSON.stringify(o)).toBeGreaterThan(2.4)
        expect(wall, JSON.stringify(o)).toBeLessThan(3.5)
      })
  }
})

it("rests the hole on a wide bar without weakening it", () => {
  for (const o of [
    { text: "L T", font: "righteous", spacing: 6, margin: 11, position: 47, hole: 2.5, wall: 1.6 },
    { text: "L T", font: "righteous", spacing: 9, margin: 12, position: 48 },
    { text: "A H", font: "lilita", spacing: 12, margin: 12, position: 54, hole: 2.5, wall: 1.6 },
    { text: "A H", font: "lilita", spacing: 12, margin: 12, position: 55 },
    // The backing falls away right beside the tail of the L.
    { text: "J L", font: "pacifico", size: 46.5, spacing: 44, margin: 1, side: "right", position: 31, hole: 4.8, wall: 5 },
    // Gaps at the limit of what the backing closes over.
    { text: "I I", font: "alfa-slab", spacing: 7.49, margin: 11.65, position: 49.77, hole: 2.5, wall: 1.6 },
    { text: "H H\nHHH", font: "bungee", spacing: 3.5, margin: 11.54, position: 49.62, hole: 2.5, wall: 1.6 },
    { text: "L u", font: "lilita", spacing: -20, margin: 1, position: 35, hole: 6.3, wall: 1.7 },
  ] as Partial<Keychain>[]) {
    const p = tag({ bevel: 0, size: 60, side: "top", ...o })
    for (const quality of ["preview", "export"] as const)
      scoped((s) => {
        const { plate } = whole(p, s, quality)
        const wall = outward(p, plate, s)
        expect(wall, JSON.stringify(o)).toBeGreaterThan(p.wall - 0.1)
        expect(wall, JSON.stringify(o)).toBeLessThan(p.wall + 0.6)
        // Every neck is wider than 1.8 mm, or 3.6 mm where the margin allows it: thinner ones would part here.
        const [x, y] = frame(p).centre
        const bore = s.own(s.own(wasm.CrossSection.circle(p.hole / 2 + 0.05, 90)).translate([x, y]))
        const inset = s.own(s.own(s.own(plate.slice(0.2)).add(bore)).offset(p.margin < 2 ? -0.9 : -1.8, "Round", 2, 90))
        expect(inset.decompose().map((c) => s.own(c)).filter((c) => c.area() > 1), JSON.stringify(o)).toHaveLength(1)
      })
  }
})

it("ends the ring's seat at the plate, with no loose corner or tip", () => {
  for (const o of [{ text: "Lia", size: 22, position: 40 }, { text: "L T", position: 60 }] as Partial<Keychain>[])
    expect(frame(tag({ side: "top", ...o })).seat, o.text).toEqual([])
  scoped((s) => {
    const p = tag({ text: "Lu", font: "righteous", size: 26, side: "top", position: 47, bevel: 0 })
    const outline = s.own(whole(p, s).plate.slice(0.2))
    const blunt = s.own(s.own(outline.offset(-0.6, "Round", 2, 90)).offset(0.6, "Round", 2, 90))
    const tips = s.own(outline.subtract(blunt)).decompose().map((c) => s.own(c).area())
    expect(Math.max(0, ...tips)).toBeLessThan(0.12)
  })
})

it("counts only the bars that bridge an open gap", () => {
  scoped((s) => {
    expect(whole(tag({ text: "S S", font: "lilita", size: 40, margin: 7.4 }), s).links).toBe(0)
    expect(whole(tag({ text: "S S", font: "lilita", size: 40, margin: 2.5 }), s).links).toBe(1)
  })
})

it("moves the hole along a short rectangle, whatever its size", () => {
  const p = tag({ text: "Maria", plate: "rect", radius: 3, hole: 10, wall: 5, bevel: 0 })
  const at = (position: number) => frame({ ...p, position }).centre[1]
  expect(at(100) - at(0)).toBeGreaterThan(8)
  scoped((s) => {
    for (const position of [0, 100]) {
      const q = { ...p, position }
      const { plate, solid } = whole(q, s)
      expect(bodies(solid, s)).toBe(1)
      expect(plate.genus()).toBe(1)
      expect(s.own(cylinder(q, 4.96, s).intersect(plate)).volume()).toBeLessThan(1e-6)
      // The neck, just inside the plate's edge.
      const x = frame(q).centre[0] + 5
      expect(s.own(s.own(plate.slice(1)).intersect([[[x, -99], [x + 0.1, -99], [x + 0.1, 99], [x, 99]]])).area() / 0.1).toBeGreaterThan(8)
    }
  })
  expect(frame(tag({ text: "Maria", plate: "rect", radius: 9.9 })).travel).toBeLessThan(1)
})

it("keeps bars at 4 mm with a slim margin", () => {
  scoped((s) => {
    const { plate } = whole(tag({ text: "V V", font: "righteous", margin: 1, bevel: 0, side: "right" }), s)
    const { min, max } = plate.boundingBox()
    // Between the two letters only the bar crosses.
    const cuts = Array.from({ length: 60 }, (_, i) => min[0] + ((max[0] - min[0]) * (i + 0.5)) / 60).map((x) => s.own(s.own(plate.slice(1)).intersect([[[x, -99], [x + 0.02, -99], [x + 0.02, 99], [x, 99]]])).area() / 0.02)
    expect(Math.min(...cuts.slice(8, 44))).toBeGreaterThan(3.9)
  })
})

it("keeps the margin between the hole and large round letters", () => {
  scoped((s) => {
    for (const o of [{ text: "João", font: "pacifico", size: 60, margin: 1, wall: 6 }, { text: "T\nT", font: "fredoka", size: 40, side: "top", position: 33 }, { text: "O", size: 60, side: "right" }] as Partial<Keychain>[]) {
      const p = tag({ bevel: 0, ...o })
      const { letters } = whole(p, s)
      expect(s.own(cylinder(p, 2.5 + p.margin - 0.05, s).intersect(letters)).volume(), o.text).toBeLessThan(1e-6)
    }
  })
})

it("stays inside the announced size when the ring sits between two words", () => {
  const p = tag({ text: "I  I", size: 9, spacing: 60, margin: 1, side: "top", hole: 12, wall: 6, bevel: 0 })
  for (const quality of ["preview", "export"] as const)
    scoped((s) => {
      const { plate, solid } = whole(p, s, quality)
      const { min, max } = plate.boundingBox()
      const size = dimensions(p)
      expect(max[0] - min[0]).toBeLessThan(size.width + 0.05)
      expect(max[1] - min[1]).toBeLessThan(size.height + 0.05)
      expect(bodies(solid, s)).toBe(1)
      expect(plate.genus()).toBe(1)
    })
})

it("reads invisible characters and odd blanks as nothing or a space", () => {
  scoped((s) => {
    const plain = whole(tag({ text: "Ana", font: "anton" }), s)
    const pasted = whole(tag({ text: "\u200B\nAna\u200B\uFEFF", font: "anton" }), s)
    expect(pasted.solid.volume()).toBeCloseTo(plain.solid.volume(), 6)
    expect(issue(tag({ text: "\u200B\n\u00A0" }), "text")).toBe("Digite pelo menos uma letra.")
    // Bungee maps this private character to an empty glyph.
    expect(issue(tag({ text: "\uE189\nAna", font: "bungee" }), "text")).toMatch(/^Tire /)
    expect(dimensions(tag({ text: "Ana\u00A0Lia" }))).toEqual(dimensions(tag({ text: "Ana Lia" })))
  })
})

it("joins the ring to the plate with a neck wider than the hole", () => {
  scoped((s) => {
    for (const text of ["Maria", "Vivi", "João"]) {
      const p = tag({ text, bevel: 0 })
      const { plate } = whole(p, s)
      const [x] = frame(p).centre
      const edge = x + 2.5
      const cut = s.own(s.own(plate.slice(1)).intersect([[[edge, -100], [edge + 0.1, -100], [edge + 0.1, 100], [edge, 100]]]))
      expect(cut.area() / 0.1).toBeGreaterThan(8)
    }
  })
})

it("blends the ring into the backing with a 1.5 mm radius", () => {
  scoped((s) => {
    const { plate } = whole(tag({ text: "Casa", plate: "rect", radius: 3, bevel: 0 }), s)
    const outline = s.own(plate.slice(1))
    const loops = outline.toPolygons().sort((a, b) => b.length - a.length)
    const solid = s.own(new wasm.CrossSection([loops.find((l) => l.some(([x]) => x > 0))!]))
    // Only corners tighter than the radius fill up when the outline grows and shrinks back.
    const gain = (r: number) => s.own(s.own(solid.offset(r, "Round", 2, 180)).offset(-r, "Round", 2, 180)).area() - solid.area()
    expect(gain(1.4)).toBeLessThan(0.02)
    expect(gain(3)).toBeGreaterThan(0.5)
  })
})

it("fills the space between two lines", () => {
  scoped((s) => {
    const { plate } = whole(tag({ text: "HHHH\nHHHH", font: "anton", leading: 200, bevel: 0, side: "top" }), s)
    // 28 mm between baselines, 14 mm capitals: y = 21 is mid-gap.
    const gap = s.own(s.own(plate.slice(1)).intersect([[[-500, 20.9], [500, 20.9], [500, 21], [-500, 21]]]))
    expect(gap.numContour()).toBe(1)
    expect(gap.area() / 0.1).toBeGreaterThan(20)
  })
})

it("names the tallest letters that fit the bed", () => {
  const p = tag({ text: "Maria Eduarda", size: 40 })
  const bed = { bedWidth: 120, bedDepth: 120 }
  const size = largestSize(p, bed)!
  expect(layout({ ...p, size }, bed).overflows).toBe(false)
  expect(layout({ ...p, size: size + 0.5 }, bed).overflows).toBe(true)
})

it("sinks the letters 0.4 mm into the plate", () => {
  scoped((s) => {
    const { letters, plate } = whole(tag({ text: "Bia" }), s)
    expect(s.own(letters.intersect(plate)).volume() / s.own(letters.slice(4)).area()).toBeCloseTo(0.4, 2)
  })
})

it("keeps half of the ring's wall flat on top", () => {
  scoped((s) => {
    const p = tag({ text: "M", wall: 2, bevel: 0.5 })
    expect(validate(p)).toEqual({})
    const { plate } = whole(p, s)
    const top = s.own(plate.slice(2.99))
    const [x, y] = frame(p).centre
    const strip = s.own(top.intersect([[[x - 50, y - 0.05], [x, y - 0.05], [x, y + 0.05], [x - 50, y + 0.05]]]))
    expect(strip.area() / 0.1).toBeCloseTo(1, 1)
  })
})

it("bevels the plate and the hole without reaching the letters", () => {
  scoped((s) => {
    const { plate, solid } = whole(tag({ bevel: 0.6 }), s)
    expect(plate.boundingBox().max[2]).toBeCloseTo(3, 5)
    const side = s.own(plate.slice(2.3))
    const top = s.own(plate.slice(2.999))
    expect(s.own(s.own(side.offset(-0.61, "Round", 2, 90)).subtract(top)).area()).toBeLessThan(0.05)
    expect(s.own(top.subtract(s.own(side.offset(-0.57, "Round", 2, 90)))).area()).toBeLessThan(0.05)
    expect(solid.boundingBox().max[2]).toBeCloseTo(5, 5)
  })
})

it("keeps the full relief when strokes are too narrow for the chamfer, and says which one it used", () => {
  scoped((s) => {
    const p = tag({ text: "Lia", font: "pacifico", edge: "chamfer", relief: 3, chamfer: 2 })
    const { solid, chamfer } = whole(p, s)
    expect(solid.boundingBox().max[2]).toBeCloseTo(6, 5)
    expect(chamfer).toBeLessThan(1)
    expect(whole({ ...p, font: "fredoka", chamfer: 0.4 }, s).chamfer).toBeUndefined()
    for (const [o, used] of [[{ text: "I", chamfer: 1.5 }, 1.472], [{ text: "A", font: "chewy", chamfer: 1.4 }, 1.378]] as const)
      for (const quality of ["preview", "export"] as const)
        expect(whole(tag({ ...o, edge: "chamfer" }), s, quality).chamfer).toBeCloseTo(used, 2)
    // A small cut is still a cut.
    expect(whole(tag({ text: "I", edge: "chamfer", chamfer: 1.5 }), s).chamfer).toBeCloseTo(1.47, 1)
  })
})

it("explains every refusal instead of changing the value", () => {
  expect(issue(tag({ text: "" }), "text")).toBe("Digite pelo menos uma letra.")
  expect(issue(tag({ text: "Oi ♫♪" }), "text")).toBe("Tire ♫ ♪ do texto. A fonte Fredoka Bold não tem esses caracteres.")
  expect(issue(tag({ text: "bia ✨" }), "text")).toBeUndefined()
  expect(issue(tag({ text: "a".repeat(41) }), "text")).toBe("Use até 40 letras.")
  expect(issue(tag({ hole: 2 }), "hole")).toBe("Use de 2,5 a 12 mm.")
  expect(issue(tag({ position: 101 }), "position")).toBe("Use de 0 a 100%.")
  expect(issue(tag({ edge: "chamfer", relief: 1, chamfer: 1 }), "chamfer")).toBe("Reduza o chanfro das letras para até 0,8 mm ou aumente o relevo.")
  const bevel = (o: Partial<Keychain>) => issue(tag({ bevel: 2, ...o }), "bevel")
  expect(bevel({ margin: 1.5, wall: 6 })).toMatch(/até 1,5 mm\./)
  expect(bevel({ margin: 6, wall: 2 })).toMatch(/até 0,5 mm\./)
  expect(bevel({ margin: 6, wall: 6, plateDepth: 1.2 })).toMatch(/até 0,6 mm\./)
  expect(issue(tag({ text: "HAH", font: "anton", plate: "rect", radius: 10 }), "radius")).toMatch(/^Reduza o raio dos cantos para até/)
  expect(() => buildParts(wasm, tag({ text: "" }), "export")).toThrow()
})

it.each(["straight", "balloon"] as const)("exports one closed %s object, turned to fit the bed", (edge) => {
  const p = tag({ text: "Íris", edge })
  const { width } = dimensions(p)
  const bed = { bedWidth: 30, bedDepth: width + 1 }
  expect(layout(p, bed)).toMatchObject({ turned: true, overflows: false })
  const { file } = buildExport(wasm, p, bed, "3mf")
  expect(file.filename).toBe("chaveiro-iris-fredoka-14mm.3mf")
  const { items } = readThreeMf(file.data)
  expect(items.map((o) => o.name)).toEqual(["Chaveiro"])
  expect(isClosedManifold(items[0].mesh)).toBe(true)
  const { min, max } = placedBounds(items[0].mesh, items[0].transform)
  expect(min[2]).toBe(0)
  expect(max[1] - min[1]).toBeCloseTo(width, 1)
  scoped((s) => {
    const volume = whole(p, s).solid.volume()
    expect(signedVolume(items[0].mesh) / volume).toBeCloseTo(1, 4)
    expect(whole(p, s, "preview").solid.volume() / volume).toBeCloseTo(1, 1)
  })
})

it("splits the colors at the face of the plate", () => {
  const { file } = buildExport(wasm, tag({ text: "Bia" }), BED, "stl-colors")
  expect(file.filename).toBe("chaveiro-bia-fredoka-14mm-cores.zip")
  const files = unzipSync(file.data)
  expect(Object.keys(files)).toEqual(["chaveiro-bia-fredoka-14mm-fundo.stl", "chaveiro-bia-fredoka-14mm-letras.stl"])
  const heights = Object.values(files).map((data) => {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const count = view.getUint32(80, true)
    expect(data.byteLength).toBe(84 + 50 * count)
    expect(strFromU8(data.slice(0, 5))).not.toBe("solid")
    const z = Array.from({ length: 3 * count }, (_, i) => view.getFloat32(84 + 50 * Math.floor(i / 3) + 12 + 12 * (i % 3) + 8, true))
    return [Math.min(...z) + 0, Math.max(...z)]
  })
  expect(heights).toEqual([[0, 3], [3, 5]])
  // Closed, and in the same place as the single solid.
  const volumes = Object.values(files).map((data) => {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const count = view.getUint32(80, true)
    const positions = Float32Array.from({ length: 9 * count }, (_, i) => view.getFloat32(84 + 50 * Math.floor(i / 9) + 12 + 4 * (i % 9), true))
    const mesh = weld({ positions, indices: Uint32Array.from({ length: 3 * count }, (_, i) => i) })
    expect(isClosedManifold(mesh)).toBe(true)
    return { volume: signedVolume(mesh), x: Math.min(...positions.filter((_, i) => i % 3 === 0)) }
  })
  scoped((s) => {
    const { solid, letters } = whole(tag({ text: "Bia" }), s)
    expect((volumes[0].volume + volumes[1].volume) / solid.volume()).toBeCloseTo(1, 4)
    expect(volumes[0].x).toBeCloseTo(solid.boundingBox().min[0], 3)
    expect(volumes[1].x).toBeCloseTo(letters.boundingBox().min[0], 3)
  })
})

it("puts both colors in one object of a 3MF", () => {
  const { file } = buildExport(wasm, tag({ text: "Bia" }), BED, "3mf-colors")
  expect(file.filename).toBe("chaveiro-bia-fredoka-14mm-cores.3mf")
  const { items } = readThreeMf(file.data)
  expect(items.map((o) => [o.assembly, o.name])).toEqual([["Chaveiro", "Fundo"], ["Chaveiro", "Letras"]])
  const heights = items.map(({ mesh, transform }) => placedBounds(mesh, transform)).map(({ min, max }) => [min[2], max[2]])
  expect(heights).toEqual([[0, 3], [3, 5]])
  for (const { mesh } of items) expect(isClosedManifold(mesh)).toBe(true)
})

it.for(LETTER_FONTS)("builds every side and finish of %s as one certified solid", { tags: ["deep"] }, (font) => {
  for (const side of ["left", "top", "right"] as const)
    for (const position of [0, 35, 100])
      for (const plate of ["contour", "rect"] as const) {
        const edge = position === 0 ? "straight" : position === 35 ? "chamfer" : "balloon"
        const p = tag({ font, side, position, plate, edge, radius: 2, text: "Ana & Lí\nJoça 7" })
        expect(validate(p)).toEqual({})
        expect(readThreeMf(buildExport(wasm, p, BED, "3mf").file.data).items).toHaveLength(1)
        scoped((s) => {
          const { solid } = whole({ ...p, bevel: 0 }, s, "preview")
          expect(bodies(solid, s), `${side} ${position} ${plate}`).toBe(1)
          expect(s.own(cylinder(p, 2.45, s).intersect(solid)).volume()).toBeLessThan(1e-6)
        })
      }
})
