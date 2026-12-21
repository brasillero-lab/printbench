import { formatMm } from "@/shared/format"
import { PATTERN_FILLS, PATTERN_STYLES, type PatternFill, type PatternStyle } from "@/shared/geometry/pattern"

import {
  DEFAULT_FLOOR_PATTERN_BORDER,
  DEFAULT_FLOOR_PATTERN_SIZE,
  DEFAULT_MIN_WALL,
  DEFAULT_PATTERN_STRENGTH,
  DEFAULT_WALL_PATTERN_BORDER,
  DEFAULT_WALL_PATTERN_SIZE,
  MIN_PATTERN_HOLE,
} from "./conventions"
import type { WallSide } from "./cutouts"

export interface WallPattern {
  enabled: boolean
  style: PatternStyle
  /** mm: hex across flats, square side (a diamond on the wall), slot width. */
  size: number
  /** mm between holes. */
  strength: number
  /** mm to the band's edges and to every feature on the wall. */
  border: number
  sides: Record<WallSide, boolean>
  dividers: boolean
}

export interface FloorPattern {
  enabled: boolean
  style: PatternStyle
  size: number
  strength: number
  /** mm inside each foot's bottom face and from every feature on the floor. */
  border: number
  fill: PatternFill
  /** Degrees. */
  rotation: number
}

export const DEFAULT_WALL_PATTERN: WallPattern = {
  enabled: false,
  style: "hex",
  size: DEFAULT_WALL_PATTERN_SIZE,
  strength: DEFAULT_PATTERN_STRENGTH,
  border: DEFAULT_WALL_PATTERN_BORDER,
  sides: { front: true, back: true, left: true, right: true },
  dividers: false,
}

export const DEFAULT_FLOOR_PATTERN: FloorPattern = {
  enabled: false,
  style: "hex",
  size: DEFAULT_FLOOR_PATTERN_SIZE,
  strength: DEFAULT_PATTERN_STRENGTH,
  border: DEFAULT_FLOOR_PATTERN_BORDER,
  fill: "crop",
  rotation: 0,
}

export const WALL_PATTERN_STYLE_LABELS: Record<PatternStyle, string> = { hex: "Hexágonos", square: "Losangos", slot: "Fendas" }
export const FLOOR_PATTERN_STYLE_LABELS: Record<PatternStyle, string> = { hex: "Hexágonos", square: "Quadrados", slot: "Fendas" }

export function patternValueErrors(what: "paredes" | "fundo", p: WallPattern | FloorPattern): string[] {
  const out: string[] = []
  const where = what === "paredes" ? "nas paredes" : "no fundo"
  if (!PATTERN_STYLES.includes(p.style)) out.push(`Estilo de furo inválido ${where}.`)
  if ("fill" in p && !PATTERN_FILLS.includes(p.fill)) out.push("Preenchimento do fundo inválido.")
  if (!(Number.isFinite(p.size) && p.size >= MIN_PATTERN_HOLE)) {
    out.push(`O furo ${where} (${mm(p.size)}) é menor que o mínimo de ${mm(MIN_PATTERN_HOLE)} (quatro linhas de extrusão): com bico de 0,4 um furo assim não sai limpo.`)
  }
  if (!Number.isFinite(p.strength) || p.strength < DEFAULT_MIN_WALL) {
    out.push(`A parede entre os furos ${where} (${mm(p.strength)}) é mais fina que a parede mínima (${mm(DEFAULT_MIN_WALL)}, duas linhas de extrusão).`)
  }
  if (!Number.isFinite(p.border) || p.border < DEFAULT_MIN_WALL) {
    out.push(`A margem dos furos ${where} (${mm(p.border)}) é mais fina que a parede mínima (${mm(DEFAULT_MIN_WALL)}).`)
  }
  if ("rotation" in p && !Number.isFinite(p.rotation)) out.push("Rotação do padrão do fundo inválida.")
  return out
}

const mm = (v: number) => (Number.isFinite(v) ? formatMm(v) : String(v))
