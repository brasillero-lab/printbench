import { renderToStaticMarkup } from "react-dom/server"
import type { Locale } from "next-intl"
import { describe, expect, it, vi } from "vitest"
import { ThemeProvider } from "@/components/theme-provider"
import { IntlProvider } from "@/i18n/testing"
import { EditorRoute } from "@/shared/ui/editorRoute"
import { App } from "./App"

function render(part: "tray" | "chain", locale?: Locale) {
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

describe("sofa editor copy", () => {
  it("shows the tray in pt-BR", () => {
    const html = render("tray")
    expect(html).toContain("Porta-copos")
    expect(html).toContain("Quantidade de copos")
    expect(html).toContain("Folga entre recortes: 10 mm · boca Ø87 mm")
    expect(html).toContain("2 copos")
    expect(html).toContain("Exportar conjunto (3MF)")
    expect(html).toContain('aria-label="Outros formatos"')
  })

  it("shows the hinged flap in pt-BR", () => {
    const html = render("chain")
    expect(html).toContain("Encaixe na ponta de cima")
    expect(html).toContain("Com colares")
    expect(html).toContain("Pontas com encaixe têm metade da largura · ponta de cima à esquerda na mesa · impressão plana, chanfros para cima · cada dobradiça dobra")
  })

  it("follows the language", () => {
    const tray = render("tray", "en")
    expect(tray).toContain("Cup holders")
    expect(tray).toContain("Gap between cutouts: 10 mm · mouth Ø87 mm")
    expect(tray).toContain("2 cups")
    expect(tray).toContain("Export set (3MF)")
    expect(tray).not.toContain("Porta-copos")
    const chain = render("chain", "en")
    expect(chain).toContain("Top end joint")
    expect(chain).toContain("With collars")
    expect(chain).toContain("each hinge bends")
  })
})
