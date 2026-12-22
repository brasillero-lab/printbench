import { catalog, type ToolId } from "@/components/catalog"

export const systems: ToolId[] = ["gridfinity", "opengrid", "skadis", "sofa", "moveis"]
export const system = (id: ToolId) => catalog.find((s) => s.id === id)!
export function systemName(id: ToolId) {
  return id === "skadis" ? "Painel perfurado" : system(id).shortName
}
export const groups = ["Essenciais", "Modelos configuráveis", "Acessórios", "Testes de encaixe"] as const

export interface Piece {
  tool: ToolId
  id: string
  label: string
  slug: string
  description: string
  group: (typeof groups)[number]
  image: string
  keywords: string
  beta?: boolean
}

const pictures: Record<string, string> = { board: "opengrid", hook: "skadis", tray: "sofa" }
const details: Record<string, string> = {
  pull: "Alça para gaveta com dois parafusos",
  bin: "Caixa com divisórias e etiquetas",
  baseplate: "Grade sob medida para a gaveta",
  lid: "Tampa lisa ou empilhável",
  drawers: "Gavetas com trilhos e puxadores",
  board: "Placa de parede Full ou Lite",
  snap: "Encaixe para prender acessórios à placa",
  peg: "Pinos para unir duas placas",
  kit: "Placas, pino e quatro snaps de teste",
  hook: "Gancho para um rasgo do painel",
  cup: "Pote para canetas e ferramentas",
  shelf: "Prateleira com borda opcional",
  test: "Amostra para conferir a folga do encaixe",
  tray: "Bandeja com recortes para copos",
  chain: "Aba que acompanha o braço do sofá",
}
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
  const items = system(tool).parts.map(({ id, label }): Piece => ({
    tool,
    id,
    label,
    slug: normalize(label).replaceAll(" ", "-"),
    description: details[id],
    beta: id === "drawers",
    group: id === "kit" || id === "test" ? groups[3] : tool === "skadis" || id === "peg" || id === "snap" ? groups[2] : groups[0],
    image: pictures[id] ? `/tools/${pictures[id]}.webp` : `/generators/${id}.webp`,
    keywords: [
      tool === "moveis" ? "abrir gaveta porta armário trocar puxador parafuso inserto" : tool === "gridfinity" ? "organizar gavetas" : tool === "sofa" ? "equipar o sofá" : "montar um painel",
      id === "baseplate" ? "baseplate grade" : id === "bin" ? "bin organizador" : "",
    ].join(" "),
  }))
  if (tool === "gridfinity") {
    items.push({
      tool,
      id: "chargers",
      label: "Porta-carregadores",
      slug: "porta-carregadores",
      description: "Encaixes para fontes e plugues por célula",
      keywords: "tomada pinos carregador celular guardar fonte Brasil 10A 20A Europa Europlug EUA Canadá Japão",
      group: groups[1],
      image: "/generators/chargers.webp",
      beta: true,
    })
  }
  return items
})

export const collections = { favoritos: "Favoritos", recentes: "Recentes" }
export type Collection = keyof typeof collections
export type Section = ToolId | Collection | ""
export const sections: Section[] = ["", ...systems, "favoritos", "recentes"]
export const isSystem = (section: Section): section is ToolId => systems.some((id) => id === section)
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

export function search(list: Piece[], query: string) {
  const words = normalize(query).split(" ")
  return list.filter((p) => {
    const text = [p.label, p.description, p.keywords, systemName(p.tool), p.tool, p.group].join(" ")
    const tokens = normalize(text + " " + text.replaceAll("-", "")).split(" ")
    return words.every((word) => tokens.some((t) => t.startsWith(word)))
  })
}
