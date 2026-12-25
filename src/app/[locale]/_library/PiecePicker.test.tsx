import { renderToStaticMarkup } from "react-dom/server"
import { expect, test, vi } from "vitest"
import { IntlProvider } from "@/i18n/testing"
import { pieces } from "./library"
import { PiecePicker } from "./PiecePicker"

test("the part switcher lists every generator by system and shows no second title", () => {
  const base = pieces.find((p) => p.id === "baseplate")!
  const html = renderToStaticMarkup(
    <IntlProvider>
      <PiecePicker piece={base} onSelect={vi.fn()} />
    </IntlProvider>
  )
  expect(html).toContain('aria-label="Trocar de peça"')
  expect(html.match(/<option /g)).toHaveLength(19)
  expect(html.match(/<optgroup label="([^"]+)"/g)!.map((g) => g.slice(17, -1))).toEqual([
    "Gridfinity",
    "openGrid",
    "Painel perfurado",
    "Braço de sofá",
    "Móveis",
    "Letras",
  ])
  expect(html).toContain('<option value="/gridfinity/base/" selected="">Base</option>')
  expect(html).toContain("opacity-0")
})

test("the part switcher follows the language", () => {
  const base = pieces.find((p) => p.id === "baseplate")!
  const html = renderToStaticMarkup(
    <IntlProvider locale="en">
      <PiecePicker piece={base} onSelect={vi.fn()} />
    </IntlProvider>
  )
  expect(html).toContain('aria-label="Switch part"')
  expect(html).toContain('<optgroup label="Pegboard">')
  expect(html).toContain('<option value="/gridfinity/base/" selected="">Baseplate</option>')
})
