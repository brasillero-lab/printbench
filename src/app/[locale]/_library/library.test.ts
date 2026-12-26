import { existsSync } from "node:fs"
import { join } from "node:path"
import { expect, test } from "vitest"
import { translator } from "@/i18n/testing"
import { catalogText, forwardOf, pathOf, pieces, search, sections } from "./library"

const pt = catalogText(translator("catalog"))
const en = catalogText(translator("catalog", "en"))

test("every generator has a unique path and a local preview", () => {
  const routes = [...sections.map(pathOf), ...pieces.map(pathOf)]
  expect(new Set(routes).size).toBe(28)
  expect(routes).toContain("/moveis/porta-cabos/")
  expect(routes).toContain("/moveis/puxador-de-alca/")
  expect(routes).toContain("/letras/letreiro/")
  expect(routes).toContain("/letras/chaveiro/")
  expect(routes).toContain("/")
  expect(routes).not.toContain("/gridfinity/porta-pilhas/")
  expect(routes).toContain("/gridfinity/porta-carregadores/")
  expect(routes).toContain("/painel/prateleira/")
  expect(routes).toContain("/opengrid/teste-de-encaixe/")
  expect(routes).toContain("/favoritos/")
  expect(new Set(pieces.map((p) => p.id)).size).toBe(19)
  for (const p of pieces) {
    expect(existsSync(join("public", p.image)), p.id).toBe(true)
    expect(pt.description(p)).toBeTruthy()
    expect(en.description(p)).toBeTruthy()
  }
})

test("panel links use the descriptive label while saved IDs still resolve", () => {
  expect(pt.systemName("skadis")).toBe("Painel perfurado")
  expect(en.systemName("skadis")).toBe("Pegboard")
  expect(pathOf("skadis")).toBe("/painel/")
  const panel = pieces.filter((piece) => piece.tool === "skadis")
  expect(panel.map((p) => p.id)).toEqual(["hook", "cup", "shelf", "test"])
  for (const piece of panel) expect(pathOf(piece)).toMatch(/^\/painel\//)
})

test("Gridfinity separates basic parts from configurable objects", () => {
  const gridfinity = pieces.filter((piece) => piece.tool === "gridfinity")
  const ids = (group: string) => gridfinity.filter((piece) => piece.group === group).map((piece) => piece.id)
  expect(ids("essentials")).toEqual(["bin", "baseplate", "lid", "drawers"])
  expect(ids("configurable")).toEqual(["chargers"])
  expect(pt.group("configurable")).toBe("Modelos configuráveis")
  expect(gridfinity.filter((piece) => piece.beta).map((piece) => piece.id)).toEqual(["drawers", "chargers"])
})

test("search by object, task or system goes directly to matching generators", () => {
  const match = (value: string) => search(pieces, value, pt.describe).map((p) => p.id)
  expect(match("tomada 20A")).toEqual(["chargers"])
  expect(match("fonte celular")).toEqual(["chargers"])
  expect(match("organizar fios")).toEqual(["cables"])
  expect(match("móveis abrir gaveta")).toEqual(["pull"])
  expect(match("painel perfurado gancho")).toEqual(["hook"])
  expect(match("skadis gancho")).toEqual(["hook"])
  expect(match("montar painel snap")).toContain("snap")
  expect(match("letreiro nome")).toEqual(["sign"])
  expect(match("chaveiro nome")).toEqual(["keychain"])
  expect(match("placa de porta")).toEqual(["sign"])
  for (const phrase of ["nome para porta", "porta do quarto", "placa com nome", "plaquinha", "topo de bolo"]) expect(match(phrase), phrase).toEqual(["sign"])
  expect(match("letras para festa")).toEqual(["sign", "keychain"])
  for (const phrase of ["chaveiros", "chaveiros com nome", "lembrancinhas", "brinde de aniversário"]) expect(match(phrase), phrase).toEqual(["keychain"])
  expect(match("letreiros")).toEqual(["sign"])
  expect(match("caixas")).toContain("bin")
  expect(match("sem resultado")).toEqual([])
  const english = (value: string) => search(pieces, value, en.describe).map((p) => p.id)
  expect(english("outlet 20A")).toEqual(["chargers"])
  expect(english("pegboard hook")).toEqual(["hook"])
  expect(english("cable holder")).toEqual(["cables"])
  expect(english("desk nameplate")).toEqual(["sign"])
  expect(english("keychain name tag")).toEqual(["keychain"])
  for (const phrase of ["keychains", "party favors", "bag tag"]) expect(english(phrase), phrase).toEqual(["keychain"])
  expect(english("name sign")).toEqual(["sign"])
  expect(english("furniture open drawer")).toEqual(["pull"])
  expect(english("edge peg")).toEqual(["peg"])
})

test("addresses keep the Portuguese slugs in every language", () => {
  expect(pathOf(pieces.find((p) => p.id === "bin")!)).toBe("/gridfinity/caixa/")
  expect(en.label(pieces.find((p) => p.id === "bin")!)).toBe("Bin")
})

test("saved links from the old pages forward to the canonical address", () => {
  expect(forwardOf("/gridfinity/", "")).toBeNull()
  expect(forwardOf("/gridfinity/", "?part=lid")).toBe("/gridfinity/tampa/")
  expect(forwardOf("/sofa/", "?part=chain")).toBe("/sofa/aba-articulada/")
  expect(forwardOf("/opengrid/", "?part=kit")).toBe("/opengrid/teste-de-encaixe/")
  expect(forwardOf("/skadis/", "?part=shelf")).toBe("/painel/prateleira/")
  expect(forwardOf("/skadis/", "")).toBe("/painel/")
  expect(forwardOf("/gridfinity/", "?part=batteries")).toBe("/gridfinity/")
  expect(forwardOf("/gridfinity/", "?part=desconhecida")).toBe("/gridfinity/")
  expect(forwardOf("/v1/", "")).toBe("/")
  expect(forwardOf("/v1/painel/corpo-de-prova/", "")).toBe("/painel/corpo-de-prova/")
  for (const slug of ["porta-pilhas", "porta-cartoes", "porta-bits", "porta-pendrives"]) {
    expect(forwardOf(`/gridfinity/${slug}`, "")).toBe("/gridfinity/")
    expect(forwardOf(`/v1/gridfinity/${slug}`, "")).toBe("/gridfinity/")
    expect(forwardOf(`/gridfinity/${slug}/`, "")).toBe("/gridfinity/")
    expect(forwardOf(`/v1/gridfinity/${slug}/`, "")).toBe("/gridfinity/")
  }
  expect(forwardOf("/editores/", "")).toBe("/gridfinity/base/")
  expect(forwardOf("/editores", "?editor=3")).toBe("/gridfinity/base/")
  expect(forwardOf("/editoresx/", "")).toBeNull()
})
