import { describe, expect, it } from "vitest"

import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { certified } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { DEFAULT_BIN, type BinParams } from "@/tools/gridfinity/core/bin"
import { loadFont, loadFontFrom, loadedFonts, withFonts, type LoadedFonts } from "@/shared/text/fonts"

function memo<A extends unknown[], R>(f: (...args: A) => R): (...args: A) => R {
  let last: { args: A; result: R } | null = null
  return (...args) => {
    if (last && last.args.length === args.length && last.args.every((a, i) => a === args[i])) return last.result
    last = { args, result: f(...args) }
    return last.result
  }
}

// Its own file: the fonts must not be loaded yet when it starts.
describe("the loaded-fonts snapshot", () => {
  it("is the same object until a font loads, then a new one; a failed load or a font loaded again keeps it", async () => {
    const empty = loadedFonts()
    expect([...empty]).toEqual([])
    expect(loadedFonts()).toBe(empty)
    await expect(loadFontFrom("atkinson", () => Promise.reject(new Error("rede caiu")))).rejects.toThrow("rede caiu")
    expect(loadedFonts()).toBe(empty)
    await loadFont("atkinson")
    const one = loadedFonts()
    expect(one).not.toBe(empty)
    expect([...one]).toEqual(["atkinson"])
    expect([...empty]).toEqual([]) // an earlier snapshot never changes
    await loadFont("atkinson")
    expect(loadedFonts()).toBe(one)
  })

  // Render-time snapshot passing isn't checked here (vitest runs React uncompiled); smoke-bin covers it.
  it("the same part and bed area give the checked analysis once the font loads: a new snapshot alone refreshes a memo", async () => {
    // Barlow has no "✓".
    const stored = { kind: "bin" as const, params: { ...DEFAULT_BIN, tabStyle: "full", tabText: "M3 ✓", tabTextFont: "barlow-condensed" } as BinParams }
    const view = memo((part: typeof stored, bedArea: typeof DEFAULT_BED_AREA, fonts: LoadedFonts) => withFonts(fonts, () => analyze(part, bedArea)))
    const before = view(stored, DEFAULT_BED_AREA, loadedFonts())
    expect(before.readiness).toBe("pending")
    expect(certified(before, "export")).toBe(false)
    await loadFont("barlow-condensed")
    const after = view(stored, DEFAULT_BED_AREA, loadedFonts())
    expect(after).not.toBe(before)
    expect(after.readiness).toBe("ready")
    expect(after.diagnostics.filter((d) => d.severity === "error").map((d) => d.rule)).toEqual(["bin.tabText"])
  })
})
