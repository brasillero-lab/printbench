import type { WallSide } from "@/tools/gridfinity/core/cutouts"
import type { ScoopStyle } from "@/tools/gridfinity/core/scoops"
import type { TabStyle } from "@/tools/gridfinity/core/tabs"

export const TAB_OPTIONS: { value: TabStyle; label: string }[] = [
  { value: "none", label: "Nenhuma" },
  { value: "full", label: "Inteira" },
  { value: "left", label: "Esq." },
  { value: "center", label: "Centro" },
  { value: "right", label: "Dir." },
]

export const SCOOP_OPTIONS: { value: ScoopStyle; label: string }[] = [
  { value: "none", label: "Nenhuma" },
  { value: "rounded", label: "Arredondada" },
  { value: "chamfered", label: "Chanfrada" },
]

export const WALL_SIDE_OPTIONS: { value: WallSide; label: string }[] = [
  { value: "front", label: "Frente" },
  { value: "back", label: "Trás" },
  { value: "left", label: "Esquerda" },
  { value: "right", label: "Direita" },
]
