import { jumpToSection } from "./workbench"
import { formatMm } from "@/shared/format"
import { binPockets, limitFloorToHeight, pocketContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { splitEqual, type Axis, type Compartment, type Layout, type LayoutContext, type Path, type Rect } from "@/tools/gridfinity/core/layout"
import {
  DEFAULT_POCKET_ITEM,
  firstFittingSpot,
  placedIssues,
  shapeErrors,
  shapeOf,
  type PlacedPocket,
  type PocketItem,
  type PocketShape,
} from "@/tools/gridfinity/core/pockets"
import type { BedArea } from "@/shared/bed/bedArea"
import { certified, type Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { diagnosticText, type Translate } from "./messageText"
import { MAX_POCKETS, preflight } from "@/tools/gridfinity/core/project/preflight"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import type { PartKind } from "@/tools/gridfinity/worker/protocol"

export type ViewportMode = "select" | "dividers" | "cutouts" | "pockets" | "resize"

export interface ViewportModeAvailability {
  select: boolean
  dividers: boolean
  cutouts: boolean
  pockets: boolean
  resize: boolean
}

export function viewportModeAvailability(p: Pick<BinParams, "solid" | "vaseMode">): ViewportModeAvailability {
  return {
    select: true,
    dividers: !p.solid,
    cutouts: !p.solid,
    pockets: !p.vaseMode,
    resize: true,
  }
}

export function resolveViewportMode(mode: ViewportMode, p: Pick<BinParams, "solid" | "vaseMode">): ViewportMode {
  if ((mode === "dividers" || mode === "cutouts") && p.solid) return "select"
  if (mode === "pockets" && p.vaseMode) return "select"
  return mode
}

export const RESIZE_HINT = "Arraste uma alça para mudar a medida · Esc cancela"
export const RESIZE_HINT_HEIGHT_MM = "Arraste uma alça para mudar a medida · altura em mm: edite no painel · Esc cancela"

export function resizeModeTitle(heightInMm: boolean): string {
  return heightInMm ? "Arrastar alças para mudar a largura e a profundidade da caixa (altura em mm: no painel)" : "Arrastar alças para mudar a largura, a profundidade e a altura da caixa"
}

export function viewportModeHint(
  mode: ViewportMode,
  opts: { solid: boolean; vaseMode: boolean; pocketCount: number; canEditDividers: boolean; canEditCutouts?: boolean; heightInMm?: boolean }
): string | null {
  if (mode === "resize") return opts.heightInMm ? RESIZE_HINT_HEIGHT_MM : RESIZE_HINT
  if (mode === "select") {
    if (opts.solid || !opts.canEditDividers) return null
    return "Clique em um compartimento para editar etiqueta, concha, divisão ou bolsão · Esc fecha"
  }
  if (mode === "dividers") {
    if (opts.solid || !opts.canEditDividers) return null
    return "Clique para dividir · Shift inverte o eixo · Alt desliga o encaixe · arraste uma parede · clique nela para editar · Del remove · Ctrl+Z desfaz"
  }
  if (mode === "cutouts") {
    const canEdit = opts.canEditCutouts ?? opts.canEditDividers
    if (opts.solid || !canEdit) return null
    if (opts.vaseMode) {
      return "Clique em uma parede externa para ativar ou selecionar · clique fora para desselecionar · Del remove · Alt desliga o encaixe"
    }
    return "Clique em uma parede externa ou divisória para ativar ou selecionar · clique fora para desselecionar · Del remove · Alt desliga o encaixe"
  }
  if (opts.vaseMode) return null
  if (opts.pocketCount > 0) {
    return "Clique para editar medidas · arraste o bolsão livre para mover ou as alças para redimensionar · Esc cancela · Ctrl+Z desfaz"
  }
  return "Nenhum bolsão ainda · adicione no painel Bolsões ou clique em um compartimento no modo Selecionar"
}

export function shouldMountDividerOverlay(opts: {
  kind: PartKind
  solid: boolean
  binOver: boolean
  hasBinPreview: boolean
  valid: boolean
  dividerDragging: boolean
  mode: ViewportMode
}): boolean {
  return (
    opts.kind === "bin" &&
    !opts.solid &&
    !opts.binOver &&
    opts.hasBinPreview &&
    opts.mode === "dividers" &&
    (opts.valid || opts.dividerDragging)
  )
}

export function shouldMountCutoutOverlay(opts: {
  kind: PartKind
  solid: boolean
  binOver: boolean
  hasBinPreview: boolean
  mode: ViewportMode
}): boolean {
  return opts.kind === "bin" && !opts.solid && !opts.binOver && opts.hasBinPreview && opts.mode === "cutouts"
}

export function shouldMountResizeOverlay(opts: { kind: PartKind; hasBinPreview: boolean; mode: ViewportMode }): boolean {
  return opts.kind === "bin" && opts.hasBinPreview && opts.mode === "resize"
}

/** "none": a clean preview; clicking the active mode or Esc returns to it. */
export type PlateViewportMode = "none" | "cuts" | "resize" | "cells"

export const PLATE_RESIZE_HINT = "Arraste uma alça: as células entram ou saem do lado arrastado · Esc cancela"

export function plateResizeHint(fit: { x: boolean; y: boolean }): string {
  if (fit.x && fit.y) return "Largura e profundidade ajustadas à gaveta: mude as células no painel"
  if (fit.x) return "Arraste uma alça: as células entram ou saem do lado arrastado · largura ajustada à gaveta: no painel · Esc cancela"
  if (fit.y) return "Arraste uma alça: as células entram ou saem do lado arrastado · profundidade ajustada à gaveta: no painel · Esc cancela"
  return PLATE_RESIZE_HINT
}

const PLATE_RESIZE_SIDES = "A alça muda as células do lado arrastado; os campos do painel mudam pela direita e pelo fundo."

export function plateResizeModeTitle(opts: { fit: { x: boolean; y: boolean } }): string {
  const { x, y } = opts.fit
  if (x && y) return "Largura e profundidade ajustadas à gaveta: mude as células no painel"
  if (x) return `Arrastar alças para mudar a profundidade da base em células (largura ajustada à gaveta: no painel). ${PLATE_RESIZE_SIDES}`
  if (y) return `Arrastar alças para mudar a largura da base em células (profundidade ajustada à gaveta: no painel). ${PLATE_RESIZE_SIDES}`
  return `Arrastar alças para mudar a largura e a profundidade da base em células. ${PLATE_RESIZE_SIDES}`
}

export const RESIZE_NO_HANDLE_HINT = "Nenhuma alça visível nesta vista · use Desfazer ou o painel"

export function resizeModeHint(hint: string | null, opts: { handlesSeen: boolean; editable: boolean }): string | null {
  return !opts.handlesSeen && opts.editable ? RESIZE_NO_HANDLE_HINT : hint
}

export function plateCutsModeTitle(opts: { canCut: boolean; maskIssue?: boolean }): string {
  if (opts.maskIssue) return "Corrija as células antes de cortar"
  if (!opts.canCut) return "Ligue duas células vizinhas para cortar"
  return "Clique para criar ou remover um corte. Arraste para mover."
}

export const PLATE_CUTS_HINT = "Clique no tracejado para cortar ou na linha contínua para remover · Arraste para mover · Esc fecha"
export const PLATE_PAINT_HINT = "Clique ou arraste para desligar (−) ou ligar (+) · Esc fecha"
export const PLATE_PAINT_OVER_BUDGET_HINT = "Acima do limite de cálculo: ajuste a grade no painel"

export function plateCellsModeTitle(): string {
  return "Ligue ou desligue células da base clicando ou arrastando no 3D"
}

/** With broken cells the toolbar's alert replaces the paint hint, as in openGrid. */
export function plateViewportModeHint(
  mode: PlateViewportMode,
  opts: { fit: { x: boolean; y: boolean }; overBudget?: boolean; canCut?: boolean; maskIssue?: boolean }
): string | null {
  if (mode === "cells") return opts.overBudget ? PLATE_PAINT_OVER_BUDGET_HINT : opts.maskIssue ? null : PLATE_PAINT_HINT
  if (mode === "cuts") return opts.canCut === false ? null : PLATE_CUTS_HINT
  return mode === "resize" ? plateResizeHint(opts.fit) : null
}

/** Consolidated cuts stay drawn (passive) outside the cuts mode; a broken cell mask hides them, as in openGrid. */
export function shouldMountCutOverlay(opts: {
  kind: PartKind
  hasPlatePreview: boolean
  valid: boolean
  hasSummary: boolean
  canCut: boolean
  maskIssue: boolean
  split: boolean
  mode: PlateViewportMode
}): boolean {
  return opts.kind === "baseplate" && opts.hasPlatePreview && opts.valid && opts.hasSummary && !opts.maskIssue && ((opts.canCut && opts.mode === "cuts") || opts.split)
}

export function shouldMountPlateResizeOverlay(opts: { kind: PartKind; hasPlatePreview: boolean; mode: PlateViewportMode }): boolean {
  return opts.kind === "baseplate" && opts.hasPlatePreview && opts.mode === "resize"
}

/** Also mounted, passive, while the cells are broken (loose islands, none on), so their alerts stay on screen. */
export function shouldMountPlatePaintOverlay(opts: { kind: PartKind; hasPlatePreview: boolean; overBudget: boolean; maskIssue: boolean; mode: PlateViewportMode }): boolean {
  return opts.kind === "baseplate" && opts.hasPlatePreview && !opts.overBudget && (opts.mode === "cells" || opts.maskIssue)
}

/** Exact because the bin checks run the label texts last, only once every geometry check has passed. */
export function labelTextOnlyErrors(analysis: Analysis | null | undefined): boolean {
  if (!analysis || analysis.readiness !== "ready") return false
  const errors = analysis.diagnostics.filter((d) => d.severity === "error")
  return errors.length > 0 && errors.every((d) => d.rule === "bin.tabText")
}

/** Also when only a label text is wrong, so typing in its popover never closes the popover. */
export function shouldMountCompartmentOverlay(opts: {
  kind: PartKind
  solid: boolean
  binOver: boolean
  hasBinPreview: boolean
  valid: boolean
  labelTextOnly?: boolean
  mode: ViewportMode
}): boolean {
  return (
    opts.kind === "bin" &&
    !opts.solid &&
    !opts.binOver &&
    opts.hasBinPreview &&
    (opts.valid || !!opts.labelTextOnly) &&
    opts.mode === "select"
  )
}

export function canSplitCompartmentEqual(
  layout: Layout,
  path: Path,
  axis: Axis,
  count: number,
  ctx: LayoutContext
): boolean {
  return splitEqual(layout, path, axis, count, ctx) !== layout
}

/** Unique even beyond MAX_SAFE_INTEGER. */
export function nextFreePocketId(items: readonly Pick<PocketItem, "id">[]): string {
  const used = new Set(items.map((it) => it.id))
  let max = 0n
  for (const it of items) {
    const match = /^p(\d+)$/.exec(it.id)
    if (!match) continue
    const n = BigInt(match[1])
    if (n > max) max = n
  }
  let next = max + 1n
  while (used.has(`p${next}`)) next += 1n
  return `p${next}`
}

export const COMPARTMENT_POCKET_PROBES = 400

export const NO_ROOM_REASON = "Não há espaço para este bolsão neste compartimento."

export type CompartmentPocketPlan = { ok: true; spot: [number, number] } | { ok: false; reason: string; everywhere?: true }

/** 0.01 mm coordinates, at least 1 mm apart, nearest the centre first. */
export function* compartmentCandidates(rect: Rect, cap = COMPARTMENT_POCKET_PROBES): Generator<[number, number]> {
  const r2 = (v: number) => Math.round(v * 100) / 100 || 0
  const w = rect.x1 - rect.x0
  const h = rect.y1 - rect.y0
  const cx = r2((rect.x0 + rect.x1) / 2)
  const cy = r2((rect.y0 + rect.y1) / 2)
  if (cap < 1 || !(w > 0 && h > 0)) return
  yield [cx, cy]
  const step = Math.max(1, Math.sqrt((w * h) / Math.max(1, cap - 1)))
  const nx = Math.floor(w / 2 / step)
  const ny = Math.floor(h / 2 / step)
  const ring: [number, number][] = []
  for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) if (i || j) ring.push([r2(cx + i * step), r2(cy + j * step)])
  ring.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy))
  yield* ring.slice(0, cap - 1)
}

