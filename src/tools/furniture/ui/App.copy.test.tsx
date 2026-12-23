import { renderToStaticMarkup } from "react-dom/server"
import type { Locale } from "next-intl"
import { expect, it } from "vitest"
import { ThemeProvider } from "@/components/theme-provider"
import { IntlProvider } from "@/i18n/testing"
import { App } from "./App"

function render(locale?: Locale) {
  return renderToStaticMarkup(
    <IntlProvider locale={locale}>
      <ThemeProvider defaultTheme="light">
        <App />
      </ThemeProvider>
    </IntlProvider>
  )
}

it("shows the pull editor in pt-BR", () => {
  const html = render()
  expect(html).toContain("Imprima a alça deitada, como na prévia. Confira o topo dos furos horizontais no fatiador.")
  expect(html).toContain("Exportar 3MF")
  expect(html).toContain("Carregando motor de geometria…")
})

it("follows the language", () => {
  const html = render("en")
  expect(html).toContain("Print the pull lying flat, as in the preview.")
  expect(html).toContain("Export 3MF")
  expect(html).toContain("Loading the geometry kernel…")
  expect(html).not.toContain("Imprima a alça")
})
