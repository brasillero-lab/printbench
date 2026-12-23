import { renderToStaticMarkup } from "react-dom/server"
import type { Locale } from "next-intl"
import { expect, it, vi } from "vitest"
import { ThemeProvider } from "@/components/theme-provider"
import { IntlProvider } from "@/i18n/testing"
import { EditorRoute } from "@/shared/ui/editorRoute"
import { App } from "./App"

function render(part: string, locale?: Locale) {
  return renderToStaticMarkup(
    <IntlProvider locale={locale}>
      <ThemeProvider defaultTheme="light">
        <EditorRoute.Provider value={{ part, navigation: null, open: vi.fn() }}>
          <App />
        </EditorRoute.Provider>
      </ThemeProvider>
    </IntlProvider>
  )
}

it.each([
  ["hook", "Encaixe no painel", "Pegboard fit"],
  ["cup", "Pote", "Cup"],
  ["shelf", "Prateleira", "Shelf"],
  ["test", "Corpo de prova", "Test piece"],
])("%s follows the language", (part, pt, en) => {
  expect(render(part)).toContain(pt)
  const html = render(part, "en")
  expect(html).toContain(en)
  expect(html).not.toMatch(/[ãõçáéíóúâêôà]/i)
})
