import { historySlot, legacyLocalDraft } from "@/shared/ui/useHistory"
import { DEFAULT_STATE, PART_KINDS, type BoardParams, type OpenGridState, type PartKind } from "../core/params"

export const OPENGRID_STORAGE_KEY = "printbench:opengrid"

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null)
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
const bool = (v: unknown): v is boolean => typeof v === "boolean"

function decodeOffCells(v: unknown): [number, number][] | undefined {
  if (!Array.isArray(v)) return undefined
  const seen = new Set<string>()
  const pairs: [number, number][] = []
  for (const item of v) {
    if (Array.isArray(item) && item.length === 2 && Number.isInteger(item[0]) && Number.isInteger(item[1])) {
      const key = `${item[0]},${item[1]}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push([item[0], item[1]])
    }
  }
  pairs.sort((a, b) => a[1] - b[1] || a[0] - b[0])
  return pairs.length ? pairs : undefined
}

function decodeCuts(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined
  const set = new Set<number>()
  for (const item of v) {
    if (typeof item === "number" && Number.isInteger(item)) set.add(item)
  }
  const sorted = [...set].sort((a, b) => a - b)
  return sorted.length ? sorted : undefined
}

function decodeBoard(v: unknown): BoardParams | null {
  const b = record(v)
  if (!b || b.kind !== "board") return null
  if (b.variant !== "full" && b.variant !== "lite") return null
  if (b.screws !== "cantos" && b.screws !== "todos" && b.screws !== "nenhum") return null
  if (!finite(b.columns) || !finite(b.rows) || !bool(b.cornerChamfers) || !bool(b.connectorSlots)) return null
  const offCells = decodeOffCells(b.offCells)
  const cutsX = decodeCuts(b.cutsX)
  const cutsY = decodeCuts(b.cutsY)
  return {
    kind: "board",
    variant: b.variant,
    columns: b.columns,
    rows: b.rows,
    cornerChamfers: b.cornerChamfers,
    connectorSlots: b.connectorSlots,
    screws: b.screws,
    ...(offCells ? { offCells } : {}),
    ...(b.autoSplit === true ? { autoSplit: true } : {}),
    ...(b.splitPrefer === "equal" || b.splitPrefer === "full" ? { splitPrefer: b.splitPrefer } : {}),
    ...(cutsX ? { cutsX } : {}),
    ...(cutsY ? { cutsY } : {}),
    ...(b.includePegs === false ? { includePegs: false } : {}),
  }
}

function decodeSnap(v: unknown): OpenGridState["snap"] {
  const s = record(v)
  return s && finite(s.clearance) ? { clearance: s.clearance } : DEFAULT_STATE.snap
}

function decodePeg(v: unknown): OpenGridState["peg"] {
  const p = record(v)
  return p && finite(p.count) && finite(p.offset) ? { count: p.count, offset: p.offset } : DEFAULT_STATE.peg
}

function decodeKit(v: unknown): OpenGridState["kit"] {
  const k = record(v)
  if (!k) return DEFAULT_STATE.kit
  return {
    boards: bool(k.boards) ? k.boards : DEFAULT_STATE.kit.boards,
    snaps: bool(k.snaps) ? k.snaps : DEFAULT_STATE.kit.snaps,
    peg: bool(k.peg) ? k.peg : DEFAULT_STATE.kit.peg,
  }
}

const isPart = (v: unknown): v is PartKind => PART_KINDS.includes(v as PartKind)

/**
 * Anything unreadable falls back to the defaults (an unreadable snap or peg section, to that section's); values out
 * of range load as saved and validation refuses them.
 */
export function decodeOpenGridState(raw: string | null): OpenGridState {
  if (!raw) return DEFAULT_STATE
  try {
    const parsed = record(JSON.parse(raw))
    if (!parsed || parsed.v !== 0 || !isPart(parsed.part)) return DEFAULT_STATE
    const board = decodeBoard(parsed.board)
    return board
      ? { part: parsed.part, board, snap: decodeSnap(parsed.snap), peg: decodePeg(parsed.peg), kit: decodeKit(parsed.kit) }
      : DEFAULT_STATE
  } catch {
    return DEFAULT_STATE
  }
}

export function encodeOpenGridState(state: OpenGridState): string {
  return JSON.stringify({ v: 0, part: state.part, board: state.board, snap: state.snap, peg: state.peg, kit: state.kit })
}

// This tab's draft; the localStorage key of older builds is offered once.
export const openGridSession = historySlot<OpenGridState>({
  key: "printbench:rascunho:opengrid",
  encode: encodeOpenGridState,
  decode: decodeOpenGridState,
  legacy: legacyLocalDraft(OPENGRID_STORAGE_KEY, decodeOpenGridState),
})
