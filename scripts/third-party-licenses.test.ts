import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

// @ts-expect-error plain ESM script without .d.ts
import { collectNotices, extractCopyrights, normalizeRepoUrl, renderThirdPartyNotices } from "./third-party-licenses.mjs"

describe("third-party-licenses", () => {
  it("normalizes common package.json repository URL formats", () => {
    expect(normalizeRepoUrl("git+https://github.com/elalish/manifold.git")).toBe("https://github.com/elalish/manifold")
    expect(normalizeRepoUrl("git://github.com/opentypejs/opentype.js.git")).toBe("https://github.com/opentypejs/opentype.js")
    expect(normalizeRepoUrl("vercel/next.js")).toBe("https://github.com/vercel/next.js")
  })

  it("extracts copyright lines and skips Apache appendix placeholders", () => {
    const sample = [
      "Apache License",
      "Copyright [yyyy] [name of copyright owner]",
      "Copyright 2024 The Manifold Authors.",
      "Copyright 2024 The Manifold Authors.",
    ].join("\n")
    expect(extractCopyrights(sample)).toEqual(["Copyright 2024 The Manifold Authors."])
  })

  it("matches the committed THIRD_PARTY_LICENSES.md file", () => {
    const rootDir = resolve(import.meta.dirname, "..")
    const expected = renderThirdPartyNotices(collectNotices(rootDir))
    const actual = readFileSync(resolve(rootDir, "THIRD_PARTY_LICENSES.md"), "utf8")
    expect(actual).toBe(expected)
    expect(actual).toContain("Atkinson Hyperlegible Bold")
    expect(actual).toContain("Barlow Condensed Bold")
    expect(actual).toContain("manifold-3d")
  })
})
