import { formatCount, formatMm, formatNumber } from "@/shared/format"
import { PLATE_SIZE_LABELS, type PlateSizing } from "../baseplate"
import { BIN_FIELD_LABELS, VASE_FIELD_LABELS, type BinParams } from "@/tools/gridfinity/core/bin"
import type { FieldRef, Message } from "./diagnostics"
import type { PartKind } from "./part"
import { BASEPLATE_LABELS, LID_LABELS, formatBaseMessage } from "./baseMessages"
import { DRAWERS_LABELS } from "./drawerRules"
import { MAX_AXIS_FEET, MAX_FEET, MAX_LAYOUT_DEPTH, type PreflightIssue } from "./preflight"

const BIN_LABELS: Partial<Record<keyof BinParams, string>> = {
  ...BIN_FIELD_LABELS,
  ...VASE_FIELD_LABELS,
  cellsX: "Largura",
  cellsY: "Profundidade",
  vaseMode: "Modo vaso",
  vaseSlit: "Fenda",
  vaseInserts: "Pés",
  vasePinch: "Lip reforçado",
  solid: "Sólido",
  floorStyle: "Piso",
  wallModes: "Modo das divisórias",
  tall: "Divisórias altas",
  dividerCutouts: "Recortes nas divisórias",
  wallCutouts: "Recortes",
  thumbscrew: "Thumbscrew",
  slidingLid: "Tampa deslizante",
  pocketFills: "Bolsões",
  pocketItems: "Bolsões",
  floorFillet: "Fundo arredondado",
  magnetDepth: "Prof. do ímã",
  screwDepth: "Prof. do parafuso",
  layout: "Divisórias",
}
const GRID_LABELS: Record<string, string> = { cellsX: "Largura", cellsY: "Profundidade", layout: "Divisórias", offCells: "Contorno", cutsX: "Cortes", cutsY: "Cortes" }

export function fieldLabel(f: FieldRef, sizing: PlateSizing = "grid"): string {
  const key = String(f.field)
  if (f.part === "bin") return BIN_LABELS[f.field as keyof BinParams] ?? GRID_LABELS[key] ?? key
  if (f.part === "baseplate") {
    const field = f.field
    if (field === "fitWidth" || field === "fitDepth" || field === "cellsX" || field === "cellsY") return PLATE_SIZE_LABELS[sizing][field]
    return BASEPLATE_LABELS[field] ?? GRID_LABELS[key] ?? key
  }
  if (f.part === "lid") return LID_LABELS[f.field] ?? GRID_LABELS[key] ?? key
  if (f.part === "drawers") return DRAWERS_LABELS[f.field] ?? GRID_LABELS[key] ?? key
  return GRID_LABELS[key] ?? key
}

const AXIS = { x: "a largura", y: "a profundidade" } as const

export function formatMessage(m: Message): string {
  const v = m.values ?? {}
  switch (m.key) {
    case "text":
      return String(v.text ?? "")
    case "project.preflight.grid": {
      const axes = String(v.axes ?? "")
        .split(",")
        .filter(Boolean)
        .map((a) => AXIS[a as "x" | "y"])
      return `A grade ${formatCount(Number(v.x))} × ${formatCount(Number(v.y))} excede a capacidade de cálculo (até ${formatCount(Number(v.limit))} pés, ${formatCount(Number(v.axis))} por eixo). Reduza ${axes.join(" e ")}.`
    }
    case "project.preflight.value":
      return `Valor inválido: ${String(v.label).toLowerCase()}.`
    case "project.preflight.layout":
      return `As divisórias excedem a capacidade de cálculo (até ${formatCount(Number(v.limit))} partes, ${formatCount(Number(v.depth))} níveis).`
    case "project.preflight.pockets":
      return `Os bolsões excedem a capacidade de cálculo (até ${formatCount(Number(v.limit))} por grade).`
    case "project.preflight.outline":
      return "O contorno lista mais células do que a grade tem."
    case "project.preflight.cuts":
      return "Há mais cortes do que linhas entre as células."
    case "project.preflight.drawers":
      return `O gaveteiro excede a capacidade de cálculo (até ${formatCount(Number(v.limit))} gavetas por coluna e colunas).`
    case "project.internal":
      return `Não foi possível verificar esta peça (regra ${String(v.rule)}). A exportação fica bloqueada até a verificação passar.`
    case "pending.font":
      return "Carregando a fonte…"
    case "availability.vase":
      return `Inativo no modo vaso${v.detail ? `: ${String(v.detail)}` : "."}`
    case "availability.solid":
      return `Inativo no modo sólido${v.detail ? `: ${String(v.detail)}` : "."}`
    case "availability.vaseUnavailable":
      return `Indisponível no modo vaso${v.detail ? `: ${String(v.detail)}` : "."}`
    case "repair.vaseOff":
      return "Desativar modo vaso"
    case "repair.value":
      return `Usar ${String(v.label).toLowerCase()} de ${v.unit === "mm" ? formatMm(Number(v.value), 3) : formatNumber(Number(v.value), 3)}`
    case "repair.off":
      return `Desligar ${String(v.label).toLowerCase()}`
    case "repair.fixed":
      return "Tornar as divisórias fixas"
    case "repair.slitFine":
      return "Usar a fenda fina"
    case "repair.keepCutout":
      return `Deixar só o recorte da parede ${String(v.side)}`
    default:
      return formatBaseMessage(m) ?? m.key
  }
}

export function preflightMessage(kind: PartKind, issue: PreflightIssue): Message {
  const values: Record<string, string | number> =
    issue.instance === "grid"
      ? { x: issue.size![0], y: issue.size![1], axes: issue.axes!.join(","), limit: MAX_FEET, axis: MAX_AXIS_FEET }
      : issue.instance === "value"
        ? { label: fieldLabel({ part: kind, field: issue.field } as FieldRef) }
        : { limit: issue.limit ?? 0, depth: MAX_LAYOUT_DEPTH }
  return { key: `project.preflight.${issue.instance}`, values }
}
