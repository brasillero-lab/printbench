import { createHash } from "node:crypto"
import { expect, test, vi } from "vitest"
import { routing } from "@/i18n/routing"
import type { Namespace } from "@/i18n/messages"
import { translator } from "@/i18n/testing"
import { pageMarkdown } from "./markdown"
import pageDates from "./pageDates.json"
import { publicPaths } from "./site"

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale, namespace }: { locale: (typeof routing.locales)[number]; namespace: Namespace }) => translator(namespace, locale),
}))

const recorded: Record<string, { date: string; text: string }> = pageDates

async function fingerprint(path: string) {
  const texts = await Promise.all(routing.locales.map((locale) => pageMarkdown(path, locale)))
  return createHash("sha256").update(JSON.stringify(texts)).digest("hex").slice(0, 12)
}

test("a page whose text changed has a new date", async () => {
  const today = new Date().toISOString().slice(0, 10)
  const stale: typeof recorded = {}
  for (const path of publicPaths) {
    const text = await fingerprint(path)
    if (recorded[path]?.text !== text) stale[path] = { date: today, text }
  }
  expect(stale, "copy these entries into pageDates.json").toEqual({})
})

test("only public pages are dated, with real days that have come", () => {
  expect(Object.keys(recorded).sort()).toEqual([...publicPaths].sort())
  for (const [path, { date }] of Object.entries(recorded)) {
    expect(new Date(date).toISOString().slice(0, 10), path).toBe(date)
    expect(Date.parse(date), path).toBeLessThanOrEqual(Date.now())
  }
})
