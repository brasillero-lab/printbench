import { renderToStaticMarkup } from "react-dom/server"
import { expect, test, vi } from "vitest"
import { pieces } from "./library"
import { PiecePicker } from "./PiecePicker"

test("the part switcher lists every generator by system and shows no second title", () => {
  const base = pieces.find((p) => p.id === "baseplate")!
  const html = renderToStaticMarkup(<PiecePicker piece={base} onSelect={vi.fn()} />)
  expect(html).toContain('aria-label="Trocar de peça"')
  expect(html.match(/<option /g)).toHaveLength(16)
  expect(html.match(/<optgroup label="([^"]+)"/g)!.map((g) => g.slice(17, -1))).toEqual([
    "Gridfinity",
    "openGrid",
    "Painel perfurado",
    "Braço de sofá",
    "Móveis",
  ])
  expect(html).toContain('<option value="/gridfinity/base/" selected="">Base</option>')
  expect(html).toContain("opacity-0")
})
