import { formatCount } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { normalizeOffCells, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"

export interface PruneReport {
  next: BaseplateParams
  droppedCuts: number
  droppedOffCells: number
}

export function pruneCutsWithReport(p: BaseplateParams): PruneReport {
  const keep = (cuts: number[], n: number) => cuts.filter((k) => k >= 1 && k <= n - 1)
  const cutsX = keep(p.cutsX, p.cellsX)
  const cutsY = keep(p.cutsY, p.cellsY)
  const droppedCuts = p.cutsX.length - cutsX.length + (p.cutsY.length - cutsY.length)
  const splitMode = p.splitMode === "manual" && cutsX.length === 0 && cutsY.length === 0 ? "off" : p.splitMode
  const next = normalizeOffCells(
    droppedCuts === 0 && splitMode === p.splitMode ? p : { ...p, splitMode, cutsX, cutsY }
  )
  const droppedOffCells = Math.max(0, p.offCells.length - next.offCells.length)
  return { next, droppedCuts, droppedOffCells }
}

export function formatPruneNotice(droppedCuts: number, droppedOffCells: number): Message | null {
  const cuts = { cuts: droppedCuts, cutsText: formatCount(droppedCuts) }
  const cells = { cells: droppedOffCells, cellsText: formatCount(droppedOffCells) }
  if (droppedCuts > 0 && droppedOffCells > 0) return message("gridfinity.ui.prune.both", { ...cuts, ...cells })
  if (droppedCuts > 0) return message("gridfinity.ui.prune.cuts", cuts)
  if (droppedOffCells > 0) return message("gridfinity.ui.prune.cells", cells)
  return null
}

export type PruneNoticeOrigin = "panel" | "viewport"

export type PruneNoticeState =
  | { phase: "pending"; from: BaseplateParams; target: BaseplateParams; text: Message; origin?: PruneNoticeOrigin }
  | { phase: "active"; params: BaseplateParams; text: Message; origin?: PruneNoticeOrigin }

/** Shown only while the exact emitted params object is present: undo, redo or any replacement clears it. */
export function reconcilePruneNotice(notice: PruneNoticeState | null, params: BaseplateParams): PruneNoticeState | null {
  if (!notice) return null
  if (notice.phase === "pending") {
    if (params === notice.from) return notice
    return params === notice.target ? { phase: "active", params, text: notice.text, origin: notice.origin } : null
  }
  return params === notice.params ? notice : null
}

export function activePruneNotice(notice: PruneNoticeState | null, params: BaseplateParams, origin: PruneNoticeOrigin): Message | null {
  const resolved = reconcilePruneNotice(notice, params)
  return resolved?.phase === "active" && (resolved.origin ?? "panel") === origin ? resolved.text : null
}

export function panelResize(from: BaseplateParams, apply: (p: BaseplateParams) => BaseplateParams, notify: (notice: PruneNoticeState | null) => void) {
  const { next, droppedCuts, droppedOffCells } = pruneCutsWithReport(apply(from))
  const text = formatPruneNotice(droppedCuts, droppedOffCells)
  notify(text ? { phase: "pending", from, target: next, text, origin: "panel" } : null)
  return (p: BaseplateParams) => p === from ? next : pruneCutsWithReport(apply(p)).next
}
