import { useFormatter, useTranslations } from "next-intl"
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ArrowDown01Icon, BicepsFlexedIcon, CheckmarkBadge02Icon, Grid2X2Icon, Scissor01Icon, SparklesIcon, StarIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useOpenPart, useRoutePart } from "@/shared/ui/editorRoute"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { CellMaskGrid } from "@/shared/ui/CellMaskGrid"
import { CutOverlayLayer } from "@/shared/ui/CutOverlayLayer"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import type { MeshData } from "@/shared/geometry/stl"
import { useBedArea } from "@/shared/bed/useBedArea"
import type { SplitPrefer } from "@/shared/grid/split"
import type { Trace } from "@/shared/timing/previewTimer"
import { ExportProgressRow, useExportRunner } from "@/shared/ui/useExportRunner"
import { useHistory } from "@/shared/ui/useHistory"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import { Viewport, type CameraView, type ViewPart } from "@/shared/ui/Viewport"
import { useMessage } from "@/shared/ui/useMessage"
import { revealParameter } from "@/shared/ui/studio/reveal"
import {
  ActionTooltip,
  ExportBlocker,
  ExportButton,
  ExportDock,
  PreviewStatus,
  Inspector,
  InspectorBody,
  PreviewNotice,
  PreviewPane,
  PreviewStage,
  PreviewGuidance,
  PreviewHint,
  ViewportControls,
  Workbench,
  type WorkbenchBedStatus,
  type WorkbenchSummary,
} from "@/shared/ui/Workbench"

import { PEG_HEIGHT, PITCH } from "../core/dimensions"
import { partLayout, splitBedLayout, splitPrintItems, variantLabel } from "../core/layout"
import { activeCellCount, largestComponentOffCells, maskDiagnosis, normalizeOffCells, occupiedMask } from "../core/mask"
import {
  boardThickness,
  CELL_LIMITS,
  currentPart,
  validBoardDimensions,
  DEFAULT_SCREWS,
  DEFAULT_STATE,
  kitItemsOf,
  PART_KINDS,
  PEG_COUNT_LIMITS,
  PEG_OFFSET_LIMITS,
  SNAP_CLEARANCE_LIMITS,
  type BoardParams,
  type BoardVariant,
  type OpenGridPart,
  type OpenGridState,
  type PartKind,
  type ScrewPattern,
} from "../core/params"
import { snapHeight } from "../core/snap"
import { planBoardSplit, type BoardSplitResult } from "../core/split"
import { blockingIssues, checkBedFit, validatePart, type PartField } from "../core/validation"
import { OpenGridClient } from "../worker/client"
import { failureMessages } from "../worker/failure"
import type { PreviewItem, PreviewTarget } from "../worker/protocol"
import { BoardPaintOverlay } from "./BoardPaintOverlay"
import { Choice, CountField, MmField, ToggleField } from "./fields"
import { isDefaultPart, resetPart, withVariant } from "./reset"
import { openGridSession } from "./storage"

const PIECE_COLORS: Record<"board" | "snap" | "peg", string> = {
  board: "#8fb3d9",
  snap: "#d9a66f",
  peg: "#8fc79a",
}

/** Memoized: re-rendering with unchanged props would redraw the old mesh and delay the frame with the new one. */
const PartViewport = memo(Viewport)

type Translate = ReturnType<typeof useTranslations<"opengrid">>

const VARIANTS: readonly BoardVariant[] = ["full", "lite"]

// `key`: message keys under `opengrid.screws`.
const SCREWS = [
  { value: "cantos", key: "corners" },
  { value: "todos", key: "all" },
  { value: "nenhum", key: "none" },
] as const satisfies readonly { value: ScrewPattern; key: string }[]

const SPLIT_PREFERS: readonly SplitPrefer[] = ["equal", "full"]

// `key`: message keys under `opengrid.presets`.
const SNAP_CLEARANCE_PRESETS = [
  { value: 0.1, label: "0,10", key: "official", icon: CheckmarkBadge02Icon },
  { value: 0.06, label: "0,06", key: "medium", icon: SparklesIcon },
  { value: 0.04, label: "0,04", key: "ideal", icon: StarIcon },
  { value: 0.02, label: "0,02", key: "strong", icon: BicepsFlexedIcon },
] as const

interface ShownPreview {
  target: PreviewTarget
  /** One per preview job (a board's strips, or a part's distinct pieces), placed by `items`. */
  meshes: MeshData[]
  items: PreviewItem[]
  triangles: number
  trace: Trace
}

function inTextField(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
}

type DraftField = "columns" | "rows" | "count" | "clearance" | "offset"

const DRAFT_FIELDS: Record<PartKind, readonly DraftField[]> = {
  board: ["columns", "rows"],
  snap: ["clearance"],
  peg: ["count", "offset"],
  kit: ["offset"],
}

function partHeight(p: OpenGridPart): number {
  switch (p.kind) {
    case "board":
      return boardThickness(p.variant)
    case "snap":
      return snapHeight(p.variant)
    case "peg":
      return PEG_HEIGHT
    case "kit": {
      const inc = kitItemsOf(p)
      return Math.max(inc.boards ? boardThickness(p.variant) : 0, inc.snaps ? snapHeight(p.variant) : 0, inc.peg ? PEG_HEIGHT : 0)
    }
  }
}

