import { isSystem, pathOf, pieces, sections } from "../_library/library"

export const ORIGIN = "https://printbench.dev"
export const REPOSITORY = "https://github.com/brasillero-lab/printbench"
export const SUPPORT = "https://buymeacoffee.com/brasillero"

export const infoPages = ["sobre", "contato", "aviso-legal"] as const
export type InfoPageId = (typeof infoPages)[number]
export const infoPath = (id: InfoPageId) => `/${id}/`

// Every page worth indexing. Favorites and recents are left out: they only list what this browser saved.
export const publicPaths = [
  ...sections.filter((section) => !section || isSystem(section)).map(pathOf),
  ...pieces.map(pathOf),
  ...infoPages.map(infoPath),
]

export const markdownPath = (path: string) => `/md${path}`

/** Metadata `alternates` of a public page: its address, the same in every language, and its Markdown version. */
export const alternates = (path: string) => ({ canonical: path, types: { "text/markdown": markdownPath(path) } })

/** Whether an `Accept` header names Markdown and ranks it at least as high as HTML. Browsers never name it. */
export function prefersMarkdown(accept: string | null) {
  const quality = new Map(
    (accept ?? "").toLowerCase().split(",").map((range) => {
      const [type, ...params] = range.split(";").map((part) => part.trim())
      const q = params.find((param) => param.startsWith("q="))
      return [type, q ? Number(q.slice(2)) : 1]
    })
  )
  const markdown = quality.get("text/markdown") ?? 0
  return markdown > 0 && markdown >= (quality.get("text/html") ?? 0)
}
