import { unzipSync } from "fflate"
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import type { ExportProgress } from "@/shared/export"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold } from "@/shared/geometry/mesh"
import { message } from "@/shared/message"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { LETTER_FONTS, loadFont } from "@/shared/text/fonts"
import { buildExport } from "../worker/build"
import { arrange, check, items, keychains, largestForAll, nameOf, repeats, splitOf, withoutRepeats } from "./list"
import { defaults, dimensions, layout, type Keychain } from "./params"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await Promise.all(LETTER_FONTS.map(loadFont))
})

const list = (text: string, p: Partial<Keychain> = {}): Keychain => ({ ...defaults, edge: "straight", bevel: 0, batch: "each", text, ...p })
const CLASS =
  "Miguel\nHelena\nJoão Pedro\nMaria Clara\nZoé\nEnzo Gabriel\nArthur\nAlice\nTheo\nLaura\nDavi\nManuela\nGael\nSophia\nBernardo\nIsabella\nHeitor\nLuísa\nSamuel\nCecília\nLorenzo\nEloá\nNoah\nPedro Henrique"
const issue = (p: Keychain, field: "text" | "radius") => {
  const found = check(p)[field]
  return found && messageText(found)
}

type Rect = { x0: number; y0: number; x1: number; y1: number }
const gap = (a: Rect, b: Rect) => Math.max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1)
const rects = (data: Uint8Array) =>
  readThreeMf(data).items.map(({ name, assembly, mesh, transform }) => {
    const { min, max } = placedBounds(mesh, transform)
    expect(isClosedManifold(mesh)).toBe(true)
    return { name: assembly ?? name, part: name, z: [min[2], max[2]], x0: min[0], y0: min[1], x1: max[0], y1: max[1] }
  })

it("reads a keychain from each line, and breaks a name only at a slash between spaces", () => {
  const p = list("Ana\r\n\n  João / Pedro \nAPTO 1/2\n   \n♥")
  expect(items(p).map(({ line, part }) => [line, part.text.trim()])).toEqual([
    [1, "Ana"],
    [3, "João\nPedro"],
    [4, "APTO 1/2"],
    [6, "♥"],
  ])
  expect(keychains(p).map(nameOf)).toEqual(["Ana", "João Pedro", "APTO 1/2", "♥"])
  const one = { ...p, batch: "one" as const }
  expect(keychains(one)).toEqual([one])
})

it("reads a quantity only before a name", () => {
  const read = (text: string) => items(list(text)).map(({ line, part, copies }) => [line, copies, nameOf(part)])
  expect(read("3x Miguel\n\n 2 X João / Pedro\n12× 101\n03x Ana\n\u20601x Bia\n3xMiguel\n2XÁgata")).toEqual([
    [1, 3, "Miguel"],
    [3, 2, "João Pedro"],
    [4, 12, "101"],
    [5, 3, "Ana"],
    [6, 1, "Bia"],
    [7, 3, "Miguel"],
    [8, 2, "Ágata"],
  ])
  const plain = ["BMW x3", "Bia (2)", "4x4", "2xl", "2XL", "2xGG", "3xmiguel", "0x Ana", "3x", "x3 Ana"]
  expect(read(plain.join("\n"))).toEqual(plain.map((name, i) => [i + 1, 1, name]))
  // How to write a quantity as text.
  expect(read("1x 2x Campeão")).toEqual([[1, 1, "2x Campeão"]])
  expect(items({ ...list("3x Miguel"), batch: "one" }).map(({ part, copies }) => [copies, nameOf(part)])).toEqual([[1, "3x Miguel"]])

  const p = list("3x Miguel\nAna\n2x Bia")
  expect(keychains(p).map(nameOf)).toEqual(["Miguel", "Miguel", "Miguel", "Ana", "Bia", "Bia"])
  expect(repeats(items(p))).toEqual([])
  expect(check(list("30x Ana\n30x Bia"))).toEqual({})
  expect(issue(list("30x Ana\n31x Bia"), "text")).toBe("A lista tem 61 chaveiros. Use até 60 por vez.")
  expect(issue(list(`${"9".repeat(12)}x Ana`), "text")).toBe("A lista tem 999.999.999.999 chaveiros. Use até 60 por vez.")
  expect(issue(list("2x Ana\n3x Bia ♪"), "text")).toBe("Linha 2 (Bia ♪): tire ♪. A fonte Fredoka Bold não tem esse caractere.")
})

