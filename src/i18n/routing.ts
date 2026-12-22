import { defineRouting } from "next-intl/routing"

export const routing = defineRouting({
  locales: ["pt-BR", "en"],
  defaultLocale: "pt-BR",
  // Addresses carry no language; the proxy picks it from the cookie, then Accept-Language.
  localePrefix: "never",
  // One year, so the language picked in the switcher survives closing the browser.
  localeCookie: { maxAge: 60 * 60 * 24 * 365 },
})
