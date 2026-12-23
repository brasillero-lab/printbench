import { bodyHeight, type BinParams } from "@/tools/gridfinity/core/bin"
import { message, type Message } from "@/shared/message"
import type { StoredPart } from "./part"

const size = (cells: number) => String(+cells.toFixed(3))

function heightLabel(p: BinParams): string {
  if (p.heightMode === "units") return String(p.heightUnits)
  return `${+bodyHeight(p).toFixed(2)}mm`
}

export function partName(part: StoredPart): string {
  return shortPartName(part).replace(/^(Caixa|Base|Tampa|Gaveteiro) /, "$1 Gridfinity ")
}

export function shortPartName(part: StoredPart): string {
  if (part.kind === "bin") {
    const { cellsX, cellsY } = part.params
    return `Caixa ${size(cellsX)}×${size(cellsY)}×${heightLabel(part.params)}`
  }
  if (part.kind === "drawers") {
    const { cellsX, cellsY, columns, rows } = part.params
    return `Gaveteiro ${size(cellsX)}×${size(cellsY)}, ${columns * rows.length} gavetas`
  }
  if (part.kind === "lid") {
    const { cellsX, cellsY, top } = part.params
    return `Tampa ${size(cellsX)}×${size(cellsY)}${top === "flat" ? " plana" : ""}`
  }
  const { cellsX, cellsY, style } = part.params
  return `Base ${cellsX}×${cellsY}${style === "weighted" ? " com piso" : ""}`
}

/** The short name to show: the same words as shortPartName (the saved default name), in the current language. */
export function partLabel(part: StoredPart): Message {
  if (part.kind === "bin") {
    const { cellsX, cellsY } = part.params
    return message("gridfinity.naming.bin", { x: size(cellsX), y: size(cellsY), height: heightLabel(part.params) })
  }
  if (part.kind === "drawers") {
    const { cellsX, cellsY, columns, rows } = part.params
    return message("gridfinity.naming.drawers", { x: size(cellsX), y: size(cellsY), count: String(columns * rows.length) })
  }
  if (part.kind === "lid") {
    const { cellsX, cellsY, top } = part.params
    return message(top === "flat" ? "gridfinity.naming.lidFlat" : "gridfinity.naming.lid", { x: size(cellsX), y: size(cellsY) })
  }
  const { cellsX, cellsY, style } = part.params
  return message(style === "weighted" ? "gridfinity.naming.baseplateWeighted" : "gridfinity.naming.baseplate", { x: String(cellsX), y: String(cellsY) })
}

export function fileBase(part: StoredPart): string {
  if (part.kind === "bin") {
    const { cellsX, cellsY, vaseMode } = part.params
    return `bin-${vaseMode ? "vase-" : ""}${size(cellsX)}x${size(cellsY)}x${heightLabel(part.params)}`
  }
  if (part.kind === "drawers") {
    const { cellsX, cellsY, columns, rows } = part.params
    return `drawers-${size(cellsX)}x${size(cellsY)}-${columns}x${rows.length}`
  }
  if (part.kind === "lid") {
    const { cellsX, cellsY, top } = part.params
    return `lid-${top === "flat" ? "flat-" : ""}${size(cellsX)}x${size(cellsY)}`
  }
  const { cellsX, cellsY, style } = part.params
  return `baseplate-${style === "weighted" ? "weighted-" : ""}${cellsX}x${cellsY}`
}
