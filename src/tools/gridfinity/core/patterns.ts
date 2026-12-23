import { formatMm } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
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

export const WALL_PATTERN_STYLE_LABELS: Record<PatternStyle, MessageKey> = {
  hex: "gridfinity.options.pattern.wall.hex",
  square: "gridfinity.options.pattern.wall.square",
  slot: "gridfinity.options.pattern.wall.slot",
}
export const FLOOR_PATTERN_STYLE_LABELS: Record<PatternStyle, MessageKey> = {
  hex: "gridfinity.options.pattern.floor.hex",
  square: "gridfinity.options.pattern.floor.square",
  slot: "gridfinity.options.pattern.floor.slot",
}

export function patternValueErrors(what: "paredes" | "fundo", p: WallPattern | FloorPattern): Message[] {
  const out: Message[] = []
  const where = what === "paredes" ? "walls" : "floor"
  const at = (check: string, values?: Record<string, string>) => message(`gridfinity.rules.bin.pattern.${check}.${where}` as MessageKey, values)
  if (!PATTERN_STYLES.includes(p.style)) out.push(at("style"))
  if ("fill" in p && !PATTERN_FILLS.includes(p.fill)) out.push(message("gridfinity.rules.bin.pattern.fill"))
  if (!(Number.isFinite(p.size) && p.size >= MIN_PATTERN_HOLE)) {
    out.push(at("size", { size: mm(p.size), min: mm(MIN_PATTERN_HOLE) }))
  }
  if (!Number.isFinite(p.strength) || p.strength < DEFAULT_MIN_WALL) {
    out.push(at("strength", { strength: mm(p.strength), min: mm(DEFAULT_MIN_WALL) }))
  }
  if (!Number.isFinite(p.border) || p.border < DEFAULT_MIN_WALL) {
    out.push(at("border", { border: mm(p.border), min: mm(DEFAULT_MIN_WALL) }))
  }
  if ("rotation" in p && !Number.isFinite(p.rotation)) out.push(message("gridfinity.rules.bin.pattern.rotation"))
  return out
}

const mm = (v: number) => (Number.isFinite(v) ? formatMm(v) : String(v))
