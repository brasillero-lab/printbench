import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"

import { ThemeProvider } from "@/components/theme-provider"
import { IntlProvider } from "@/i18n/testing"
import { loadFont } from "@/shared/text/fonts"
import { defaults, type Sign } from "../core/params"
import { App } from "./App"
import { Controls } from "./Controls"
import { decode } from "./storage"

const app = (locale: "pt-BR" | "en") =>
  renderToStaticMarkup(
    <IntlProvider locale={locale}>
      <ThemeProvider defaultTheme="light">
        <App />
      </ThemeProvider>
    </IntlProvider>
  )

it("waits for the font without calling the sign wrong", () => {
  const html = app("pt-BR")
  expect(html).toContain("Carregando a fonte…")
  expect(html).not.toContain("Corrigir")
})

it.each(["pt-BR", "en"] as const)("shows the active controls in %s", async (locale) => {
  await loadFont(defaults.font)
  const html = app(locale)
  expect(html).toContain(locale === "en" ? "Letter height" : "Altura das letras")
  expect(html).toContain(locale === "en" ? "Base depth" : "Profundidade da base")
  expect(html).toContain('aria-label="Fredoka Bold"')
  expect(html).not.toContain('id="leading"')
})

const noop = () => {}
const controls = (p: Partial<Sign>, tailed = false) =>
  renderToStaticMarkup(
    <IntlProvider>
      <Controls
        issues={{}}
        tailed={tailed}
        history={{
          value: { ...defaults, ...p },
          set: noop,
          begin: noop,
          commit: noop,
          cancel: noop,
          undo: noop,
          redo: noop,
          isolate: noop,
          settle: noop,
          canUndo: false,
          canRedo: false,
          recovered: undefined,
        }}
      />
    </IntlProvider>
  )
const ids = (html: string) => [...html.matchAll(/<input[^>]* id="(\w+)"/g)].map((m) => m[1])

it("offers only the fields that change the chosen shape", async () => {
  await loadFont(defaults.font)
  expect(ids(controls({}))).toEqual(["size", "spacing", "baseHeight", "baseDepth", "baseMargin", "radius", "link", "depth", "thicken"])
  expect(ids(controls({ shape: "letters" }))).toEqual(["size", "link", "depth", "thicken"])
  expect(ids(controls({ shape: "letters", join: "loose", edge: "chamfer" }))).toEqual(["size", "spacing", "depth", "chamfer", "thicken"])
  expect(ids(controls({ shape: "plate", text: "a\nb" }))).toEqual(["size", "line1", "line2", "spacing", "leading", "margin", "plateDepth", "relief", "thicken"])
  expect(controls({})).not.toContain("Partes abaixo da linha")
  expect(controls({ tails: "hide" }, true)).toContain("A base esconde a cedilha")
  const screws = controls({ shape: "plate", plate: "rect", mount: "screws" })
  expect(ids(screws)).toEqual(["size", "spacing", "margin", "plateDepth", "radius", "relief", "thicken"])
  expect(screws).toContain("Cabeça chata de até 8,4 mm")
})

it("reopens edits including invalid measures but refuses incomplete and unknown drafts", () => {
  const draft = { v: 1, ...defaults, size: 999, text: "" }
  expect(decode(JSON.stringify(draft))).toEqual({ ...defaults, size: 999, text: "" })
  // A draft with a font that is gone keeps everything else.
  expect(decode(JSON.stringify({ ...draft, font: "damion" }))).toEqual({ ...defaults, size: 999, text: "", font: "pacifico" })
  expect(decode(JSON.stringify({ ...draft, font: "silkscreen" }))?.font).toBe("bungee")
  expect(decode(JSON.stringify({ ...draft, font: "toString" }))).toBeUndefined()
  for (const broken of [{ v: 2 }, { size: undefined }, { font: "barlow-condensed" }, { text: 5 }, { extra: true }, { link: "4" }])
    expect(decode(JSON.stringify({ ...draft, ...broken }))).toBeUndefined()
})