/** Worded about the pocket being added: it does not exist, so it never gets a pocket's name or number. */
export function planCompartmentPocket(built: BinParams, rect: Rect, shape: PocketShape, text: Translate, rotation = 0): CompartmentPocketPlan {
  if (built.vaseMode) return { ok: false, reason: "Os bolsões não estão disponíveis no modo vaso." }
  if (built.floorStyle === "lite") return { ok: false, reason: "Os bolsões não combinam com o piso leve: embaixo do piso os pés são ocos. Use o piso maciço." }
  const shapeError = shapeErrors(shape)[0]
  if (shapeError) return { ok: false, reason: text(shapeError) }
  const items = built.pocketItems ?? []
  const budget = preflight({ kind: "bin", params: { ...built, pocketItems: [...items, { ...shape, id: nextFreePocketId(items), x: 0, y: 0, rotation }] } })
  if (budget.some((i) => i.instance === "pockets")) return { ok: false, reason: `Limite de ${MAX_POCKETS.toLocaleString("pt-BR")} bolsões livres atingido.` }
  if (budget.length) return { ok: false, reason: "A peça está acima do limite de cálculo para adicionar bolsões." }
  const ctx = pocketContext(built)
  const spot = firstFittingSpot(shape, binPockets(built), ctx, compartmentCandidates(rect), rotation, rect)
  if (spot) return { ok: true, spot: [spot[0], spot[1]] }
  const centre: PlacedPocket = { shape, x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2, rotation, source: { kind: "item", id: "", index: items.length } }
  const issue = placedIssues([centre], ctx).find((i) => i.kind === "bottom" || i.kind === "itemLid")
  if (!issue) return { ok: false, reason: NO_ROOM_REASON }
  const at = (key: string) => issue.measured?.find((m) => m.key === key)?.value ?? Number.NaN
  const reason =
    issue.kind === "bottom"
      ? `O bolsão tem ${formatMm(shape.depth)} de profundidade e o fundo precisa ficar em z ≥ ${formatMm(at("bottom"))}: o piso precisa estar em pelo menos ${formatMm(at("bottom") + shape.depth)} (está em ${formatMm(ctx.surface)}).`
      : `O item do bolsão chegaria a z = ${formatMm(at("itemTop"))} e a tampa deslizante passa em z = ${formatMm(at("lid"))}: aprofunde o bolsão ou aumente a altura da caixa.`
  return { ok: false, reason, everywhere: true }
}

