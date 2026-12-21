export interface CatalogEntry {
  readonly id: string
  readonly shortName: string
  readonly parts: readonly { readonly id: string; readonly label: string }[]
}

export const catalog = [
  {
    id: "gridfinity",
    shortName: "Gridfinity",
    parts: [
      { id: "bin", label: "Caixa" },
      { id: "baseplate", label: "Base" },
      { id: "lid", label: "Tampa" },
      { id: "drawers", label: "Gaveteiro" },
    ],
  },
  {
    id: "sofa",
    shortName: "Braço de sofá",
    parts: [
      { id: "tray", label: "Bandeja" },
      { id: "chain", label: "Aba articulada" },
    ],
  },
  {
    id: "opengrid",
    shortName: "openGrid",
    parts: [
      { id: "board", label: "Placa" },
      { id: "snap", label: "Snap" },
      { id: "peg", label: "Pino de borda" },
      { id: "kit", label: "Teste de encaixe" },
    ],
  },
  {
    id: "skadis",
    shortName: "SKÅDIS",
    parts: [
      { id: "hook", label: "Gancho" },
      { id: "cup", label: "Pote" },
      { id: "shelf", label: "Prateleira" },
      { id: "test", label: "Corpo de prova" },
    ],
  },
  {
    id: "moveis",
    shortName: "Móveis",
    parts: [{ id: "pull", label: "Puxador de alça" }],
  },
] as const satisfies readonly CatalogEntry[]

export type ToolId = (typeof catalog)[number]["id"]

export const catalogPartIds = (toolId: ToolId) => catalog.find((item) => item.id === toolId)!.parts.map((part) => part.id)