function partSummary(t: Translate, list: (items: string[]) => string, p: OpenGridPart, split?: BoardSplitResult | null): string {
  switch (p.kind) {
    case "board": {
      const total = p.columns * p.rows
      const active = p.offCells?.length ? activeCellCount(occupiedMask(p.columns, p.rows, p.offCells)) : total
      const pitch = String(PITCH)
      const cells =
        active < total
          ? t("summary.activeCells", { active: String(active), total: String(total), pitch })
          : t("summary.cells", { columns: String(p.columns), rows: String(p.rows), pitch })
      const parts = [cells, variantLabel(p.variant)]
      if (split?.isSplit) {
        parts.push(t("summary.subBoards", { count: split.subBoards.length }))
        if (p.connectorSlots && split.seamPegCount > 0 && p.includePegs !== false) {
          parts.push(t("summary.pegs", { count: split.seamPegCount }))
        }
      }
      return parts.join(" · ")
    }
    case "snap":
      return t("summary.snap", { variant: variantLabel(p.variant) })
    case "peg":
      return Number.isFinite(p.count) ? t("summary.pegBatch", { count: p.count, n: String(p.count) }) : t("summary.pegBatchInvalid")
    case "kit": {
      const inc = kitItemsOf(p)
      const parts: string[] = []
      if (inc.boards) parts.push(t("summary.kitBoards"))
      if (inc.snaps) parts.push(t("summary.kitSnaps"))
      if (inc.peg) parts.push(t("summary.kitPeg"))
      if (!parts.length) return t("summary.kitNone")
      const suffix = !inc.boards && !inc.snaps ? t("summary.bothVariants") : variantLabel(p.variant)
      return `${list(parts)} · ${suffix}`
    }
  }
}

