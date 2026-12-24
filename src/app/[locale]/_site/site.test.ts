import { expect, test } from "vitest"
import { prefersMarkdown, publicPaths } from "./site"

test("the public pages are the home, the systems, the parts and the site pages", () => {
  expect(publicPaths).toHaveLength(29)
  for (const path of ["/", "/painel/", "/gridfinity/porta-carregadores/", "/sobre/", "/contato/", "/aviso-legal/"]) expect(publicPaths).toContain(path)
  expect(publicPaths).not.toContain("/favoritos/")
  expect(publicPaths).not.toContain("/recentes/")
})

test("Markdown is served only to a request that names it and doesn't prefer HTML", () => {
  expect(prefersMarkdown("text/markdown")).toBe(true)
  expect(prefersMarkdown("text/markdown, text/html, */*")).toBe(true)
  expect(prefersMarkdown("text/html;q=0.8, Text/Markdown; charset=utf-8; q=0.9")).toBe(true)
  expect(prefersMarkdown("text/html, text/markdown;q=0.5")).toBe(false)
  expect(prefersMarkdown("text/markdown;q=0")).toBe(false)
  expect(prefersMarkdown("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")).toBe(false)
  expect(prefersMarkdown("*/*")).toBe(false)
  expect(prefersMarkdown(null)).toBe(false)
})
