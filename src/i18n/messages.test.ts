import { readdirSync } from "node:fs"
import { createTranslator } from "next-intl"
import { describe, expect, it } from "vitest"
import { routing } from "./routing"
import { catalogs } from "./testing"

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === "string") out.set(path, value)
    else for (const [k, v] of flatten(value, path)) out.set(k, v)
  }
  return out
}

// Argument and tag names, ignoring plural bodies (`{#` and `{{`) and quoted literals ('<wink>').
function placeholders(message: string): string[] {
  const unquoted = message.replace(/'[^']*'/g, "")
  const args = [...unquoted.matchAll(/\{\s*([A-Za-z_]\w*)/g)].map((m) => `{${m[1]}}`)
  const tags = [...unquoted.matchAll(/<([A-Za-z_]\w*)>/g)].map((m) => `<${m[1]}>`)
  return [...new Set([...args, ...tags])].sort()
}

const source = flatten(catalogs["pt-BR"] as unknown as Tree)

describe("message catalogs", () => {
  it("every namespace file is loaded in each language", () => {
    for (const locale of routing.locales) {
      const files = readdirSync(`messages/${locale}`).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))
      expect(Object.keys(catalogs[locale]).sort()).toEqual(files.sort())
    }
  })

  for (const locale of routing.locales.filter((l) => l !== routing.defaultLocale)) {
    it(`${locale} has exactly the pt-BR keys, with the same arguments and tags`, () => {
      const target = flatten(catalogs[locale] as unknown as Tree)
      expect([...target.keys()].sort()).toEqual([...source.keys()].sort())
      for (const [key, message] of source) expect(placeholders(target.get(key)!), key).toEqual(placeholders(message))
    })
  }

  for (const locale of routing.locales) {
    it(`every ${locale} message parses and formats`, () => {
      const errors: string[] = []
      const t = createTranslator({ locale, messages: catalogs[locale], onError: (e) => errors.push(e.message) })
      for (const [key, message] of flatten(catalogs[locale] as unknown as Tree)) {
        const values = Object.fromEntries(
          placeholders(message).map((p) => [p.slice(1, -1), p.startsWith("<") ? (chunks: string) => chunks : 1])
        )
        // @ts-expect-error -- keys and values come from the catalog itself
        t.markup(key, values)
      }
      expect(errors).toEqual([])
    })
  }
})