export interface PocketFix {
  label: string
  params: BinParams
  item: PocketItem
}

export interface PocketRefusal {
  reason: string
  fixes: readonly PocketFix[]
}

export type CompartmentPocketResult = { ok: true; params: BinParams; item: PocketItem } | { ok: false; reason: string; fixes: readonly PocketFix[] }

type PocketTemplate = PocketShape & { rotation: number }

/** No check may still be waiting: a loading font's engraving may be under the spot. */
export function addCompartmentPocket(stored: BinParams, comp: Pick<Compartment, "id" | "rect">, bedArea: BedArea, text: Translate): CompartmentPocketResult {
  const built = limitFloorToHeight(stored).params
  const template: PocketTemplate = { ...shapeOf({ ...DEFAULT_POCKET_ITEM, ...(built.pocketFills?.[comp.id] ?? {}) }), rotation: built.pocketFills?.[comp.id]?.rotation ?? DEFAULT_POCKET_ITEM.rotation }
  const res = tryAdd(stored, comp, bedArea, template, text)
  if ("item" in res) return { ok: true, ...res }
  return { ok: false, reason: res.reason, fixes: res.everywhere ? pocketFixes(stored, comp, bedArea, template, text) : [] }
}

function tryAdd(stored: BinParams, comp: Pick<Compartment, "id" | "rect">, bedArea: BedArea, template: PocketTemplate, text: Translate): { params: BinParams; item: PocketItem } | { reason: string; everywhere?: true } {
  const { rotation, ...shape } = template
  const plan = planCompartmentPocket(limitFloorToHeight(stored).params, comp.rect, shape, text, rotation)
  if (!plan.ok) return plan
  const items = stored.pocketItems ?? []
  const item: PocketItem = { ...shape, id: nextFreePocketId(items), x: plan.spot[0], y: plan.spot[1], rotation }
  const params = { ...stored, pocketItems: [...items, item] }
  const analysis = analyze({ kind: "bin", params }, bedArea, { repairs: false })
  if (certified(analysis, "preview") && analysis.readiness === "ready") return { params, item }
  const error = analysis.diagnostics.find((d) => d.severity === "error")
  // Suppress diagnostics that would name a pocket the planner did not add.
  if (error && !error.entities.some((e) => e.kind === "pocket" && e.id === item.id)) return { reason: text(diagnosticText(error)) }
  if (!error && analysis.pending[0]) return { reason: text(analysis.pending[0].reason) }
  return { reason: NO_ROOM_REASON }
}

