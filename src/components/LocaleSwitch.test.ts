import { describe, expect, it, vi } from "vitest"

import { switchLocale } from "./LocaleSwitch"

describe("switching the language", () => {
  it("replaces the same address and query in the new language, then refreshes the messages", () => {
    const calls: string[] = []
    const router = {
      replace: vi.fn(() => calls.push("replace")),
      refresh: vi.fn(() => calls.push("refresh")),
    }
    switchLocale(router, "/gridfinity/caixa/", "?p=abc&v=2", "en")
    expect(router.replace).toHaveBeenCalledWith({ pathname: "/gridfinity/caixa/", query: { p: "abc", v: "2" } }, { locale: "en" })
    // `replace` keeps the editor mounted, so its unsaved state survives; a push or a reload would not.
    expect(calls).toEqual(["replace", "refresh"])
  })
})
