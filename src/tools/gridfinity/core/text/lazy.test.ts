import { messageText } from "@/i18n/testing"
import { errorMessages } from "../errors"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binBottomText, binParamErrors as binParamMessages, binTextFont, buildBin } from "@/tools/gridfinity/core/bin"
import { prepareBuild } from "@/tools/gridfinity/worker/build"
import { fontLoaded, loadFont } from "@/shared/text/fonts"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

const thrown = (f: () => unknown): string => {
  try {
    f()
  } catch (e) {
    return (errorMessages(e) ?? []).map((m) => messageText(m)).join(" ")
  }
  return ""
}

// Each test file runs in its own module context: no font is loaded here yet.
describe("bottom text loads on demand", () => {
  it("is pending until its font loads, never builds without it, then plans normally", async () => {
    const wasm = await loadKernel()
    const p = { ...DEFAULT_BIN, textFree: "Parafusos", textFont: "barlow-condensed" as const }
    expect(fontLoaded("barlow-condensed")).toBe(false)
    expect(binTextFont(DEFAULT_BIN)).toBeNull()
    expect(binTextFont(p)).toBe("barlow-condensed")
    expect(binBottomText(p)).toMatchObject({ pending: true, plan: null })
    expect(binParamErrors(p)).toEqual([])
    expect(thrown(() => buildBin(wasm, p, PREVIEW_RESOLUTION))).toMatch(/ainda não foi carregada/)
    await prepareBuild({ part: { kind: "bin", params: DEFAULT_BIN } })
    expect(fontLoaded("barlow-condensed") || fontLoaded("atkinson")).toBe(false)
    await prepareBuild({ part: { kind: "bin", params: p } })
    expect(fontLoaded("barlow-condensed")).toBe(true)
    expect(fontLoaded("atkinson")).toBe(false)
    expect(binBottomText(p).plan?.lines).toEqual(["Parafusos"])
    const m = buildBin(wasm, p, PREVIEW_RESOLUTION)
    expect(m.status()).toBe("NoError")
    m.delete()
    expect(await loadFont("barlow-condensed")).toBe(await loadFont("barlow-condensed"))
  })

  it("only fonts.ts loads the parser and the font files, with dynamic imports", () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const path = join(dir, f)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") && !f.endsWith(".d.ts")) files.push(path)
      }
    }
    walk(resolve(import.meta.dirname, "../../../.."))
    for (const f of files) {
      const src = readFileSync(f, "utf8")
      // A static value import would put the parser in every bundle that reaches this file.
      expect(/^import\s+(?!type\b)(?:[^;"']*\sfrom\s+)?["']opentype\.js["']/m.test(src), f).toBe(false)
      // [^;"']: the code has no semicolons, so a match must not run past an earlier import's module string.
      expect(/^import\s(?:[^;"']*\sfrom\s)?["'][^"']*\.ttf/m.test(src), f).toBe(false)
    }
    const fonts = readFileSync(resolve(import.meta.dirname, "../../../../shared/text/fonts.ts"), "utf8")
    expect(fonts).toMatch(/import\("opentype\.js"\)/)
    expect(fonts).toMatch(/import\("\.\/fonts\/AtkinsonHyperlegible-Bold\.ttf\?inline"\)/)
  })
})