export function App() {
  const t = useTranslations("opengrid")
  const common = useTranslations("shared.editor")
  const msg = useMessage()
  const format = useFormatter()
  const { bedArea, setBedArea, notice: bedAreaNotice } = useBedArea()
  const routePart = useRoutePart(PART_KINDS)
  const openPart = useOpenPart()
  // The tab keeps one draft for every part (the variant and the peg are shared); the route says which one is open.
  const atRoute = (s: OpenGridState): OpenGridState => (routePart && s.part !== routePart ? { ...s, part: routePart } : s)
  const history = useHistory<OpenGridState>(atRoute(DEFAULT_STATE), openGridSession, atRoute)
  const state = history.value
  const { set: setHistory, undo, redo } = history
  const board = state.board
  const part = useMemo(() => currentPart(state), [state])

  const [view, setView] = useState<{ mode: CameraView; n: number }>({ mode: "orbit", n: 0 })
  const [showDimensions, setShowDimensions] = useState(false)
  const [boardMode, setBoardMode] = useState<"none" | "cells" | "cuts">("none")
  const [painting, setPainting] = useState(false)
  const [shown, setShown] = useState<ShownPreview | null>(null)
  const [previewError, setPreviewError] = useState<{ target: PreviewTarget; messages: Message[] } | null>(null)
  const [retries, setRetries] = useState(0)
  // The runner's own refusal comes as text; a worker failure, as messages.
  const [exportError, setExportError] = useState<Message[] | string | null>(null)
  // Fields whose text does not parse yet: the part keeps its last value, but nothing is exported.
  const [draftErrors, setDraftErrors] = useState<Record<DraftField, string | null>>({ columns: null, rows: null, count: null, clearance: null, offset: null })
  const [exportWarning, setExportWarning] = useState<Message | null>(null)

  const exportsRunner = useExportRunner({ mapFailure: failureMessages })
  const offCellsErrorId = useId()
  const cutsErrorId = useId()
  const kitErrorId = useId()
  const kitFirstId = useId()
  const timer = usePreviewTimer()
  const clientRef = useRef<OpenGridClient | null>(null)
  // Trace id of the preview on screen: a reply for an older edit never replaces a newer one.
  const onScreen = useRef(0)

  // A layout effect: the preview request runs in one too and needs the client on the first commit.
  useLayoutEffect(() => {
    const client = new OpenGridClient()
    clientRef.current = client
    return () => {
      clientRef.current = null
      client.dispose()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inTextField(e)) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault()
        redo()
      } else if (e.key === "Escape") {
        setBoardMode("none")
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [undo, redo])

  const issues = useMemo(() => validatePart(part, bedArea), [part, bedArea])
  const errors = useMemo(() => blockingIssues(issues), [issues])
  const valid = errors.length === 0
  const fit = useMemo(() => checkBedFit(part, bedArea), [part, bedArea])
  const text = (m: Message | undefined) => (m ? msg(m) : undefined)
  const fieldError = (field: PartField) => text(errors.find((i) => i.field === field)?.message)
  const bedWarning = text(issues.find((i) => i.field === "bed" && i.severity === "warning")?.message)
  const validBoardGrid = state.part === "board" && validBoardDimensions(board)
  const boardMask = useMemo(
    () => (validBoardGrid ? occupiedMask(board.columns, board.rows, board.offCells) : null),
    [validBoardGrid, board.columns, board.rows, board.offCells]
  )
  const boardDiag = useMemo(
    () => (validBoardGrid && boardMask ? maskDiagnosis(boardMask, board.columns, board.rows) : null),
    [validBoardGrid, boardMask, board.columns, board.rows]
  )
  // A refused column/row count keeps the last valid grid in place (inert) instead of collapsing the inspector.
  const [lastGrid, setLastGrid] = useState<{ columns: number; rows: number; mask: boolean[]; detached?: readonly number[] } | null>(null)
  if (boardMask && (lastGrid?.mask !== boardMask || lastGrid.detached !== boardDiag?.detached)) {
    setLastGrid({ columns: board.columns, rows: board.rows, mask: boardMask, detached: boardDiag?.detached })
  }
  const gridShown = boardMask ? { columns: board.columns, rows: board.rows, mask: boardMask, detached: boardDiag?.detached } : lastGrid
  const emptyBoard = state.part === "board" && boardDiag !== null && boardDiag.active === 0
  const emptyKit = state.part === "kit" && !state.kit.boards && !state.kit.snaps && !state.kit.peg
  const emptyPreview = emptyBoard || emptyKit
  const hasPinch = state.part === "board" && boardDiag !== null && boardDiag.pinches.length > 0
  const isDisconnected = state.part === "board" && boardDiag !== null && boardDiag.componentCount > 1
  const offOutOfBounds =
    state.part === "board" &&
    !!board.offCells?.some(([ix, iy]) => !(Number.isInteger(ix) && Number.isInteger(iy) && ix >= 0 && iy >= 0 && ix < board.columns && iy < board.rows))
  const boardSplit = useMemo<BoardSplitResult | null>(
    () => (validBoardGrid && !emptyBoard ? planBoardSplit(board, bedArea) : null),
    [validBoardGrid, emptyBoard, board, bedArea]
  )
  const offCellsIssue = fieldError("offCells")
  const canCut = !!boardDiag && boardDiag.active > 1 && !offCellsIssue
  const paintCells = state.part === "board" && boardMode === "cells"
  const editCuts = state.part === "board" && boardMode === "cuts" && canCut
  // Split boards, screwless masks and out-of-bounds offCells still build valid Manifold previews so the 3D reflects the edit.
  const previewable = state.part === "board" ? validBoardGrid && !emptyBoard && !hasPinch : errors.length === 0
  const target = useMemo<PreviewTarget | null>(() => (previewable ? part : null), [previewable, part])
  const previewBed = useMemo<[number, number] | undefined>(
    () => (target?.kind === "board" && target.autoSplit ? [bedArea.bedWidth, bedArea.bedDepth] : undefined),
    [target, bedArea.bedWidth, bedArea.bedDepth]
  )

  // Started in the edit's commit, so the readout counts from the input.
  useLayoutEffect(() => {
    const client = clientRef.current
    if (!client || !target) return
    const trace = timer.begin("worker")
    client
      .preview(target, previewBed)
      .then((res) => {
        if (!res || clientRef.current !== client || trace.id <= onScreen.current) return
        timer.addJobs(trace, res.timings)
        onScreen.current = trace.id
        setPreviewError(null)
        setShown({ target, meshes: res.meshes, items: res.items, triangles: res.triangles, trace })
      })
      .catch((err: unknown) => {
        if (clientRef.current !== client) return
        setPreviewError({ target, messages: err instanceof Error ? failureMessages(err) : [message("shared.kernel.previewFailed")] })
      })
  }, [target, previewBed, timer, retries])

  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [shown, timer])

  const edit = useCallback(
    (key: string, update: (b: BoardParams) => BoardParams) => setHistory((s) => ({ ...s, board: update(s.board) }), key),
    [setHistory]
  )
  const onColumns = useCallback(
    (columns: number) =>
      edit("columns", (b) => {
        const cutsX = b.cutsX?.filter((k) => k >= 1 && k < columns)
        return { ...b, columns, cutsX: cutsX?.length ? cutsX : undefined }
      }),
    [edit]
  )
  const onRows = useCallback(
    (rows: number) =>
      edit("rows", (b) => {
        const cutsY = b.cutsY?.filter((k) => k >= 1 && k < rows)
        return { ...b, rows, cutsY: cutsY?.length ? cutsY : undefined }
      }),
    [edit]
  )
  const onAutoSplit = useCallback(
    (autoSplit: boolean) =>
      edit("autoSplit", (b) =>
        autoSplit ? { ...b, autoSplit: true, cutsX: undefined, cutsY: undefined } : { ...b, autoSplit: undefined }
      ),
    [edit]
  )
  const onSplitPrefer = useCallback((splitPrefer: SplitPrefer) => edit("splitPrefer", (b) => ({ ...b, splitPrefer })), [edit])
  const onManualCuts = useCallback(
    (cutsX: number[], cutsY: number[]) =>
      setHistory((s) => ({
        ...s,
        board: {
          ...s.board,
          autoSplit: undefined,
          cutsX: cutsX.length ? cutsX : undefined,
          cutsY: cutsY.length ? cutsY : undefined,
        },
      })),
    [setHistory]
  )
  const onClearCuts = useCallback(
    () =>
      setHistory((s) => ({
        ...s,
        board: { ...s.board, autoSplit: undefined, cutsX: undefined, cutsY: undefined },
      })),
    [setHistory]
  )
  const onIncludePegs = useCallback(
    (includePegs: boolean) => edit("includePegs", (b) => ({ ...b, includePegs: includePegs ? undefined : false })),
    [edit]
  )
  const onPaintCells = useCallback(
    (offCells: [number, number][]) =>
      setHistory((s) => {
        const norm = normalizeOffCells(offCells, s.board.columns, s.board.rows)
        const outside = (s.board.offCells ?? []).filter(
          ([x, y]) => !(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < s.board.columns && y < s.board.rows)
        )
        const next = [...norm, ...outside].sort((a, b) => a[1] - b[1] || a[0] - b[0])
        return { ...s, board: { ...s.board, ...(next.length ? { offCells: next } : { offCells: undefined }) } }
      }),
    [setHistory]
  )
  const pruneOutOfBounds = useCallback(() => {
    setHistory((s) => {
      const norm = normalizeOffCells(s.board.offCells, s.board.columns, s.board.rows)
      return { ...s, board: { ...s.board, ...(norm.length ? { offCells: norm } : { offCells: undefined }) } }
    })
  }, [setHistory])
  const keepLargestPart = useCallback(() => {
    setHistory((s) => {
      const mask = occupiedMask(s.board.columns, s.board.rows, s.board.offCells)
      const norm = normalizeOffCells(largestComponentOffCells(mask, s.board.columns, s.board.rows), s.board.columns, s.board.rows)
      return { ...s, board: { ...s.board, ...(norm.length ? { offCells: norm } : { offCells: undefined }) } }
    })
  }, [setHistory])
  const onVariant = useCallback(
    (variant: BoardVariant) => edit("variant", (b) => withVariant(b, variant)),
    [edit]
  )
  const onScrews = useCallback((screws: ScrewPattern) => edit("screws", (b) => ({ ...b, screws })), [edit])
  const onChamfers = useCallback((cornerChamfers: boolean) => edit("cornerChamfers", (b) => ({ ...b, cornerChamfers })), [edit])
  const onSlots = useCallback((connectorSlots: boolean) => edit("connectorSlots", (b) => ({ ...b, connectorSlots })), [edit])
  const onClearance = useCallback((clearance: number) => setHistory((s) => ({ ...s, snap: { clearance } }), "clearance"), [setHistory])
  const onCount = useCallback((count: number) => setHistory((s) => ({ ...s, peg: { ...s.peg, count } }), "count"), [setHistory])
  const onOffset = useCallback((offset: number) => setHistory((s) => ({ ...s, peg: { ...s.peg, offset } }), "offset"), [setHistory])
  const onKitBoards = useCallback((boards: boolean) => setHistory((s) => ({ ...s, kit: { ...s.kit, boards } })), [setHistory])
  const onKitSnaps = useCallback((snaps: boolean) => setHistory((s) => ({ ...s, kit: { ...s.kit, snaps } })), [setHistory])
  const onKitPeg = useCallback((peg: boolean) => setHistory((s) => ({ ...s, kit: { ...s.kit, peg } })), [setHistory])
  const reset = useCallback(() => setHistory(resetPart), [setHistory])
  const onDraft = useMemo(() => {
    const report = (field: DraftField) => (message: string | null) => setDraftErrors((d) => (d[field] === message ? d : { ...d, [field]: message }))
    return { columns: report("columns"), rows: report("rows"), count: report("count"), clearance: report("clearance"), offset: report("offset") }
  }, [])
  // Only the fields on screen: a hidden field's last draft cannot block another part.
  const showBoardPegOffset =
    state.part === "board" && !!boardSplit?.isSplit && board.connectorSlots && boardSplit.seamPegCount > 0 && board.includePegs !== false
  const activeDraftFields: readonly DraftField[] =
    state.part === "board"
      ? showBoardPegOffset
        ? ["columns", "rows", "offset"]
        : DRAFT_FIELDS.board
      : state.part === "kit"
        ? state.kit.peg
          ? DRAFT_FIELDS.kit
          : []
        : DRAFT_FIELDS[state.part]
  const hasDraftError = activeDraftFields.some((f) => draftErrors[f])
  const exportable = valid && !hasDraftError

  const runExport = useCallback(
    async (format: "3mf" | "beds" = "3mf") => {
      const client = clientRef.current
      if (!client || !exportable) return
      setExportError(null)
      setExportWarning(null)
      // The warning stays a Message, so it follows a language switch.
      let warning: Message | undefined
      const outcome = await exportsRunner.run(async ({ signal, onProgress }) => {
        const result = await client.exportFile({ part, bed: [bedArea.bedWidth, bedArea.bedDepth], format }, { signal, onProgress })
        warning = result.warning
        return { file: result.file }
      })
      if (outcome.ok) {
        if (warning) setExportWarning(warning)
      } else if (!("aborted" in outcome)) {
        setExportError(outcome.failure ?? outcome.error)
      }
    },
    [exportsRunner, exportable, part, bedArea.bedWidth, bedArea.bedDepth]
  )

  const retryPreview = useCallback(() => {
    clientRef.current?.resetPreview()
    setPreviewError(null)
    setRetries((n) => n + 1)
  }, [])

  const parts: ViewPart[] = useMemo(() => {
    if (!shown || emptyPreview) return []
    const pieces = shown.target.kind === "board" ? null : partLayout(shown.target).pieces
    const color = (mesh: number) => PIECE_COLORS[pieces?.[mesh]?.kind ?? "board"]
    return shown.items.map(({ mesh, at }) => ({ mesh: shown.meshes[mesh], color: color(mesh), offset: [at[0], at[1], 0] }))
  }, [shown, emptyPreview])
  const fitKey = useMemo(() => {
    if (validBoardGrid) return `board:${board.columns}x${board.rows}`
    if (!shown) return undefined
    if (shown.target.kind === "board") return `board:${shown.target.columns}x${shown.target.rows}`
    const [sw, sd] = partLayout(shown.target).size
    return `${shown.target.kind}:${sw}x${sd}`
  }, [shown, validBoardGrid, board.columns, board.rows])
  const [w, d] = partLayout(part).size
  const h = partHeight(part)
  const sizeReadout = Number.isFinite(w) && Number.isFinite(d) && w > 0 && d > 0 ? `${formatNumber(w)} × ${formatNumber(d)} × ${formatNumber(h)} mm` : "—"
  const [bw, bd] = [board.columns * PITCH, board.rows * PITCH]
  const variantOptions = VARIANTS.map((value) => ({ value, label: t(`variant.${value}.label`), title: t(`variant.${value}.title`) }))
  const screwOptions = SCREWS.map(({ value, key }) => ({ value, label: t(`screws.${key}.label`), title: t(`screws.${key}.title`) }))
  const splitPreferOptions = SPLIT_PREFERS.map((value) => ({ value, label: t(`splitPrefer.${value}.label`), title: t(`splitPrefer.${value}.title`) }))
  const variantChoice = <Choice label={t("variant.label")} value={board.variant} options={variantOptions} defaultValue={DEFAULT_STATE.board.variant} onChange={onVariant} />
  const clearanceField = (
    <MmField
      label={t("fields.clearance.label")}
      hint={t("fields.clearance.hint")}
      value={state.snap.clearance}
      min={SNAP_CLEARANCE_LIMITS[0]}
      max={SNAP_CLEARANCE_LIMITS[1]}
      step={0.01}
      error={fieldError("clearance")}
      defaultValue={DEFAULT_STATE.snap.clearance}
      onChange={onClearance}
      onDraftError={onDraft.clearance}
    />
  )
  const offsetField = (
    <MmField
      label={t("fields.offset.label")}
      hint={t("fields.offset.hint")}
      value={state.peg.offset}
      min={PEG_OFFSET_LIMITS[0]}
      max={PEG_OFFSET_LIMITS[1]}
      step={0.005}
      error={fieldError("offset")}
      defaultValue={DEFAULT_STATE.peg.offset}
      onChange={onOffset}
      onDraftError={onDraft.offset}
    />
  )
  const errorNow = previewError && target && previewError.target === target ? previewError.messages.map(msg).join(" ") : null
  const exportErrorText = typeof exportError === "string" ? exportError : exportError ? exportError.map(msg).join(" ") : null
  const cutsIssue = fieldError("cuts")
  const kitItemsIssue = fieldError("kitItems")
  const blocking = errors[0]
  const hasFieldError = !!blocking || hasDraftError
  const showOverlay = validBoardGrid && (paintCells || !!offCellsIssue)
  const showCutOverlay = validBoardGrid && !emptyBoard && !offCellsIssue && !!boardSplit && (editCuts || boardSplit.isSplit)
  const shownBoard = !emptyBoard && shown?.target.kind === "board" ? shown.target : null

  const blockerMessages = [
    ...new Set([...errors.map((i) => msg(i.message)), ...activeDraftFields.flatMap((f) => (draftErrors[f] ? [draftErrors[f]] : []))]),
  ]
  const goToKitItems = () => {
    const toggle = document.getElementById(kitFirstId)
    revealParameter(toggle)
    toggle?.scrollIntoView({ block: "center" })
    toggle?.focus({ preventScroll: true })
  }
  const blockerActions =
    offCellsIssue || cutsIssue || kitItemsIssue ? (
      <div className="flex flex-wrap gap-1.5">
        {offCellsIssue && offOutOfBounds && (
          <Button size="xs" variant="outline" onClick={pruneOutOfBounds}>
            {t("actions.dropOutside")}
          </Button>
        )}
        {offCellsIssue && isDisconnected && (
          <Button size="xs" variant="outline" onClick={keepLargestPart}>
            {t("actions.keepLargest")}
          </Button>
        )}
        {offCellsIssue && !paintCells && (
          <Button size="xs" variant="outline" onClick={() => setBoardMode("cells")}>
            {t("actions.fixIn3d")}
          </Button>
        )}
        {cutsIssue && (
          <Button size="xs" variant="outline" onClick={onClearCuts}>
            {t("split.clearCuts")}
          </Button>
        )}
        {kitItemsIssue && (
          <Button size="xs" variant="outline" onClick={goToKitItems}>
            {t("actions.goToKitItems")}
          </Button>
        )}
        {offCellsIssue && history.canUndo && (
          <Button size="xs" variant="ghost" onClick={undo}>
            {t("actions.undo")}
          </Button>
        )}
      </div>
    ) : undefined

  const summaryText = partSummary(t, (items) => format.list(items), part, boardSplit)
  const summary: WorkbenchSummary = emptyBoard
    ? { dimensions: t("summary.emptyBoard"), details: [summaryText] }
    : emptyKit
      ? { dimensions: t("summary.emptyKit"), details: [summaryText] }
      : { dimensions: sizeReadout, details: [summaryText] }
  const bedStatus: WorkbenchBedStatus = {
    overflows: !emptyPreview && !fit.fits,
    reason: bedWarning ?? (!fit.fits ? msg(fit.message) : fit.rotated ? common("bedTurned") : undefined),
  }
  const manualCount = board.autoSplit ? 0 : (board.cutsX?.length ?? 0) + (board.cutsY?.length ?? 0)
  const activeCount = boardSplit ? boardSplit.plan.cutsX.length + boardSplit.plan.cutsY.length : 0
  const largest = boardSplit?.isSplit && !offCellsIssue
    ? boardSplit.plan.pieces.reduce((a, b) => (a.width * a.depth >= b.width * b.depth ? a : b))
    : null
  const bedCount = useMemo(() => {
    if (part.kind !== "board" || !boardSplit?.isSplit || !fit.fits || !valid) return null
    return splitBedLayout(splitPrintItems(part, boardSplit), bedArea).count
  }, [part, boardSplit, fit.fits, valid, bedArea])
  const beds = bedCount ? t("summary.beds", { count: bedCount }) : null

  return (
    <Workbench
      tool="opengrid"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={bedStatus}
      summary={summary}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      undo={undo}
      redo={redo}
      reset={reset}
      isDefault={isDefaultPart(state)}
    >
      <Inspector>
        <FieldResetContext.Provider value={history.isolate}>
        <InspectorBody>
          {bedAreaNotice && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning" role="status">
              {bedAreaNotice}
            </p>
          )}
          {state.part === "board" && (
            <>
              <ParameterGroup title={t("groups.board")} icon="grid">
                {variantChoice}
                <CountField
                  label={t("fields.columns")}
                  hint={Number.isFinite(bw) ? `${formatNumber(bw)} mm` : undefined}
                  value={board.columns}
                  min={CELL_LIMITS[0]}
                  max={CELL_LIMITS[1]}
                  error={fieldError("columns")}
                  defaultValue={DEFAULT_STATE.board.columns}
                  onChange={onColumns}
                  onDraftError={onDraft.columns}
                />
                <CountField
                  label={t("fields.rows")}
                  hint={Number.isFinite(bd) ? `${formatNumber(bd)} mm` : undefined}
                  value={board.rows}
                  min={CELL_LIMITS[0]}
                  max={CELL_LIMITS[1]}
                  error={fieldError("rows")}
                  defaultValue={DEFAULT_STATE.board.rows}
                  onChange={onRows}
                  onDraftError={onDraft.rows}
                />
                {gridShown && (
                  <div className={boardMask ? "pt-1" : "pt-1 opacity-60"} inert={!boardMask}>
                    <CellMaskGrid
                      columns={gridShown.columns}
                      rows={gridShown.rows}
                      mask={gridShown.mask}
                      ariaLabel={t("fields.cellGrid")}
                      detached={gridShown.detached}
                      invalid={!!offCellsIssue}
                      onChange={onPaintCells}
                    />
                  </div>
                )}
                {offCellsIssue && (
                  <p id={offCellsErrorId} role="alert" className="sr-only">
                    {offCellsIssue}
                  </p>
                )}
              </ParameterGroup>
              <ParameterGroup title={t("groups.details")} icon="advanced">
                <Choice label={t("screws.label")} value={board.screws} options={screwOptions} error={fieldError("screws")} defaultValue={DEFAULT_SCREWS[board.variant]} onChange={onScrews} />
                <ToggleField
                  label={t("fields.connectorSlots.label")}
                  title={t("fields.connectorSlots.title")}
                  checked={board.connectorSlots}
                  defaultValue={DEFAULT_STATE.board.connectorSlots}
                  onChange={onSlots}
                />
                <ToggleField label={t("fields.chamfers.label")} title={t("fields.chamfers.title")} checked={board.cornerChamfers} defaultValue={DEFAULT_STATE.board.cornerChamfers} onChange={onChamfers} />
              </ParameterGroup>
              <ParameterGroup title={t("groups.split")} icon="cut">
                <ToggleField
                  label={t("fields.autoSplit.label")}
                  title={t("fields.autoSplit.title")}
                  checked={Boolean(board.autoSplit)}
                  defaultValue={Boolean(DEFAULT_STATE.board.autoSplit)}
                  onChange={onAutoSplit}
                />
                {board.autoSplit && (
                  <Choice
                    label={t("splitPrefer.label")}
                    value={board.splitPrefer ?? "equal"}
                    options={splitPreferOptions}
                    defaultValue={DEFAULT_STATE.board.splitPrefer ?? "equal"}
                    onChange={onSplitPrefer}
                  />
                )}
                {(manualCount > 0 || cutsIssue) && (
                  <div
                    role="group"
                    aria-label={t("split.manualCuts")}
                    aria-invalid={cutsIssue ? true : undefined}
                    aria-describedby={cutsIssue ? cutsErrorId : undefined}
                    className={`flex items-center justify-between gap-2 text-xs ${cutsIssue ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    <span>
                      {activeCount < manualCount
                        ? t("split.manualActive", { active: formatNumber(activeCount), total: formatNumber(manualCount) })
                        : t("split.manualCount", { count: formatNumber(manualCount) })}
                    </span>
                    <Button size="xs" variant="outline" className="text-foreground" onClick={onClearCuts}>
                      {t("split.clearCuts")}
                    </Button>
                  </div>
                )}
                {cutsIssue && (
                  <p id={cutsErrorId} role="alert" className="sr-only">
                    {cutsIssue}
                  </p>
                )}
                {board.autoSplit && boardSplit && !boardSplit.isSplit && fit.fits && !offCellsIssue && (
                  <p className="text-xs leading-snug text-muted-foreground">
                    {t("split.fitsWhole")}
                  </p>
                )}
                {boardSplit?.isSplit && largest && (
                  <p className="text-xs leading-snug text-muted-foreground tabular-nums">
                    {beds
                      ? t("split.largestBeds", { count: formatNumber(boardSplit.subBoards.length), beds, width: formatNumber(largest.width), depth: formatNumber(largest.depth) })
                      : t("split.largest", { count: formatNumber(boardSplit.subBoards.length), width: formatNumber(largest.width), depth: formatNumber(largest.depth) })}
                  </p>
                )}
                {boardSplit?.isSplit && board.connectorSlots && boardSplit.seamPegCount > 0 && (
                  <>
                    <ToggleField
                      label={t("fields.includePegs.label")}
                      title={t("fields.includePegs.title")}
                      checked={board.includePegs !== false}
                      defaultValue={DEFAULT_STATE.board.includePegs !== false}
                      onChange={onIncludePegs}
                    />
                    {board.includePegs !== false && offsetField}
                  </>
                )}
                {boardSplit?.isSplit && !board.connectorSlots && (
                  <p className="text-xs leading-snug text-muted-foreground">
                    {t.rich("split.needSlots", { strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })}
                  </p>
                )}
              </ParameterGroup>
            </>
          )}
          {state.part === "snap" && (
            <ParameterGroup title={t("groups.snap")}>
              {variantChoice}
              {clearanceField}
              <div className="flex flex-col gap-1.5">
                <div role="group" aria-label={t("presets.label")} className="grid grid-cols-4 gap-1.5">
                  {SNAP_CLEARANCE_PRESETS.map((preset) => {
                    const active = Math.abs(state.snap.clearance - preset.value) < 1e-6
                    return (
                      <ActionTooltip
                        key={preset.label}
                        label={`${preset.label} mm · ${t(`presets.${preset.key}.tag`)}`}
                        description={t(`presets.${preset.key}.description`)}
                        side="bottom"
                        className="flex w-full"
                      >
                        <button
                          type="button"
                          aria-pressed={active}
                          onClick={() => onClearance(preset.value)}
                          className={
                            active
                              ? "flex w-full flex-col items-center gap-0.5 rounded-md border border-primary/40 bg-selection px-1 py-1.5 text-selection-foreground transition-colors"
                              : "flex w-full flex-col items-center gap-0.5 rounded-md border border-border bg-muted/50 px-1 py-1.5 text-foreground transition-colors hover:border-primary/40 hover:bg-muted"
                          }
                        >
                          <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums">
                            <HugeiconsIcon
                              icon={preset.icon}
                              className={active ? "size-3.5 shrink-0 text-selection-foreground" : "size-3.5 shrink-0 text-muted-foreground"}
                            />
                            <span>{preset.label}</span>
                          </span>
                          <span className={active ? "text-[11px] leading-tight text-selection-foreground/80" : "text-[11px] leading-tight text-muted-foreground"}>
                            {t(`presets.${preset.key}.tag`)}
                          </span>
                        </button>
                      </ActionTooltip>
                    )
                  })}
                </div>
                <p className="text-xs leading-snug text-muted-foreground">
                  {t.rich("presets.untested", {
                    kit: (chunks) => (
                      <button
                        type="button"
                        className="font-medium text-foreground underline underline-offset-2 hover:text-foreground/80"
                        onClick={() => openPart?.("kit")}
                      >
                        {chunks}
                      </button>
                    ),
                  })}
                </p>
              </div>
            </ParameterGroup>
          )}
          {state.part === "peg" && (
            <ParameterGroup title={t("groups.pegs")} icon="layers">
              <CountField
                label={t("fields.count")}
                value={state.peg.count}
                min={PEG_COUNT_LIMITS[0]}
                max={PEG_COUNT_LIMITS[1]}
                error={fieldError("count")}
                defaultValue={DEFAULT_STATE.peg.count}
                onChange={onCount}
                onDraftError={onDraft.count}
              />
              {offsetField}
              <p className="text-xs leading-snug text-muted-foreground">{t("notes.peg")}</p>
            </ParameterGroup>
          )}
          {state.part === "kit" && (
            <>
              <ParameterGroup title={t("groups.kit")} icon="connect">
                {variantChoice}
                <p className="text-xs leading-snug text-muted-foreground">
                  {t("notes.kit")}
                </p>
              </ParameterGroup>
              <ParameterGroup title={t("groups.kitItems")}>
                <ToggleField
                  id={kitFirstId}
                  label={t("fields.kitBoards.label")}
                  title={t("fields.kitBoards.title")}
                  checked={state.kit.boards}
                  invalid={!!kitItemsIssue}
                  describedBy={kitErrorId}
                  defaultValue={DEFAULT_STATE.kit.boards}
                  onChange={onKitBoards}
                />
                <ToggleField
                  label={t("fields.kitSnaps.label")}
                  title={t("fields.kitSnaps.title")}
                  checked={state.kit.snaps}
                  invalid={!!kitItemsIssue}
                  describedBy={kitErrorId}
                  defaultValue={DEFAULT_STATE.kit.snaps}
                  onChange={onKitSnaps}
                />
                <ToggleField
                  label={t("fields.kitPeg.label")}
                  title={t("fields.kitPeg.title")}
                  checked={state.kit.peg}
                  invalid={!!kitItemsIssue}
                  describedBy={kitErrorId}
                  defaultValue={DEFAULT_STATE.kit.peg}
                  onChange={onKitPeg}
                />
                {kitItemsIssue && (
                  <p id={kitErrorId} role="alert" className="sr-only">
                    {kitItemsIssue}
                  </p>
                )}
              </ParameterGroup>
              {state.kit.peg && (
                <ParameterGroup title={t("groups.peg")} icon="layers">
                  {offsetField}
                </ParameterGroup>
              )}
            </>
          )}
        </InspectorBody>
        </FieldResetContext.Provider>

        <ExportDock>
          {hasFieldError && <ExportBlocker messages={blockerMessages} actions={blockerActions} />}
          {state.part === "board" && boardSplit?.isSplit ? (
            <ButtonGroup className="w-full">
              <ExportButton className="flex-1" onClick={() => void runExport("3mf")} disabled={!exportable} busy={exportsRunner.exporting}>
                {exportsRunner.exporting ? common("exporting") : common("export3mf")}
              </ExportButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="lg" aria-label={common("otherFormats")} disabled={!exportable} busy={exportsRunner.exporting} className="px-2">
                    <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-72">
                  <DropdownMenuItem onSelect={() => void runExport("3mf")}>
                    {t("export.single")}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!fit.fits} onSelect={() => void runExport("beds")}>
                    {t("export.perBed", { beds: beds ?? t("export.overflow") })}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>
          ) : (
            <ExportButton className="w-full" onClick={() => void runExport("3mf")} disabled={!exportable} busy={exportsRunner.exporting}>
              {exportsRunner.exporting ? common("exporting") : common("export3mf")}
            </ExportButton>
          )}
          {exportsRunner.progress && <ExportProgressRow progress={exportsRunner.progress} onCancel={exportsRunner.cancel} />}
          {exportWarning && <p className="text-xs text-warning">{msg(exportWarning)}</p>}
          <PreviewStatus previewError={errorNow} exportError={exportErrorText} onRetry={retryPreview}>
            {!shown &&
              (emptyBoard ? t("status.emptyBoard") : emptyKit ? t("status.emptyKit") : target ? common("loading") : common("fixParameters"))}
          </PreviewStatus>
        </ExportDock>
      </Inspector>

      <PreviewPane
        data-preview-settings={shown ? JSON.stringify(shown.target) : undefined}
        data-preview-parts={shown ? (parts.length ? shown.meshes.length : 0) : undefined}
      >
        <PreviewStage>
          <PartViewport
            parts={parts}
            previewKey={shown}
            timer={timer}
            fitKey={fitKey}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
            gridSectionSize={PITCH * 2}
            gridCellSize={PITCH / 2}
          >
            {showOverlay && boardMask && boardDiag && (
              <BoardPaintOverlay
                board={board}
                shownBoard={shownBoard}
                baseMask={boardMask}
                diag={boardDiag}
                onPainting={setPainting}
                interactive={paintCells}
                onPaint={onPaintCells}
              />
            )}
            {showCutOverlay && boardSplit && (
              <CutOverlayLayer
                columns={board.columns}
                rows={board.rows}
                pitch={PITCH}
                zTop={boardThickness(board.variant)}
                plan={boardSplit.plan}
                mask={boardMask ?? undefined}
                bed={bedArea}
                interactive={editCuts}
                onCuts={onManualCuts}
              />
            )}
          </PartViewport>
          {shown && !emptyPreview && <PreviewStats timer={timer} triangles={shown.triangles} />}
          {history.recovered && !isDefaultPart(history.recovered) && (
            <DraftNotice onResume={history.settle} onDiscard={reset} />
          )}
        </PreviewStage>
        <PreviewGuidance>
          {state.part === "board" && boardMode === "cells" && (
            <PreviewHint aria-hidden={!validBoardGrid || !!offCellsIssue}>
              {t("hints.cells")}
            </PreviewHint>
          )}
          {state.part === "board" && boardMode === "cuts" && (
            <PreviewHint aria-hidden={!editCuts || !validBoardGrid || !!offCellsIssue}>
              {t("hints.cuts")}
            </PreviewHint>
          )}
          <PreviewNotice>
            {offCellsIssue ? (
              <p
                aria-hidden={painting}
                className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm aria-hidden:invisible"
              >
                {emptyBoard
                  ? paintCells
                    ? t("notice.noneOnGrid")
                    : t("notice.noneInPanel")
                  : isDisconnected
                    ? t("notice.disconnected", { count: formatNumber(boardDiag.componentCount) })
                    : hasPinch
                      ? t("notice.pinch")
                      : offCellsIssue}
              </p>
            ) : (
              shown &&
              !previewable &&
              blocking && (
                <p className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm" role="status">
                  {common("lastValid")}
                </p>
              )
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          setView={setView}
          showDimensions={showDimensions}
          setShowDimensions={setShowDimensions}
          editTools={
            state.part === "board" ? (
              <>
                <ActionTooltip
                  label={t("tools.cells.label")}
                  description={t("tools.cells.description")}
                  shortcut="Esc"
                >
                  <Button
                    size="sm"
                    variant={paintCells ? "default" : "ghost"}
                    aria-pressed={paintCells}
                    className="gap-1.5 px-2"
                    onClick={() => setBoardMode((m) => (m === "cells" ? "none" : "cells"))}
                  >
                    <HugeiconsIcon icon={Grid2X2Icon} className="size-3.5" />
                    <span>{t("tools.cells.label")}</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip
                  label={t("tools.cuts.label")}
                  description={canCut ? t("tools.cuts.ready") : offCellsIssue ? t("tools.cuts.fixCells") : t("tools.cuts.needTwo")}
                  shortcut={canCut ? "Esc" : undefined}
                >
                  <Button
                    size="sm"
                    variant={editCuts ? "default" : "ghost"}
                    aria-pressed={editCuts}
                    disabled={!canCut}
                    className="gap-1.5 px-2"
                    onClick={() => setBoardMode((m) => (m === "cuts" ? "none" : "cuts"))}
                  >
                    <HugeiconsIcon icon={Scissor01Icon} className="size-3.5" />
                    <span>{t("tools.cuts.label")}</span>
                  </Button>
                </ActionTooltip>
              </>
            ) : undefined
          }
        />
      </PreviewPane>
    </Workbench>
  )
}