it("finds repeated names with their lines and removes the extra ones", () => {
  const text = "APTO\t101\n\n★ PORTARIA\nJosé\r\nApto  101 \n3x Miguel\n★ Portaria\nJOSÉ\nMiguel\naptO 101\nJose"
  const found = repeats(items(list(text)))
  expect(found.map(({ name, lines, extra }) => [name, lines, extra])).toEqual([
    ["APTO 101", [1, 5, 10], [5, 10]],
    ["★ PORTARIA", [3, 7], [7]],
    ["José", [4, 8], [8]],
    ["Miguel", [6, 9], [9]],
  ])
  const clean = (line: number) => withoutRepeats(text, found, line)
  expect(clean(1).text).toBe("APTO\t101\n\n★ PORTARIA\nJosé\n3x Miguel\nJose")
  expect(repeats(items(list(clean(1).text)))).toEqual([])
  // From each line, the same name in the shorter text: APTO, a blank, PORTARIA, José, APTO, Miguel, PORTARIA, José, Miguel, APTO, Jose.
  expect(Array.from({ length: 11 }, (_, i) => clean(i + 1).line)).toEqual([1, 2, 3, 4, 1, 5, 3, 4, 5, 1, 6])
})

it("never removes a repeated name with a quantity", () => {
  const clean = (text: string, line = 1) => withoutRepeats(text, repeats(items(list(text))), line)
  expect(clean("Ana\n5x Ana\nBia\nana", 4)).toEqual({ text: "5x Ana\nBia", line: 1 })
  expect(clean("3x Ana\n5x Ana", 2)).toEqual({ text: "3x Ana\n5x Ana", line: 2 })
  expect(clean("1x Ana\n5x Ana").text).toBe("1x Ana\n5x Ana")
  expect(clean("Ana\n1× Ana").text).toBe("1× Ana")
  expect(clean("1x Ana\nAna\n1× Ana").text).toBe("1x Ana\n1× Ana")
  expect(repeats(items(list("3x Ana\n5x Ana")))).toHaveLength(1)
})

it("keeps line breaks in each design, even when another design has too many lines", () => {
  const text = "João Pedro\nJoão / Pedro\nA / B / C / D\nA B C D\nJOÃO / PEDRO"
  const found = repeats(items(list(text)))
  expect(found.map(({ name, lines }) => [name, lines])).toEqual([["João / Pedro", [2, 5]]])
  expect(withoutRepeats(text, found, 5)).toEqual({ text: "João Pedro\nJoão / Pedro\nA / B / C / D\nA B C D", line: 2 })
})

it("puts every copy in the files", () => {
  const p = list("3x Miguel\nAna")
  const bed = { bedWidth: 260, bedDepth: 260 }
  const { file } = buildExport(wasm, p, bed, "3mf")
  expect(file.filename).toBe("chaveiros-4-fredoka-14mm.3mf")
  const parts = rects(file.data)
  expect(parts.map((r) => r.name)).toEqual(["Miguel", "Miguel (2)", "Miguel (3)", "Ana"])
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => expect(gap(a, b)).toBeGreaterThan(2.9)))
  expect(Object.keys(unzipSync(buildExport(wasm, p, bed, "stl").file.data))).toEqual(["miguel", "miguel", "miguel", "ana"].map((n, i) => `chaveiro-${n}-fredoka-14mm${["", "-2", "-3", ""][i]}.stl`))
})

