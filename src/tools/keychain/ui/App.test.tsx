import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"

import { ThemeProvider } from "@/components/theme-provider"
import { IntlProvider } from "@/i18n/testing"
import { loadFont } from "@/shared/text/fonts"
import { defaults, type Keychain } from "../core/params"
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

it("waits for the font without calling the keychain wrong", () => {
  const html = app("pt-BR")
  expect(html).toContain("Carregando a fonte…")
  expect(html).not.toContain("Corrigir")
})

it.each(["pt-BR", "en"] as const)("shows the active controls in %s", async (locale) => {
  await loadFont(defaults.font)
  const html = app(locale)
  expect(html).toContain(locale === "en" ? "Letter height" : "Altura das letras")
  expect(html).toContain(locale === "en" ? "Hole diameter" : "Diâmetro do furo")
  expect(html).toContain('aria-label="Fredoka Bold"')
  expect(html).not.toContain('id="leading"')
})

const noop = () => {}
const controls = (p: Partial<Keychain>) =>
  renderToStaticMarkup(
    <IntlProvider>
      <Controls
        issues={{}}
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

it("offers only the fields that change the keychain", async () => {
  await loadFont(defaults.font)
  const always = ["position", "hole", "wall", "margin", "plateDepth", "bevel", "relief", "thicken"]
  expect(ids(controls({}))).toEqual(["size", "spacing", ...always])
  const all = ids(controls({ text: "a\nb", plate: "rect", edge: "chamfer" }))
  expect(all).toEqual(["size", "line1", "line2", "spacing", "leading", "position", "hole", "wall", "margin", "radius", "plateDepth", "bevel", "relief", "chamfer", "thicken"])
  // A list offers the lines of its longest name.
  expect(ids(controls({ batch: "each", text: "a\nb" }))).not.toContain("line1")
  expect(ids(controls({ batch: "each", text: "a / b\nc" }))).toEqual(expect.arrayContaining(["line1", "line2", "leading"]))
  expect(controls({ batch: "each", text: "a / b" })).toContain("Altura da linha 2 de cada nome")
  expect(controls({ text: "Quarto da\nHelena", size: 14, line1: 50 })).toMatch(/Altura da linha 1: Quarto da.*Letras de 7 mm\./)
  // An emoji counts as one letter, so eleven of them are not cut.
  expect(controls({ text: `${"🌸".repeat(11)}\nAna` })).toMatch(new RegExp(`Altura da linha 1: ${"🌸".repeat(11)}[^🌸…]`, "u"))
  expect(controls({ side: "top" })).toContain("Da esquerda para a direita.")
})

it("reopens edits including invalid measures but refuses incomplete and unknown drafts", () => {
  const draft = { v: 1, ...defaults, size: 999, text: "" }
  expect(decode(JSON.stringify(draft))).toEqual({ ...defaults, size: 999, text: "" })
  // A draft with a font that is gone keeps everything else.
  expect(decode(JSON.stringify({ ...draft, font: "damion" }))).toEqual({ ...defaults, size: 999, text: "", font: "pacifico" })
  expect(decode(JSON.stringify({ ...draft, font: "silkscreen" }))?.font).toBe("bungee")
  expect(decode(JSON.stringify({ ...draft, font: "toString" }))).toBeUndefined()
  for (const broken of [{ v: 2 }, { size: undefined }, { font: "barlow-condensed" }, { text: 5 }, { extra: true }, { hole: "4" }, { side: "bottom" }])
    expect(decode(JSON.stringify({ ...draft, ...broken }))).toBeUndefined()
})

it("counts the copies of a list and offers to clean a pasted one", async () => {
  await loadFont(defaults.font)
  const plain = controls({ batch: "each", text: "3x Miguel\nAna" })
  expect(plain).toContain("Chaveiros 1 a 3 de 4 · Miguel")
  expect(plain).not.toContain("numerada")
  expect(plain).toContain("comece com 1x: 1x 3x Campeão.")
  expect(controls({ batch: "each", text: "Ana" })).not.toContain("1x 3x")
  expect(controls({ batch: "each", text: "1. Ana\n2. Bia" })).toContain("Tirar os números")
  expect(controls({ batch: "each", text: "- Ana\n- Bia" })).toContain("Tirar os marcadores")
  expect(controls({ text: "1. Ana\n2. Bia" })).not.toContain("Tirar os números")
})
