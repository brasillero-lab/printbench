import { describe, expect, it, vi } from "vitest"

import { fontLoaded, loadFontFrom } from "./fonts"

describe("a failed font load can be retried (P1a)", () => {
  it("a rejected load is forgotten: the next call loads again and succeeds", async () => {
    const real = () => import("./fonts/AtkinsonHyperlegible-Bold.ttf?inline")
    const flaky = vi.fn<() => Promise<{ default: string }>>().mockRejectedValueOnce(new Error("rede caiu")).mockImplementation(real)
    await expect(loadFontFrom("atkinson", flaky)).rejects.toThrow("rede caiu")
    expect(fontLoaded("atkinson")).toBe(false)
    // "Tentar novamente" starts another font load after a rejection.
    const font = await loadFontFrom("atkinson", flaky)
    expect(flaky).toHaveBeenCalledTimes(2)
    expect(fontLoaded("atkinson")).toBe(true)
    expect(font.unitsPerEm).toBeGreaterThan(0)
  })

  it("bytes that do not parse are forgotten too: the next call loads again", async () => {
    let calls = 0
    const bad = () => {
      calls++
      return Promise.resolve({ default: "data:font/ttf;base64,AQIDBA==" })
    }
    await expect(loadFontFrom("barlow-condensed", bad)).rejects.toThrow()
    await expect(loadFontFrom("barlow-condensed", bad)).rejects.toThrow()
    expect(calls).toBe(2)
    const font = await loadFontFrom("barlow-condensed", () => import("./fonts/BarlowCondensed-Bold.ttf?inline"))
    expect(fontLoaded("barlow-condensed")).toBe(true)
    expect(font.unitsPerEm).toBeGreaterThan(0)
  })
})