it("says which line of the list is wrong", () => {
  expect(check(list(CLASS))).toEqual({})
  expect(issue(list(" \n\n"), "text")).toBe("Digite pelo menos uma letra.")
  expect(issue(list("Ana\n\nBia ♪"), "text")).toBe("Linha 3 (Bia ♪): tire ♪. A fonte Fredoka Bold não tem esse caractere.")
  expect(issue(list("Ana\nBia 🔥"), "text")).toBe("Linha 2 (Bia 🔥): tire 🔥. Os desenhos disponíveis estão abaixo do texto.")
  expect(issue(list(`Ana\n${"a".repeat(41)}`), "text")).toBe("Linha 2: use até 40 letras.")
  expect(issue(list("Ana\na / b / c / d"), "text")).toBe("Linha 2 (a b c d): use no máximo 3 linhas por chaveiro.")
  expect(issue(list("Ana\n".repeat(61)), "text")).toBe("A lista tem 61 chaveiros. Use até 60 por vez.")
  expect(check(list("Ana\n".repeat(60)))).toEqual({})
  // A list pasted before the choice.
  expect(issue(list(CLASS, { batch: "one" }), "text")).toBe("Um chaveiro tem até 3 linhas. Para fazer um chaveiro por linha, mude “Linhas do texto”.")
  expect(issue(list("a".repeat(41), { batch: "one" }), "text")).toBe("Use até 40 letras.")
  // The setting is wrong for the last name only.
  expect(check(list("Ana / Bia\nBia", { leading: 10 }))).toHaveProperty("leading")
  expect(check(list("Ana\nBia", { leading: 10 }))).toEqual({})
})

it("shrinks the second line of a name without touching names of one line", () => {
  const both = (p: Partial<Keychain>) => keychains(list("O'BRIEN / +44 20 7946\nAna", { plate: "rect", ...p })).map((k) => dimensions(k))
  const [[tag, ana], [small, same]] = [both({}), both({ line2: 55 })]
  expect(small.width).toBeLessThan(tag.width - 15)
  expect(same).toEqual(ana)
  expect(check(list("Ana", { line1: 5 }))).toEqual({})
  expect(check(list("Ana / Bia", { line1: 5 }))).toHaveProperty("line1")
})

it("limits the corners by the keychain that allows the least", () => {
  const p = list("OO\nHAH", { font: "anton", plate: "rect", radius: 14 })
  const max = Number(issue(p, "radius")!.match(/até ([\d,]+) mm/)![1].replace(",", "."))
  expect(check({ ...p, radius: max })).toEqual({})
  expect(check({ ...p, radius: max + 0.5 })).toHaveProperty("radius")
  expect(issue({ ...p, radius: -1 }, "radius")).toBe("Use de 0 a 40 mm.")
  expect(issue({ ...p, text: "♪\n♪", radius: -1 }, "radius")).toBe("Use de 0 a 40 mm.")
})

it("packs a class on two beds, in the file as announced", () => {
  const p = list(CLASS)
  const bed = { bedWidth: 220, bedDepth: 220 }
  const { beds } = arrange(keychains(p), bed)
  expect(beds).toHaveLength(2)
  const seen: ExportProgress[] = []
  const { file } = buildExport(wasm, p, bed, "3mf", (e) => seen.push(e))
  expect(file.filename).toBe("chaveiros-24-fredoka-14mm-2-mesas.zip")
  expect(seen.at(-2)).toEqual({ phase: "build", done: 23, total: 24 })
  const files = unzipSync(file.data)
  expect(Object.keys(files)).toEqual(["chaveiros-24-fredoka-14mm-mesa-1-de-2.3mf", "chaveiros-24-fredoka-14mm-mesa-2-de-2.3mf"])
  const sheets = Object.values(files).map(rects)
  for (const sheet of sheets)
    sheet.forEach((a, i) => {
      expect(a.z).toEqual([0, 5])
      // Room for a brim.
      expect(Math.min(a.x0, a.y0)).toBeGreaterThan(4.99)
      expect(Math.max(a.x1, a.y1)).toBeLessThan(215.01)
      for (const b of sheet.slice(i + 1)) expect(gap(a, b), `${a.name} ${b.name}`).toBeGreaterThan(2.9)
    })
  expect(sheets.map((sheet) => sheet.length)).toEqual(beds.map((b) => b.count))
  for (const sheet of sheets) {
    expect(Math.min(...sheet.map((r) => r.x0)) + Math.max(...sheet.map((r) => r.x1))).toBeCloseTo(220, 1)
    expect(Math.min(...sheet.map((r) => r.y0)) + Math.max(...sheet.map((r) => r.y1))).toBeCloseTo(220, 1)
  }
  expect(sheets.flat().map((r) => r.name).sort()).toEqual(CLASS.split("\n").sort())
})