function pocketFixes(stored: BinParams, comp: Pick<Compartment, "id" | "rect">, bedArea: BedArea, template: PocketTemplate, text: Translate): PocketFix[] {
  const items = stored.pocketItems ?? []
  const id = nextFreePocketId(items)
  const x = Math.round(((comp.rect.x0 + comp.rect.x1) / 2) * 100) / 100 || 0
  const y = Math.round(((comp.rect.y0 + comp.rect.y1) / 2) * 100) / 100 || 0
  const draft = { ...stored, pocketItems: [...items, { ...template, id, x, y }] }
  const analysis = analyze({ kind: "bin", params: draft }, bedArea)
  const mine = new Set(analysis.diagnostics.filter((d) => d.entities.some((e) => e.kind === "pocket" && e.id === id)).flatMap((d) => d.repairs ?? []))
  const fixes: PocketFix[] = []
  for (const r of analysis.repairs) {
    if (!mine.has(r.id) || r.patch.part !== "bin") continue
    const set = r.patch.set
    const edits = r.patch.edits ?? []
    let res: ReturnType<typeof tryAdd> | null = null
    if (Object.keys(set).length === 1 && typeof set.floorTop === "number" && !edits.length) {
      res = tryAdd({ ...stored, floorTop: set.floorTop }, comp, bedArea, template, text)
    } else if (!Object.keys(set).length && edits.length === 1) {
      const e = edits[0]
      if (e.kind === "pocket" && e.pocketId === id && typeof e.patch.depth === "number" && Object.keys(e.patch).length === 1) res = tryAdd(stored, comp, bedArea, { ...template, depth: e.patch.depth }, text)
    }
    if (res && "item" in res) fixes.push({ label: `${text(r.label)} e adicionar`, ...res })
  }
  return fixes
}

export function revealPocketEditor(doc: Document = document): boolean {
  const jumped = jumpToSection("sec-bin-bolsoes", doc)
  if (!jumped) return false
  const focusControl = () => {
    const control = doc.querySelector<HTMLElement>('#sec-bin-bolsoes [aria-label="Bolsões a editar"]')
    control?.focus({ preventScroll: true })
  }
  focusControl()
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(focusControl)
  }
  return true
}
