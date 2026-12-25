import type { useTranslations } from "next-intl"
import { catalog, type ToolId } from "@/components/catalog"

export const systems: ToolId[] = ["gridfinity", "opengrid", "skadis", "sofa", "moveis", "letras"]
export const system = (id: ToolId) => catalog.find((s) => s.id === id)!
// Message keys under `catalog.groups`, in the order a system page lists them.
export const groups = ["essentials", "configurable", "accessories", "fitTests"] as const
export type Group = (typeof groups)[number]

export interface Piece {
  tool: ToolId
  id: PieceId
  slug: string
  group: Group
  image: string
  beta?: boolean
}
export type PieceId = (typeof catalog)[number]["parts"][number]["id"] | "chargers"

const pictures: Record<string, string> = { board: "opengrid", hook: "skadis", tray: "sofa" }
export const retiredGridfinity = ["porta-pilhas", "porta-cartoes", "porta-bits", "porta-pendrives"]

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export const pieces: Piece[] = systems.flatMap((tool): Piece[] => {
  const items = system(tool).parts.map(({ id, slug }): Piece => ({
    tool,
    id,
    slug,
    beta: id === "drawers" || id === "cables" || id === "sign" || id === "keychain",
    group: id === "kit" || id === "test" ? "fitTests" : tool === "skadis" || id === "peg" || id === "snap" ? "accessories" : "essentials",
    image: pictures[id] ? `/tools/${pictures[id]}.webp` : `/generators/${id}.webp`,
  }))
  if (tool === "gridfinity") {
    items.push({ tool, id: "chargers", slug: "porta-carregadores", beta: true, group: "configurable", image: "/generators/chargers.webp" })
  }
  return items
})

export const collections = ["favoritos", "recentes"] as const
export type Collection = (typeof collections)[number]
export type Section = ToolId | Collection | ""
export const sections: Section[] = ["", ...systems, "favoritos", "recentes"]
export const isSystem = (section: Section): section is ToolId => systems.some((id) => id === section)
// The pegboard fit is still being tested, so all of its parts are beta.
export const isBetaSystem = (tool: ToolId) => tool === "skadis"
export const isBeta = (piece: Piece) => Boolean(piece.beta) || isBetaSystem(piece.tool)
export const sectionSlug = (section: Section) =>
  section === "skadis" ? "painel" : section
export function pathOf(target: Section | Piece = "") {
  const section = sectionSlug(typeof target === "string" ? target : target.tool)
  const root = section ? `/${section}/` : "/"
  return typeof target === "string" ? root : root + target.slug + "/"
}

// Saved links from before the library: /v1/… prototype paths, /skadis/, /editores/ and ?part=<id> on a system page.
export function forwardOf(pathname: string, search: string) {
  if (/^\/editores(\/|$)/.test(pathname)) return pathOf(pieces.find((p) => p.id === "baseplate"))
  const legacy = pathname.replace(/^\/v1(?=\/|$)/, "").replace(/^\/skadis(?=\/|$)/, "/painel") || "/"
  const path = legacy.endsWith("/") ? legacy : legacy + "/"
  if (retiredGridfinity.some((slug) => path === `/gridfinity/${slug}/`)) return pathOf("gridfinity")
  const part = new URLSearchParams(search).get("part")
  const section = sections.find((id) => id && path === pathOf(id))
  const piece = section && isSystem(section) ? pieces.find((p) => p.tool === section && p.id === part) : undefined
  const target = piece ? pathOf(piece) : path
  return target === pathname && !part ? null : target
}

// Words that join a phrase, such as "nome para porta", and name no part.
const LINKING = new Set("a as o os e de da do das dos em no na para pra com um uma an and the for of in on to with".split(" "))

/** `describe` returns the piece's words in the current language: name, description, keywords, system and group. */
export function search(list: Piece[], query: string, describe: (piece: Piece) => string) {
  const all = normalize(query).split(" ")
  const said = all.filter((word) => !LINKING.has(word))
  const words = said.length ? said : all
  return list.filter((p) => {
    const text = [describe(p), p.tool].join(" ")
    const tokens = normalize(text + " " + text.replaceAll("-", "")).split(" ")
    // A plural, such as "chaveiros", also finds the singular that names the part.
    return words.every((word) => tokens.some((t) => t.startsWith(word) || (/...s$/.test(word) && t.startsWith(word.slice(0, -1)))))
  })
}

export type CatalogT = ReturnType<typeof useTranslations<"catalog">>

/** Display text for systems, parts and groups, from a `catalog` translator (hook, server or test). */
export function catalogText(t: CatalogT) {
  const systemName = (tool: ToolId) => t(`systems.${tool}.name`)
  const label = (piece: Piece) => t(`parts.${piece.id}.label`)
  const description = (piece: Piece) => t(`parts.${piece.id}.description`)
  const group = (id: Group) => t(`groups.${id}`)
  const collection = (id: Collection) => t(`collections.${id}`)
  const describe = (piece: Piece) =>
    [label(piece), description(piece), t(`parts.${piece.id}.keywords`), systemName(piece.tool), t(`systems.${piece.tool}.keywords`), group(piece.group)].join(" ")
  return { systemName, label, description, group, collection, describe }
}
