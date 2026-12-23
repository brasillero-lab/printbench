import type { Locale } from "next-intl"
import { getTranslations } from "next-intl/server"
import { catalogText, isSystem, pathOf, pieces, sections, systems, type Piece } from "../_library/library"
import { introText } from "../_library/SystemIntro"
import { infoSections } from "./info"
import { infoPages, infoPath, ORIGIN } from "./site"

const link = (text: string, href: string) => `[${text}](${href.startsWith("/") ? ORIGIN + href : href})`
const isBeta = (piece: Piece) => piece.beta || piece.tool === "skadis"

/** The Markdown version of a public page, or null when the path isn't one. The home's is also `llms.txt`. */
export async function pageMarkdown(path: string, locale: Locale): Promise<string | null> {
  const t = await getTranslations({ locale, namespace: "site" })
  const library = await getTranslations({ locale, namespace: "app.library" })
  const { systemName, label, description } = catalogText(await getTranslations({ locale, namespace: "catalog" }))
  const item = (piece: Piece) => `- ${link(label(piece), pathOf(piece))}: ${description(piece)}${isBeta(piece) ? " (beta)" : ""}`
  const document = (blocks: string[]) => blocks.join("\n\n") + "\n"

  if (path === "/") {
    return document([
      "# printbench",
      `> ${t("description.home")}`,
      ...systems.flatMap((id) => [
        `## ${systemName(id)}`,
        [`- ${link(systemName(id), pathOf(id))}: ${library(`subtitle.${id}`)}`, ...pieces.filter((piece) => piece.tool === id).map(item)].join("\n"),
      ]),
      "## printbench",
      infoPages.map((id) => `- ${link(t(`pages.${id}.title`), infoPath(id))}: ${t(`pages.${id}.lead`)}`).join("\n"),
      `## ${t("markdown.agents")}`,
      t("markdown.agentsBody"),
    ])
  }
  const section = sections.find((id) => id && isSystem(id) && pathOf(id) === path)
  if (section && isSystem(section)) {
    const intro = introText(await getTranslations({ locale, namespace: "app.intro" }), section)
    return document([`# ${systemName(section)}`, library(`subtitle.${section}`), intro, pieces.filter((piece) => piece.tool === section).map(item).join("\n")])
  }
  const piece = pieces.find((p) => pathOf(p) === path)
  if (piece) {
    return document([
      `# ${label(piece)} · ${systemName(piece.tool)}`,
      `${description(piece)}.`,
      ...(isBeta(piece) ? [t("markdown.beta")] : []),
      t("markdown.open", { url: ORIGIN + path }),
      link(systemName(piece.tool), pathOf(piece.tool)),
    ])
  }
  const info = infoPages.find((id) => infoPath(id) === path)
  if (!info) return null
  return document([
    `# ${t(`pages.${info}.title`)}`,
    t(`pages.${info}.lead`),
    ...infoSections[info].flatMap(({ key, href }) => [`## ${t(`sections.${key}.heading`)}`, t(`sections.${key}.body`), link(t(`sections.${key}.link`), href)]),
  ])
}
