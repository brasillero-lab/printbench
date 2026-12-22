import { messageText } from "@/i18n/testing"
import { errorMessages } from "./errors"
import { describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { certified } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { fontLoaded, loadFont } from "@/shared/text/fonts"
import { DEFAULT_BIN, binChecks, buildBin, type BinParams } from "./bin"

// Its own file: the fonts must not be loaded yet when it starts.
describe("text fonts: the first load", () => {
  it("a text checked while its font loads is checked in full once it arrives, on the same params object", async () => {
    const wasm = await loadKernel()
    // Neither font has "✓".
    const tab: BinParams = { ...DEFAULT_BIN, tabStyle: "full", tabText: "M3 ✓", tabTextFont: "barlow-condensed" }
    const bottom: BinParams = { ...DEFAULT_BIN, textFree: "M3 ✓", textFont: "atkinson" }
    expect(fontLoaded("barlow-condensed")).toBe(false)
    expect(fontLoaded("atkinson")).toBe(false)
    for (const p of [tab, bottom]) {
      expect(binChecks(p)).toEqual([])
      const a = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
      expect(a.readiness).toBe("pending")
      expect(certified(a, "export")).toBe(false)
    }
    await Promise.all([loadFont("barlow-condensed"), loadFont("atkinson")])
    for (const [p, rule] of [
      [tab, "bin.tabText"],
      [bottom, "bin.text"],
    ] as const) {
      expect(binChecks(p).map((c) => c.rule)).toEqual([rule])
      const a = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
      expect(a.readiness).toBe("ready")
      expect(a.diagnostics.filter((d) => d.severity === "error").map((d) => d.rule)).toEqual([rule])
      expect(certified(a, "export")).toBe(false)
      expect(thrown(() => buildBin(wasm, p, PREVIEW_RESOLUTION))).toMatch(/✓/)
    }
  })
})

const thrown = (f: () => unknown): string => {
  try {
    f()
  } catch (e) {
    return (errorMessages(e) ?? []).map((m) => messageText(m)).join(" ")
  }
  return ""
}
