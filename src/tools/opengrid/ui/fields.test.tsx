import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { IntlProvider } from "@/i18n/testing"
import { CountField, MmField } from "./fields"

// A value that is not a number leaves the text empty, so the draft refusal shows.
function draftErrors(locale: "pt-BR" | "en", count: string, length: string) {
  return renderToStaticMarkup(
    <IntlProvider locale={locale}>
      <CountField label={count} value={Number.NaN} min={1} max={20} onChange={vi.fn()} onDraftError={vi.fn()} />
      <MmField label={length} value={Number.NaN} min={-0.15} max={0.05} onChange={vi.fn()} onDraftError={vi.fn()} />
    </IntlProvider>
  )
}

it("refuses an unparsed draft in the current language", () => {
  const pt = draftErrors("pt-BR", "Colunas", "Ajuste do pino")
  expect(pt).toContain("Colunas: use um número inteiro de 1 a 20.")
  expect(pt).toContain("Ajuste do pino: use um número de -0,15 a 0,05 mm.")
  const en = draftErrors("en", "Columns", "Peg adjustment")
  expect(en).toContain("Columns: use a whole number from 1 to 20.")
  expect(en).toContain("Peg adjustment: use a number from -0,15 to 0,05 mm.")
})
