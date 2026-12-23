import { renderToStaticMarkup } from "react-dom/server"
import { it, expect } from "vitest"
import { ThemeProvider } from "@/components/theme-provider"
import { IntlProvider } from "@/i18n/testing"
import { App } from "./App"
import { decode } from "./storage"
import { defaults } from "../core/params"

it.each(["pt-BR", "en"] as const)(
  "shows the active controls in %s",
  (locale) => {
    const html = renderToStaticMarkup(
      <IntlProvider locale={locale}>
        <ThemeProvider defaultTheme="light">
          <App />
        </ThemeProvider>
      </IntlProvider>
    )
    expect(html).toContain(
      locale === "en" ? "Entry width" : "Abertura de entrada"
    )
    expect(html).toContain(
      locale === "en" ? "Double-sided tape" : "Fita dupla face"
    )
    expect(html).not.toContain('id="bore"')
  }
)

it("reopens edits including invalid measures but refuses incomplete and unknown drafts", () => {
  const draft = { v: 1, ...defaults, opening: 10 }
  expect(decode(JSON.stringify(draft))).toEqual({ ...defaults, opening: 10 })
  for (const broken of [
    { v: 2 },
    { count: undefined },
    { profile: "unknown" },
    { mount: 5 },
    { extra: true },
    { bore: "4" },
  ])
    expect(decode(JSON.stringify({ ...draft, ...broken }))).toBeUndefined()
})
