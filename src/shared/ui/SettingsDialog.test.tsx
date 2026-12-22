import type { Locale } from "next-intl"
import type { ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ToggleGroup as RealToggleGroup } from "@/components/ui/toggle-group"
import { IntlProvider } from "@/i18n/testing"
import { LanguageSettings } from "./SettingsDialog"

const state = vi.hoisted(() => ({
  locale: "pt-BR" as Locale,
  setLocale: (() => {}) as (next: Locale) => void,
  groups: new Map<string, { onValueChange?: (value: string) => void }>(),
}))

vi.mock("@/components/LocaleSwitch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/LocaleSwitch")>()),
  useLocaleSwitch: () => ({ locale: state.locale, setLocale: state.setLocale, pending: false }),
}))

// The real group, with its props kept so a test can pick an option.
vi.mock("@/components/ui/toggle-group", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/ui/toggle-group")>()
  const ToggleGroup = (props: ComponentProps<typeof RealToggleGroup>) => {
    state.groups.set(String(props["aria-labelledby"]), props as { onValueChange?: (value: string) => void })
    return <real.ToggleGroup {...props} />
  }
  return { ...real, ToggleGroup }
})

const render = (locale: Locale) => {
  state.locale = locale
  return renderToStaticMarkup(
    <IntlProvider locale={locale}>
      <LanguageSettings />
    </IntlProvider>
  )
}

describe("settings: language", () => {
  beforeEach(() => state.groups.clear())

  it("lists each language by its own name and marks the current one", () => {
    const html = render("pt-BR")
    expect(html).toMatch(/<h3 id="settings-language-title"[^>]*>Idioma<\/h3>/)
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*lang="pt-BR"[^>]*>Português \(Brasil\)<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-checked="false"[^>]*lang="en"[^>]*>English<\/button>/)
  })

  it("follows the language, keeping the language names as they are", () => {
    const html = render("en")
    expect(html).toMatch(/<h3 id="settings-language-title"[^>]*>Language<\/h3>/)
    expect(html).toContain(">Português (Brasil)</button>")
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*lang="en"[^>]*>English<\/button>/)
  })

  it("switches through the locale switch, and ignores deselecting the current language", () => {
    const setLocale = vi.fn()
    state.setLocale = setLocale
    render("pt-BR")
    const group = state.groups.get("settings-language-title")!
    group.onValueChange!("en")
    expect(setLocale).toHaveBeenCalledExactlyOnceWith("en")
    group.onValueChange!("")
    group.onValueChange!("fr")
    expect(setLocale).toHaveBeenCalledOnce()
  })
})