it("keeps both colors of each keychain together, turned or not", () => {
  // The second bed side makes the long name lie across.
  const p = list("Ana\nMaria Clara\nAna")
  const bed = { bedWidth: 60, bedDepth: 260 }
  expect(layout(keychains(p)[1], bed).turned).toBe(true)
  const { file } = buildExport(wasm, p, bed, "3mf-colors")
  expect(file.filename).toBe("chaveiros-3-fredoka-14mm-cores.3mf")
  const parts = rects(file.data)
  expect(parts.map((r) => [r.name, r.part, ...r.z])).toEqual(
    ["Ana", "Maria Clara", "Ana (2)"].flatMap((name) => [
      [name, "Fundo", 0, 3],
      [name, "Letras", 3, 5],
    ])
  )
  for (let i = 0; i < parts.length; i += 2) {
    const [body, letters] = [parts[i], parts[i + 1]]
    expect(body.x0 > -0.01 && body.x1 < 60.01).toBe(true)
    expect(letters.x0 > body.x0 && letters.x1 < body.x1 && letters.y0 > body.y0 && letters.y1 < body.y1).toBe(true)
    for (const other of parts.slice(i + 2)) expect(gap(body, other)).toBeGreaterThan(2.9)
  }
})

it("writes a file for each keychain, named after its text", () => {
  const p = list("APTO 101\nJoão / Pedro\nAPTO 101\n♥\n★")
  const names = ["apto-101-", "joao-pedro-", "apto-101-", "", ""]
  const bases = names.map((n, i) => `chaveiro-${n}fredoka-14mm${i === 2 || i === 4 ? "-2" : ""}`)
  const each = buildExport(wasm, p, { bedWidth: 260, bedDepth: 260 }, "3mf-each").file
  expect(each.filename).toBe("chaveiros-5-fredoka-14mm-3mf.zip")
  const files = unzipSync(each.data)
  expect(Object.keys(files)).toEqual(bases.map((b) => `${b}.3mf`))
  expect(Object.values(files).map((data) => readThreeMf(data).items.map((o) => o.name).join())).toEqual(["APTO 101", "João Pedro", "APTO 101 (2)", "♥", "★"])
  const stl = buildExport(wasm, p, { bedWidth: 260, bedDepth: 260 }, "stl").file
  expect(stl.filename).toBe("chaveiros-5-fredoka-14mm-stl.zip")
  expect(Object.keys(unzipSync(stl.data))).toEqual(bases.map((b) => `${b}.stl`))
})

it("gives up the border only where a long name needs it, and still shares its bed", () => {
  const p = list("Ana\nMaria Clara\nMaria Clara")
  const { width, height } = dimensions(keychains(p)[1])
  for (const bed of [{ bedWidth: width + 4, bedDepth: 100 }, { bedWidth: 100, bedDepth: width + 4 }]) {
    const { places, beds } = arrange(keychains(p), bed)
    expect(beds).toEqual([{ count: 3, tight: 1 }])
    expect(places.every((at) => at.fits)).toBe(true)
    const all = rects(buildExport(wasm, p, bed, "3mf").file.data)
    const across = bed.bedWidth > 100
    for (const r of all) {
      expect(Math.min(across ? r.x0 : r.y0, across ? width + 4 - r.x1 : width + 4 - r.y1)).toBeGreaterThan(1.9)
      expect(Math.min(across ? r.y0 : r.x0, 100 - (across ? r.y1 : r.x1))).toBeGreaterThan(4.99)
    }
  }
  // Without room for a border on any side.
  expect(arrange(keychains(p), { bedWidth: width + 4, bedDepth: height + 4 }).beds.map((b) => b.count)).toEqual([1, 1, 1])
  const small = arrange(keychains(p), { bedWidth: width - 1, bedDepth: 100 })
  expect(small.places.map((at) => at.fits)).toEqual([true, false, false])
})

