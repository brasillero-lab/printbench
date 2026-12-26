import { beforeEach, expect, test, vi } from "vitest"
import type { Namespace } from "@/i18n/messages"
import { translator } from "@/i18n/testing"
import { Forward } from "../_library/Forward"
import Page, { generateMetadata } from "./page"

const state = vi.hoisted(() => ({ locale: "pt-BR" as "pt-BR" | "en" }))
const notFound = vi.hoisted(() =>
  vi.fn((): never => {
    throw new Error("NEXT_NOT_FOUND")
  })
)

vi.mock("next/navigation", () => ({ notFound }))
vi.mock("next-intl/server", () => ({
  getMessages: async () => ({}),
  getTranslations: async (ask: Namespace | { locale: "pt-BR" | "en"; namespace: Namespace }) =>
    typeof ask === "string" ? translator(ask, state.locale) : translator(ask.namespace, ask.locale),
}))

beforeEach(() => {
  state.locale = "pt-BR"
  notFound.mockClear()
})

const params = (path?: string[]) => ({ params: Promise.resolve({ path }) })

test("retired Gridfinity paths forward only at their exact two-segment address", async () => {
  const meta = await generateMetadata(params(["gridfinity", "porta-pilhas"]))
  expect(meta.title).toBe("Gridfinity · printbench")
  const node = await Page(params(["gridfinity", "porta-pilhas"]))
  expect(node.type).toBe(Forward)
  expect(notFound).not.toHaveBeenCalled()
})

test("extra segments or non-Gridfinity prefixes with a retired slug return 404 metadata and notFound", async () => {
  for (const path of [
    ["gridfinity", "caixa", "extra"],
    ["gridfinity", "porta-pilhas", "extra"],
    ["unknown", "porta-pilhas"],
    ["opengrid", "porta-pilhas"],
    ["favoritos", "porta-pilhas"],
  ]) {
    state.locale = "pt-BR"
    expect((await generateMetadata(params(path))).title, path.join("/")).toBe("Página não encontrada · printbench")
    state.locale = "en"
    expect((await generateMetadata(params(path))).title, path.join("/")).toBe("Page not found · printbench")
    await expect(Page(params(path)), path.join("/")).rejects.toThrow("NEXT_NOT_FOUND")
  }
  expect(notFound).toHaveBeenCalledTimes(5)
})
