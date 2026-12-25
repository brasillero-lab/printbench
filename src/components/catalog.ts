export interface CatalogEntry {
  readonly id: string
  readonly parts: readonly { readonly id: string; readonly slug: string }[]
}

// Names live in the `catalog` messages; slugs stay fixed in every language because saved links use them.
export const catalog = [
  {
    id: "gridfinity",
    parts: [
      { id: "bin", slug: "caixa" },
      { id: "baseplate", slug: "base" },
      { id: "lid", slug: "tampa" },
      { id: "drawers", slug: "gaveteiro" },
    ],
  },
  {
    id: "sofa",
    parts: [
      { id: "tray", slug: "bandeja" },
      { id: "chain", slug: "aba-articulada" },
    ],
  },
  {
    id: "opengrid",
    parts: [
      { id: "board", slug: "placa" },
      { id: "snap", slug: "snap" },
      { id: "peg", slug: "pino-de-borda" },
      { id: "kit", slug: "teste-de-encaixe" },
    ],
  },
  {
    id: "skadis",
    parts: [
      { id: "hook", slug: "gancho" },
      { id: "cup", slug: "pote" },
      { id: "shelf", slug: "prateleira" },
      { id: "test", slug: "corpo-de-prova" },
    ],
  },
  {
    id: "moveis",
    parts: [
      { id: "pull", slug: "puxador-de-alca" },
      { id: "cables", slug: "porta-cabos" },
    ],
  },
  {
    id: "letras",
    parts: [
      { id: "sign", slug: "letreiro" },
      { id: "keychain", slug: "chaveiro" },
    ],
  },
] as const satisfies readonly CatalogEntry[]

export type ToolId = (typeof catalog)[number]["id"]

export const catalogPartIds = (toolId: ToolId) => catalog.find((item) => item.id === toolId)!.parts.map((part) => part.id)