it("does not spread long names over more beds than they need", () => {
  const long = "Pedro Henrique\nMaria Eduarda\nAna Carolina\nJoão Guilherme\nMaria Fernanda\nLuiz Gustavo\nAna Beatriz\nCarlos Eduardo"
  const bed = { bedWidth: 220, bedDepth: 220 }
  expect(arrange(keychains(list(long, { size: 20 })), bed).beds).toHaveLength(2)
  expect(arrange(keychains(list(Array(60).fill("João Guilherme").join("\n"), { size: 20 })), bed).beds).toHaveLength(9)
})

it("turns the files of one keychain that only fit the bed that way", () => {
  const p = list("BLOCO A 101\nB")
  for (const format of ["3mf-each", "3mf"] as const) {
    const data = buildExport(wasm, p, { bedWidth: 100, bedDepth: 220 }, format).file.data
    const all = format === "3mf" ? rects(data) : Object.values(unzipSync(data)).flatMap(rects)
    expect(all.map((r) => r.name)).toEqual(["BLOCO A 101", "B"])
    expect(all[0].y1 - all[0].y0).toBeGreaterThan(120)
    for (const r of all) expect(r.x1 - r.x0).toBeLessThan(100)
  }
})

it("tells which names of the file had to give something up", () => {
  const notes = (p: Keychain) => buildExport(wasm, p, { bedWidth: 260, bedDepth: 260 }, "3mf").notes!.map((note) => messageText(note))
  expect(notes(list("Ana\nBia"))).toEqual([])
  expect(notes(list("Ana\nlua\nlia", { font: "pacifico", size: 7 }))[0]).toMatch(/^“Ana” e outros nomes têm traços com menos de 0,8 mm/)
  expect(notes(list("3x lua / lia\nlua / lia ", { font: "pacifico", size: 7 }))[0]).toMatch(/^“lua lia” tem traços/)
  expect(notes(list("3x H\n♥", { font: "anton", edge: "chamfer", chamfer: 1.5 }))).toEqual(["“H” tem traços estreitos para esse chanfro. A peça usa um menor."])
})

it("finds the letters at which the whole list fits with its border", () => {
  const parts = keychains(list("Ana\nPedro Henrique\nMaria Clara", { size: 30 }))
  const bed = { bedWidth: 150, bedDepth: 150 }
  expect(arrange(parts, bed).places.map((p) => p.fits)).toEqual([true, false, false])
  const max = largestForAll(parts, bed)!
  const widest = (size: number) => Math.max(...parts.map((p) => dimensions({ ...p, size }).width))
  expect(widest(max)).toBeLessThanOrEqual(140)
  expect(widest(max + 0.5)).toBeGreaterThan(140)
})

it("tells how the list is split only when that is short and says something", () => {
  const of = (...counts: number[]) => splitOf(counts.map((count) => ({ count })))
  expect(of(18, 6)).toBe("18 + 6")
  expect(of(2, 2, 2, 2, 2, 2, 2, 1)).toBe("2 + 2 + 2 + 2 + 2 + 2 + 2 + 1")
  expect(of(24)).toBeUndefined()
  expect(of(1, 1, 1)).toBeUndefined()
  expect(of(...Array<number>(9).fill(2))).toBeUndefined()
  const plan = (split?: string) => messageText(message("keychain.editor.plan", { count: 60, beds: 30, width: "180", depth: "180", split: split ?? "none" }))
  expect(plan()).toBe("60 chaveiros em 30 mesas de 180 × 180 mm.")
  expect(plan("40 + 20")).toBe("60 chaveiros em 30 mesas de 180 × 180 mm: 40 + 20.")
})
