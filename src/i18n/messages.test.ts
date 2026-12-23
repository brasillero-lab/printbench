import { readdirSync } from "node:fs"
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser"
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

// Argument and tag names, as "{name}" / "<tag>", from the parsed ICU message (plural and select branches included).
function placeholders(message: string): string[] {
  const found = new Set<string>()
  const walk = (elements: MessageFormatElement[]) => {
    for (const el of elements) {
      if (el.type === TYPE.literal || el.type === TYPE.pound) continue
      if (el.type === TYPE.tag) {
        found.add(`<${el.value}>`)
        walk(el.children)
        continue
      }
      found.add(`{${el.value}}`)
      if (el.type === TYPE.plural || el.type === TYPE.select) for (const option of Object.values(el.options)) walk(option.value)
    }
  }
  walk(parse(message))
  return [...found].sort()
}

// A select branch missing from a translation would silently fall to `other`.
function selectBranches(message: string): string[] {
  const found: string[] = []
  const walk = (elements: MessageFormatElement[]) => {
    for (const el of elements) {
      if (el.type === TYPE.tag) walk(el.children)
      if (el.type === TYPE.select) found.push(`${el.value}: ${Object.keys(el.options).sort().join("|")}`)
      if (el.type === TYPE.plural || el.type === TYPE.select) for (const option of Object.values(el.options)) walk(option.value)
    }
  }
  walk(parse(message))
  return [...new Set(found)].sort()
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
    it(`${locale} has exactly the pt-BR keys, with the same arguments, tags and select branches`, () => {
      const target = flatten(catalogs[locale] as unknown as Tree)
      expect([...target.keys()].sort()).toEqual([...source.keys()].sort())
      for (const [key, message] of source) {
        expect(placeholders(target.get(key)!), key).toEqual(placeholders(message))
        expect(selectBranches(target.get(key)!), key).toEqual(selectBranches(message))
      }
    })
  }

  for (const locale of routing.locales) {
    it(`every ${locale} message parses and formats`, () => {
      const errors: string[] = []
      const t = createTranslator({ locale, messages: catalogs[locale], onError: (e) => errors.push(e.message) }) as unknown as {
        markup: (key: string, values: Record<string, unknown>) => string
      }
      for (const [key, message] of flatten(catalogs[locale] as unknown as Tree)) {
        // Every argument gets 1: plural takes it as a number, select falls to `other`, plain text prints it.
        const values = Object.fromEntries(
          placeholders(message).map((p) => [p.slice(1, -1), p.startsWith("<") ? (chunks: string) => chunks : 1])
        )
        t.markup(key, values)
      }
      expect(errors).toEqual([])
    })
  }
})
