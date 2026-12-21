import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { StudioInspector } from "./StudioInspector"
import {
  emptyFilterMessage,
  filterSections,
  normalize,
  type Section,
} from "./sectionFilter"

const section = (key: string, text: string, modified = false): Section => ({
  key,
  name: key,
  text: normalize(text),
  modified,
  invalid: false,
})
const sections = [
  section("sec-base-grade", "Dimensões Largura Margens impressas", true),
  section("sec-base-divisao", "Divisão Cortes manuais"),
  section("sec-base-tipo", "Tipo Ímãs Parafusos", true),
]
const keys = (query: string, changed: boolean) =>
  filterSections(sections, query, changed).map((s) => s.key)

describe("studio: section search and changed filter", () => {
  it("matches every word, ignoring accents and case", () => {
    expect(keys("divisao", false)).toEqual(["sec-base-divisao"])
    expect(keys("  MARGENS   largura ", false)).toEqual(["sec-base-grade"])
    expect(keys("imas", false)).toEqual(["sec-base-tipo"])
    expect(keys("", false)).toEqual([
      "sec-base-grade",
      "sec-base-divisao",
      "sec-base-tipo",
    ])
  })

  it("the changed filter keeps only modified sections and combines with the search", () => {
    expect(keys("", true)).toEqual(["sec-base-grade", "sec-base-tipo"])
    expect(keys("cortes", true)).toEqual([])
    expect(keys("tipo", true)).toEqual(["sec-base-tipo"])
  })

  it("the empty state says what filtered everything out", () => {
    expect(emptyFilterMessage("", true)).toBe("Nenhuma seção alterada.")
    expect(emptyFilterMessage(" cortes ", true)).toBe(
      "Nenhuma seção alterada corresponde à busca."
    )
    expect(emptyFilterMessage("xyz", false)).toBe("Nenhuma seção encontrada.")
  })
})

describe("studio: the form column", () => {
  const html = renderToStaticMarkup(
    <StudioInspector>
      <div data-slot="inspector-body" />
    </StudioInspector>
  )

  it("is the parameters landmark with the search and the changed toggle, unpressed and with no filter", () => {
    expect(html).toMatch(/^<aside id="parametros"[^>]*aria-label="Parâmetros"[^>]*class="studio-inspector"/)
    expect(html).toContain('aria-label="Buscar nas seções"')
    expect(html).toContain('value=""')
    expect(html).toMatch(/aria-pressed="false"[^>]*>Alteradas · (<!-- -->)?0</)
    expect(html).not.toContain("studio-empty")
  })

  it("carries no layout switcher from the old comparison", () => {
    for (const label of ["Seção de parâmetros", "Etapas", "Altura do painel", "Trocar lado do painel", "Recolher parâmetros"])
      expect(html).not.toContain(label)
  })
})
