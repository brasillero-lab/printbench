import { expect, it } from "vitest"

import { markersOf } from "./markers"

it("finds the numbers of a pasted list and leaves the other lines alone", () => {
  // Chats put an invisible joiner after the number.
  const text = "Lista da turma do 2º ano B\r\n\r\n1. Alice ♥\r\n2. \u2060Arthur\r\n 3) 3x Beatriz\r\n4 - Davi / Lia\r\n5\tAPTO 1.5\r\n6.Zoé\r\n\r\nQuem faltou me avisa"
  expect(markersOf(text)).toEqual({
    kind: "numbers",
    clean: "Lista da turma do 2º ano B\n\nAlice ♥\nArthur\n3x Beatriz\nDavi / Lia\nAPTO 1.5\nZoé\n\nQuem faltou me avisa",
  })
  // Two lists in one, and one that starts in the middle.
  expect(markersOf("1. Ana\n2. Bia\n1. Caio\n2. Davi")?.clean).toBe("Ana\nBia\nCaio\nDavi")
  expect(markersOf("12. Ana\n13. Bia")?.clean).toBe("Ana\nBia")
  expect(markersOf("1. Ana\n1. Bia\n1. Caio")?.clean).toBe("Ana\nBia\nCaio")
  // Half of the lines and many blank ones.
  expect(markersOf("1. Ana\n\n2. Bia\n\n\n1. Caio\n\n")?.clean).toBe("Ana\n\nBia\n\n\nCaio\n\n")
  expect(markersOf("1-Alice\n2-Arthur\n3 -Bia")?.clean).toBe("Alice\nArthur\nBia")
  expect(markersOf("1\tAna\n2\tBia\n3\tCaio")?.clean).toBe("Ana\nBia\nCaio")
})

it("finds bullets", () => {
  expect(markersOf("- Alice\n- Arthur\nBia")).toEqual({ kind: "bullets", clean: "Alice\nArthur\nBia" })
  expect(markersOf("-Alice\n-Arthur")?.clean).toBe("Alice\nArthur")
  expect(markersOf("•Ana\n▪️ Bia\n* Caio")?.clean).toBe("Ana\nBia\nCaio")
})

it.each([
  "Ana\nBia\nCaio",
  // Most lines have no number.
  "1. Ana\n2. Bia\nCaio\nDavi",
  "1. Portão",
  "101\n102\n103",
  "101. Ana\n205. Bia\n309. Caio",
  "101. Ana\n1. Portão\n205. Bia",
  // The quantities of an order, in a column of a sheet.
  "2\tAna\n1\tBia\n3\tCaio",
  "1\tAna\n1\tBia\n1\tCaio",
  "1\tAna\n2\tBia\n1\tCaio",
  "1-A\n2-A\n3-A",
  "1.5 mm\n2.5 mm\n3.5 mm",
  "1/2\n2/2",
  "3x Ana\n4x Bia",
  "*Ana*\n*Bia*",
  "-5\n-6",
  "1.\n2.\n3.",
  "",
])("takes the text as it is: %j", (text) => {
  expect(markersOf(text)).toBeUndefined()
})
