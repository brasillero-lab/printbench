import { defineRouting } from "next-intl/routing"

// One year, so the language picked in the switcher survives closing the browser.
export const LOCALE_COOKIE = { name: "NEXT_LOCALE", maxAge: 60 * 60 * 24 * 365 }

export const routing = defineRouting({
  locales: ["pt-BR", "en"],
  defaultLocale: "pt-BR",
  // Addresses carry no language; the proxy picks it from the cookie, then Accept-Language.
  localePrefix: "never",
  localeCookie: LOCALE_COOKIE,
})
