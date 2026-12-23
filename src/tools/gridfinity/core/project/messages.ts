import { formatCount } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import { PLATE_SIZE_LABELS, type PlateSizing } from "../baseplate"
import { BIN_LABELS } from "@/tools/gridfinity/core/bin"
import type { FieldRef } from "./diagnostics"
import type { PartKind } from "./part"
import { BASEPLATE_LABELS, LID_LABELS } from "./baseMessages"
import { DRAWERS_LABELS } from "./drawerRules"
import { SET_FIELDS } from "./setFields"
import { MAX_AXIS_FEET, MAX_FEET, MAX_LAYOUT_DEPTH, type PreflightIssue } from "./preflight"

const GRID_LABELS: Record<string, MessageKey> = {
  cellsX: "gridfinity.fields.grid.cellsX",
  cellsY: "gridfinity.fields.grid.cellsY",
  layout: "gridfinity.fields.grid.layout",
  offCells: "gridfinity.fields.grid.offCells",
  cutsX: "gridfinity.fields.grid.cutsX",
  cutsY: "gridfinity.fields.grid.cutsY",
}

function labelKey(f: FieldRef, sizing: PlateSizing): MessageKey | undefined {
  const key = String(f.field)
  if (f.part === "bin") return BIN_LABELS[f.field] ?? GRID_LABELS[key]
  if (f.part === "baseplate") {
    const field = f.field
    if (field === "fitWidth" || field === "fitDepth" || field === "cellsX" || field === "cellsY") return PLATE_SIZE_LABELS[sizing][field]
    return BASEPLATE_LABELS[field] ?? GRID_LABELS[key]
  }
  if (f.part === "lid") return LID_LABELS[f.field] ?? GRID_LABELS[key]
  if (f.part === "drawers") return DRAWERS_LABELS[f.field] ?? GRID_LABELS[key]
  return GRID_LABELS[key]
}

/** A field without a label shows its name. */
export function fieldLabel(f: FieldRef, sizing: PlateSizing = "grid"): Message {
  const key = labelKey(f, sizing)
  return key ? message(key) : message("gridfinity.fields.raw", { field: String(f.field) })
}

export type SetPart = keyof typeof SET_FIELDS
/** A field with a "Usar <campo> de <valor>" repair label. */
export type SetField<K extends SetPart> = (typeof SET_FIELDS)[K][number]

export function isSetField<K extends SetPart>(part: K, field: string): field is SetField<K> {
  return (SET_FIELDS[part] as readonly string[]).includes(field)
}

/** "Usar <campo> de <valor>"; `value` comes formatted, with its unit. A field without a label shows its name. */
export function setLabel(part: SetPart, field: string, value: string): Message {
  if (isSetField(part, field)) return message(`gridfinity.repairs.set.${part}.${field}` as MessageKey, { value })
  return message("gridfinity.repairs.setRaw", { field: field.toLowerCase(), value })
}

export function preflightMessage(_kind: PartKind, issue: PreflightIssue): Message {
  if (issue.instance === "grid") {
    const axes = issue.axes!.join("")
    return message(`gridfinity.project.preflight.grid.${axes === "xy" ? "xy" : axes === "x" ? "x" : "y"}`, {
      x: formatCount(issue.size![0]),
      y: formatCount(issue.size![1]),
      limit: formatCount(MAX_FEET),
      axis: formatCount(MAX_AXIS_FEET),
    })
  }
  if (issue.instance === "value") return message(issue.field === "cellsY" ? "gridfinity.project.preflight.value.cellsY" : "gridfinity.project.preflight.value.cellsX")
  if (issue.instance === "layout") return message("gridfinity.project.preflight.layout", { limit: formatCount(issue.limit ?? 0), depth: formatCount(MAX_LAYOUT_DEPTH) })
  if (issue.instance === "pockets") return message("gridfinity.project.preflight.pockets", { limit: formatCount(issue.limit ?? 0) })
  if (issue.instance === "drawers") return message("gridfinity.project.preflight.drawers", { limit: formatCount(issue.limit ?? 0) })
  return message(`gridfinity.project.preflight.${issue.instance}`)
}
