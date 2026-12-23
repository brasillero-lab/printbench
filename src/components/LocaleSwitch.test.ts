import { afterEach, expect, it, vi } from "vitest"

import { switchLocale } from "./LocaleSwitch"

afterEach(() => vi.unstubAllGlobals())

it("stores the language for a year before refreshing the page in place", () => {
  const page = { cookie: "" }
  vi.stubGlobal("document", page)
  let cookieAtRefresh = ""
  switchLocale({ refresh: () => (cookieAtRefresh = page.cookie) }, "en")
  expect(cookieAtRefresh).toBe("NEXT_LOCALE=en; path=/; max-age=31536000; samesite=lax")
})
