import { createHash } from "node:crypto"
import { expect, test, vi } from "vitest"
import { routing } from "@/i18n/routing"
import type { Namespace } from "@/i18n/messages"
import { translator } from "@/i18n/testing"
import { catalogText, isSystem, pathOf, pieces, sections } from "../_library/library"
import { generateMetadata } from "../[[...path]]/page"
import { infoMetadata } from "./InfoPage"
import { pageMarkdown } from "./markdown"
import pageDates from "./pageDates.json"
import { infoPages, infoPath, publicPaths } from "./site"

type Locale = (typeof routing.locales)[number]
// The language of the page being read, which the metadata takes from the address.
const page = vi.hoisted(() => ({ locale: "pt-BR" as "pt-BR" | "en" }))
vi.mock("next-intl/server", () => ({
  getTranslations: async (ask: Namespace | { locale: Locale; namespace: Namespace }) =>
    typeof ask === "string" ? translator(ask, page.locale) : translator(ask.namespace, ask.locale),
}))

const recorded: Record<string, { date: string; text: string }> = pageDates

/** What the library shows on the home and on a system's page besides what their Markdown says. */
function libraryText(path: string, locale: Locale) {
  const t = translator("app", locale)
  if (path === "/") return [t("library.title"), t("library.description.home"), t("library.independent"), t("library.sofaTitle")]
  const section = sections.find((id) => id && pathOf(id) === path)
  if (!section || !isSystem(section)) return []
  const { group } = catalogText(translator("catalog", locale))
  const groups = new Set(pieces.filter((piece) => piece.tool === section).map((piece) => group(piece.group)))
  return [t(`library.description.${section}`), ...(section === "opengrid" ? [t("library.description.opengridBy", { author: "" })] : []), ...groups]
}

async function fingerprint(path: string) {
  const info = infoPages.find((id) => infoPath(id) === path)
  const texts = []
  for (const locale of routing.locales) {
    page.locale = locale
    const { title, description } = await (info ? infoMetadata(info) : generateMetadata({ params: Promise.resolve({ path: path.split("/").filter(Boolean) }) }))
    texts.push([title, description, await pageMarkdown(path, locale), libraryText(path, locale)])
  }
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
