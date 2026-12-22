import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent } from "react"
import { useOpenPart, useRoutePart } from "@/shared/ui/editorRoute"
import {
  ActionTooltip,
  ExportButton,
  ExportDock,
  PreviewStatus,
  PreviewNotice,
  Inspector,
  InspectorBody,
  PreviewPane,
  PreviewStage,
  PreviewGuidance,
  PreviewHint,
  ViewportControls,
  Workbench,
  type WorkbenchBedStatus,
  type WorkbenchSummary,
} from "@/shared/ui/Workbench"

import type { GridSplitPlan } from "@/shared/grid/split"
import { CutOverlayLayer } from "@/shared/ui/CutOverlayLayer"
import { DrawerMarginOverlay } from "./DrawerMarginOverlay"
import { BaseplatePanelView, PruneNotice } from "./BaseplatePanel"
import { BinPanel } from "./BinPanel"
import { LidPanel } from "./LidPanel"
import { DrawersPanel } from "./DrawersPanel"
import { Segmented } from "./controls"
import { CompartmentOverlay } from "./CompartmentOverlay"
import { CutoutOverlay, type CutoutSelection, type CutoutTarget } from "./CutoutOverlay"
import {
  DiagnosticHighlightOverlay,
  diagnosticHighlightFromFocus,
  resolveActiveDiagnosticHighlight,
  type DiagnosticHighlightState,
} from "./DiagnosticHighlightOverlay"
import { DividerOverlay, wallBuiltZ, wallShownBySection, type AxisMode, type DividerSelection } from "./DividerOverlay"
import { PocketEditorOverlay, pocketEditorMessages, resolvePocketEditorTarget } from "./PocketEditor"
import { PocketOverlay } from "./PocketOverlay"
import { pocketFillUpdate, pocketItemUpdate, type PocketSelection } from "./PocketPanel"
import {
  addCompartmentPocket,
  plateCellsModeTitle,
  plateCutsModeTitle,
  plateResizeModeTitle,
  plateViewportModeHint,
  resolveViewportMode,
  type PlateViewportMode,
  type PocketFix,
  type PocketRefusal,
  revealPocketEditor,
  labelTextOnlyErrors,
  shouldMountCompartmentOverlay,
  shouldMountCutOverlay,
  shouldMountCutoutOverlay,
  shouldMountDividerOverlay,
  resizeModeHint,
  resizeModeTitle,
  shouldMountPlatePaintOverlay,
  shouldMountPlateResizeOverlay,
  shouldMountResizeOverlay,
  viewportModeHint,
  type ViewportMode,
} from "./viewportModes"
import { activePruneNotice, panelResize, reconcilePruneNotice, type PruneNoticeState } from "./platePrune"
import { ResizeOverlay } from "./ResizeOverlay"
import { commitPaint, shownPlateOf, type ShownPlate } from "./cellPaint"
import { PlatePaintOverlay } from "./PlatePaintOverlay"
import { applyBinResize, binResizeModel, commitPlateResize, commitResize, plateFittedAxes, plateResizeModel, resizeFrameBounds, type ResizeEdit } from "./resizeHandles"
import { SetSheet } from "./SetSheet"
import { SectionAdjuster, SectionControl } from "./SectionControl"
import { SECTION_OFF, resolveSection, sectionReducer, type Vec3 } from "@/shared/ui/sectionPlane"
import { ExportProgressRow, download, useExportRunner } from "@/shared/ui/useExportRunner"
import { usePartSet } from "./usePartSet"
import { session } from "./session"
import { useBedArea } from "@/shared/bed/useBedArea"
import { isDefaultPart, isDefaultPlate, jumpToSection, partReadout } from "./workbench"
import { useHistory, type History } from "@/shared/ui/useHistory"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import { Viewport, partsBounds, type CameraView, type ViewPart } from "@/shared/ui/Viewport"
import type { Trace } from "@/shared/timing/previewTimer"
import { Badge } from "@/components/ui/badge"
import {
  Add01Icon,
  Archive02Icon,
  ArrowDown01Icon,
  ArrowExpandDiagonal01Icon,
  CropIcon,
  Cursor01Icon,
  Grid2X2Icon,
  Layers01Icon,
  Layout01Icon,
  Scissor01Icon,
  Square01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatCount, formatNumber } from "@/shared/format"
import { baseplateSummary, type BaseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_LID, type LidParams } from "@/tools/gridfinity/core/lid"
import { DEFAULT_DRAWERS, withDrawersBedArea, type DrawersParams } from "@/tools/gridfinity/core/drawers"
import { DEFAULT_BASEPLATE, baseplateHeight, occupiedMask, plateGridChecks, splitInput, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { connectedComponents } from "@/shared/grid/mask"
import { splitPaddings } from "@/tools/gridfinity/core/split"
import { PITCH } from "@/tools/gridfinity/core/spec"
import { bedLabel } from "@/shared/bed/bedArea"
import {
  DEFAULT_BIN,
  binEnvelope,
  binPockets,
  cavityContext,
  dividerTop,
  footCount,
  limitFloorToHeight,
  pocketSurface,
  pruneCompartmentOverrides,
  removableIds,
  withDividerCutout,
  withWallCutout,
  setWallMode,
  wallModeOf,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import {
  halfCellLines,
  removeWall,
  removeWallLoss,
  setWallPosition,
  splitEqual,
  splitLeaf,
  compartments,
  walls,
  withIds,
  type Axis,
  type Compartment,
  type Layout,
  type LayoutContext,
  type Path,
  type Wall,
} from "@/tools/gridfinity/core/layout"
import type { WallCutout, WallSide } from "@/tools/gridfinity/core/cutouts"
import type { PocketItem, PocketShape } from "@/tools/gridfinity/core/pockets"
import type { BedArea } from "@/shared/bed/bedArea"
import type { ScoopStyle } from "@/tools/gridfinity/core/scoops"
import type { TabStyle } from "@/tools/gridfinity/core/tabs"
import { partLabel } from "@/tools/gridfinity/core/project/naming"
import { partObjects } from "@/tools/gridfinity/core/project/objects"
import { certified, fieldKey, type EntityRef, type Repair } from "@/tools/gridfinity/core/project/diagnostics"
import { binEditKey } from "@/tools/gridfinity/core/project/binRules"
import { repairUpdate } from "./repairs"
import type { StoredPart } from "@/tools/gridfinity/core/project/part"
import { preflight } from "@/tools/gridfinity/core/project/preflight"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { diagnosticText, useMessageText, type Translate } from "./messageText"
import type { MessageList } from "@/tools/gridfinity/core/errors"
import { DiagnosticsContext, type DiagnosticsUI, type FocusOptions, type FocusRequest } from "./diagnosticsContext"
import { DiagnosticSummary } from "./Diagnostics"
import { BedFitNotice } from "./BedFit"
import { MAX_SET_ENTRIES, addEntry, decodeSet, encodeSet, setTotals, type PartSet } from "@/tools/gridfinity/core/project/set"
import { snapshotPart, type PartSnapshot } from "@/tools/gridfinity/core/project/snapshot"
import { useTextFont } from "./useTextFont"
import { withFonts } from "@/shared/text/fonts"
import { acceptPreview } from "@/shared/ui/previewSequence"
import { freezeSnapshot, revisionOf } from "./revision"
import { ControlDragContext, type ControlDrag } from "@/shared/ui/controlDrag"
import { getGeometryClient } from "@/tools/gridfinity/worker/client"
import type { ExportFormat } from "@/tools/gridfinity/worker/encode"
import { causeMessages, failureOf } from "@/tools/gridfinity/worker/failure"
import type { BuildStats, Failure, NamedMeshData, PartKind, PartSpec } from "@/tools/gridfinity/worker/protocol"
import type { SetExportFormat } from "@/tools/gridfinity/worker/sets"

const COLORS = { body: "#59bfb6", bodyAlt: "#499f9c", accent: "#d9a96b", hardware: "#b8bcc4" }
const GRIDFINITY_PART_IDS: readonly PartKind[] = ["bin", "baseplate", "lid", "drawers"]

function viewParts(parts: readonly NamedMeshData[], openDrawers: boolean): ViewPart[] {
  return parts.map((p) => {
    const base = p.offset
    const exp = openDrawers && p.role === "drawer" ? p.explode : undefined
    const offset: [number, number, number] | undefined =
      base && exp ? [base[0] + exp[0], base[1] + exp[1], base[2] + exp[2]] : (base ?? exp)
    return {
      mesh: p.mesh,
      color:
        p.role === "plate" || p.role === "screw" || p.role === "lid" || p.role === "connector" || p.role === "drawer"
          ? COLORS.accent
          : p.role === "hardware"
            ? COLORS.hardware
            : p.tone === 1
              ? COLORS.bodyAlt
              : COLORS.body,
      offset,
    }
  })
}


function setOverride<T>(map: Record<string, T>, id: string, v: T | undefined): Record<string, T> {
  const rest = Object.fromEntries(Object.entries(map).filter(([k]) => k !== id))
  return v === undefined ? rest : { ...rest, [id]: v }
}

function inTextField(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  if (!t) return false
  return t.isContentEditable || t.closest('input, textarea, select, [contenteditable]') !== null
}

// Match only modal dialogs/sheets, never non-modal 3D popovers (cutout bar, pocket editor) which also use role="dialog".
const MODAL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"], [data-slot="dialog-content"], [data-slot="sheet-content"]'

function inModalDialog(e: KeyboardEvent): boolean {
  const t = e.target as Element | null
  return Boolean(t?.closest(MODAL_DIALOG_SELECTOR)) || Boolean(document.querySelector(MODAL_DIALOG_SELECTOR))
}

export function createViewportModeActions(deps: {
  effectiveMode: ViewportMode
  stored: BinParams
  bedArea: BedArea
  setBin: (update: (p: BinParams) => BinParams, mergeKey?: string) => void
  setViewportMode: (next: ViewportMode) => void
  setSelection: (next: DividerSelection | ((prev: DividerSelection) => DividerSelection)) => void
  setRemoveArmed: (id: string | null) => void
  setPocketSelection: (next: PocketSelection) => void
  setCutoutSelection?: (next: CutoutSelection) => void
  text: Translate
}) {
  const changeViewportMode = (next: ViewportMode) => {
    if (deps.effectiveMode === "dividers" && next !== "dividers") {
      deps.setSelection((s) => (s?.kind === "wall" ? null : s))
      deps.setRemoveArmed(null)
    }
    if (deps.effectiveMode === "cutouts" && next !== "cutouts") {
      deps.setCutoutSelection?.(null)
    }
    if (next === "cutouts") {
      deps.setSelection(null)
      deps.setRemoveArmed(null)
      deps.setPocketSelection(null)
    }
    if (next === "pockets") {
      deps.setSelection(null)
      deps.setRemoveArmed(null)
      deps.setCutoutSelection?.(null)
    }
    if (next === "resize") {
      deps.setSelection(null)
      deps.setRemoveArmed(null)
      deps.setPocketSelection(null)
      deps.setCutoutSelection?.(null)
    }
    deps.setViewportMode(next)
  }

  const insert = (params: BinParams, item: PocketItem) => {
    deps.setBin(() => params)
    deps.setPocketSelection({ kind: "item", id: item.id })
    changeViewportMode("pockets")
  }

  const onAddPocketFromCompartment = (comp: Pick<Compartment, "id" | "rect">): PocketRefusal | null => {
    const res = addCompartmentPocket(deps.stored, comp, deps.bedArea, deps.text)
    if (!res.ok) return { reason: res.reason, fixes: res.fixes }
    insert(res.params, res.item)
    return null
  }

  const applyPocketFix = (fix: PocketFix) => insert(fix.params, fix.item)

  return { changeViewportMode, onAddPocketFromCompartment, applyPocketFix }
}

export function App() {
  const client = getGeometryClient()

  const routePart = useRoutePart(GRIDFINITY_PART_IDS)
  const openPart = useOpenPart()
  const kind: PartKind = routePart ?? "bin"
  const bin = useHistory<BinParams>(DEFAULT_BIN, session.bin)
  const setBinRaw = bin.set
  const plate = useHistory<BaseplateParams>(DEFAULT_BASEPLATE, session.baseplate)
  const lid = useHistory<LidParams>(DEFAULT_LID, session.lid)
  const drawers = useHistory<DrawersParams>(DEFAULT_DRAWERS, session.drawers)
  const plateParams = plate.value
  const setPlateParams = plate.set
  // May lag `kind` and the revision. `intermediate`: accepted during a drag before its revision was current.
  const [shown, setShown] = useState<{ parts: NamedMeshData[]; kind: PartKind; revision: number; intermediate: boolean; plate: ShownPlate | null; trace?: Trace } | null>(null)
  const timer = usePreviewTimer()
  // The build effect takes the trace into the request's own closure, so no later edit can evict it.
  const latestTrace = useRef<{ request: string; trace: Trace } | null>(null)
  const [drawersOpen, setDrawersOpen] = useState(false)
  const shownRevision = useRef(0)
  const [stats, setStats] = useState<BuildStats | null>(null)
  const [previewFailure, setPreviewFailure] = useState<Failure | null>(null)
  const [exportFailure, setExportFailure] = useState<Failure | null>(null)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [meshWarning, setMeshWarning] = useState<MessageList | null>(null)
  const text = useMessageText()
  const exports = useExportRunner({ mapFailure: failureOf })
  const exporting = exports.exporting
  const { bedArea, setBedArea, notice: bedAreaNotice } = useBedArea()
  const partSet = usePartSet()
  const [setOpen, setSetOpen] = useState(false)
  const [setMessage, setSetMessage] = useState<{ text: string; tone: "error" | "warning" } | null>(null)
  const [added, setAdded] = useState<string | null>(null)

  const [viewportMode, setViewportMode] = useState<ViewportMode>("select")
  const [showMargins, setShowMargins] = useState(true)
  const [plateMode, setPlateMode] = useState<PlateViewportMode>("none")
  const [plateNotice, setPlateNotice] = useState<PruneNoticeState | null>(null)
  const [resizeHandlesSeen, setResizeHandlesSeen] = useState(true)
  const viewportTopBarRef = useRef<HTMLDivElement>(null)
  const [viewportTopInset, setViewportTopInset] = useState(0)
  useEffect(() => {
    const el = viewportTopBarRef.current
    if (!el) return
    const update = () => {
      const next = getComputedStyle(el).position === "absolute" ? Math.ceil(el.offsetTop + el.offsetHeight) : 0
      setViewportTopInset((prev) => (prev === next ? prev : next))
    }
    update()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [axisMode, setAxisMode] = useState<AxisMode>("auto")
  const [selection, setSelection] = useState<DividerSelection>(null)
  const [pocketSelection, setPocketSelection] = useState<PocketSelection>(null)
  const [cutoutSelection, setCutoutSelection] = useState<CutoutSelection>(null)
  const [showDimensions, setShowDimensions] = useState(false)
  const [view, setView] = useState<{ mode: CameraView; n: number }>({ mode: "orbit", n: 0 })
  // View state like the camera: never saved, undone or built.
  const [section, dispatchSection] = useReducer(sectionReducer, SECTION_OFF)
  const [sectionOpen, setSectionOpen] = useState(false)
  const cameraProbe = useRef<(() => Vec3) | null>(null)

  // Keep the requested floor so increasing the height restores it.
  const binBuild = useMemo(() => limitFloorToHeight(bin.value).params, [bin.value])
  const plateBuild = useMemo(() => withBedArea(plateParams, bedArea), [plateParams, bedArea])
  const drawersBuild = useMemo(() => withDrawersBedArea(drawers.value, bedArea), [drawers.value, bedArea])
  const part = useMemo<PartSpec>(
    () =>
      kind === "bin"
        ? { kind, params: binBuild }
        : kind === "lid"
          ? { kind, params: lid.value }
          : kind === "drawers"
            ? { kind, params: drawersBuild }
            : { kind, params: plateBuild },
    [kind, binBuild, plateBuild, lid.value, drawersBuild]
  )
  const revision = useMemo(() => revisionOf(part), [part])
  const currentRevision = useRef(revision)
  const setRevision = useMemo(() => revisionOf(partSet.set), [partSet.set])
  const kitRevision = useMemo(() => revisionOf(plateBuild), [plateBuild])
  const currentSetRevision = useRef(setRevision)
  const currentKitRevision = useRef(kitRevision)
  useEffect(() => {
    currentRevision.current = revision
    currentSetRevision.current = setRevision
    currentKitRevision.current = kitRevision
  }, [revision, setRevision, kitRevision])
  // Only a drag started by an editor control through ControlDragContext may show an older revision as pending.
  const kindRef = useRef(kind)
  useEffect(() => {
    kindRef.current = kind
  }, [kind])
  const dragKind = useRef<PartKind | null>(null)
  const [dragging, setDragging] = useState(false)
  const effectiveMode = resolveViewportMode(viewportMode, binBuild)
  const resolvedStoredMode = resolveViewportMode(viewportMode, bin.value)
  if (!dragging && resolvedStoredMode !== viewportMode) {
    setViewportMode(resolvedStoredMode)
  }
  const controlDrag = useMemo<ControlDrag>(
    () => ({
      start: () => {
        dragKind.current = kindRef.current
        setDragging(true)
      },
      end: () => {
        if (dragKind.current === null) return
        dragKind.current = null
        setDragging(false)
      },
    }),
    []
  )
  // Fonts load on first use; every render read of something that depends on them goes through `withFonts`.
  const setBins = useMemo(() => partSet.set.entries.map((e) => (e.part.kind === "bin" ? e.part.params : null)), [partSet.set])
  const fonts = useTextFont([part.kind === "bin" ? part.params : null, ...setBins], attempt)
  const stored = useMemo<StoredPart>(
    () =>
      kind === "bin"
        ? { kind, params: bin.value }
        : kind === "lid"
          ? { kind, params: lid.value }
          : kind === "drawers"
            ? { kind, params: drawers.value }
            : { kind, params: plateParams },
    [kind, bin.value, lid.value, plateParams, drawers.value]
  )
  const [lastEdited, setLastEdited] = useState<string | undefined>(undefined)
  const analysis = useMemo(() => withFonts(fonts, () => analyze(stored, bedArea, { revision, lastEdited })), [stored, bedArea, revision, lastEdited, fonts])
  const valid = certified(analysis, "preview")
  const exportable = certified(analysis, "export")
  const overBudget = analysis.diagnostics.some((d) => d.rule === "project.preflight")
  // No cell on: nothing to build, so no mesh on screen (not the last valid one).
  const plateEmpty = kind === "baseplate" && analysis.diagnostics.some((d) => d.rule === "baseplate.outline" && d.instance === "empty")
  const plateIslands = useMemo(() => (kind === "baseplate" ? analysis.diagnostics.find((d) => d.rule === "baseplate.islands") ?? null : null), [kind, analysis])
  const plateMaskIssue = plateEmpty || plateIslands !== null
  const plateParts = useMemo(
    () => (plateIslands ? connectedComponents(occupiedMask(plateParams), plateParams.cellsX, plateParams.cellsY).length : 1),
    [plateIslands, plateParams]
  )
  const plateSummary = useMemo<BaseplateSummary | null>(() => {
    if (preflight({ kind: "baseplate", params: plateParams }).length) return null
    try {
      return baseplateSummary(plateBuild)
    } catch {
      return null
    }
  }, [plateBuild, plateParams])
  const setFull = partSet.set.entries.length >= MAX_SET_ENTRIES
  const setCount = useMemo(() => withFonts(fonts, () => setTotals(partSet.set, bedArea).objects), [partSet.set, bedArea, fonts])
  // Never another tab's mesh, and nothing for an empty plate.
  const shownParts = useMemo(
    () => (shown && shown.kind === kind && !plateEmpty ? viewParts(shown.parts, shown.kind === "drawers" && drawersOpen) : []),
    [shown, kind, drawersOpen, plateEmpty]
  )
  const shownBounds = useMemo(() => partsBounds(shownParts), [shownParts])
  const sectionPlane = useMemo(() => resolveSection(section, shownBounds), [section, shownBounds])
  const plateSplit = (plateSummary?.plan.pieces.length ?? 1) > 1
  const binObjects = useMemo(() => (kind === "bin" && valid ? (withFonts(fonts, () => partObjects(part, bedArea))?.total ?? 1) : 1), [kind, valid, part, bedArea, fonts])
  const batched = (kind === "baseplate" && plateSplit) || binObjects > 1 || kind === "drawers"

  useLayoutEffect(() => {
    if (!valid) return
    const request = `${revision}:${attempt}`
    if (latestTrace.current?.request === request && !latestTrace.current.trace.recorded) return
    latestTrace.current = { request, trace: timer.begin("worker") }
  }, [valid, revision, attempt, timer])
  useLayoutEffect(() => {
    if (shown?.trace) timer.bind(shown, shown.trace)
  }, [shown, timer])

  // React's StrictMode reruns effects in development: never build the same preview twice.
  const requestedPreview = useRef<string | null>(null)
  useEffect(() => {
    if (!valid) return
    const request = `${revision}:${attempt}`
    if (requestedPreview.current === request) return
    requestedPreview.current = request
    const latest = latestTrace.current
    const trace = latest && latest.request === request ? latest.trace : timer.begin("worker")
    client
      .build(part, "preview", revision)
      .then((res) => {
        const dragging = dragKind.current === part.kind
        if (!res || !acceptPreview({ revision: res.revision ?? 0, ok: true }, { shown: shownRevision.current, current: currentRevision.current, dragging })) return
        shownRevision.current = res.revision ?? 0
        const plate = part.kind === "baseplate" ? shownPlateOf(part.params) : null
        timer.addJobs(trace, res.jobs ?? [])
        setShown({ parts: res.parts, kind: part.kind, revision: res.revision ?? 0, intermediate: res.revision !== currentRevision.current, plate, trace })
        setStats(res.stats)
        setMeshWarning(res.warning ?? null)
        if (res.revision === currentRevision.current) setPreviewFailure(null)
      })
      .catch((e: Error) => {
        if (e.name === "AbortError") return
        const failure = failureOf(e)
        if (!acceptPreview({ revision: failure.revision ?? revision, ok: false }, { shown: shownRevision.current, current: currentRevision.current })) return
        setPreviewFailure({ ...failure, revision: failure.revision ?? revision })
      })
  }, [client, part, valid, revision, attempt, timer])

  const currentFailure = previewFailure && previewFailure.revision === revision ? previewFailure : null

  const retryPreview = useCallback(() => {
    client.resetPreviewWorkers()
    setPreviewFailure(null)
    setAttempt((n) => n + 1)
  }, [client])

  /** A failed preview of the same revision does not block an export: its own checks decide. */
  async function runExport(
    start: Parameters<typeof exports.run>[0],
    asked = revision,
    current = currentRevision,
    note = "O arquivo corresponde à peça como estava quando a exportação começou."
  ): Promise<{ ok: true; warning?: string } | null> {
    setExportFailure(null)
    setExportNote(null)
    const out = await exports.run(start)
    if (out.ok) {
      if (current.current !== asked) setExportNote(note)
      return out
    }
    if ("error" in out) setExportFailure(out.failure ?? { operation: 0, stage: "build", messages: causeMessages(new Error(out.error)), retryable: true })
    return null
  }

  // The export runner shows warnings as text; the meshes' own warning stays a message list.
  const exported = <R extends { warning?: MessageList }>(r: R) => ({ ...r, warning: r.warning?.length ? text(r.warning) : undefined })

  async function exportFile(format: ExportFormat) {
    const target = freezeSnapshot(part)
    let warning: MessageList | undefined
    const out = await runExport((o) => client.exportFile(target, format, bedArea, { ...o, revision }).then((r) => ((warning = r.warning), exported(r))))
    if (out) setMeshWarning(warning ?? null)
  }

  async function exportClipKit() {
    const target: PartSpec = freezeSnapshot({ kind: "baseplate", params: plateBuild })
    const asked = kitRevision
    let warning: MessageList | undefined
    const out = await runExport(
      (o) => client.exportClipCoupon(target, { ...o, revision: asked }).then((r) => ((warning = r.warning), exported(r))),
      asked,
      currentKitRevision,
      "O kit corresponde à base como estava quando a exportação começou."
    )
    if (out) setMeshWarning(warning ?? null)
  }

  async function exportSet(format: SetExportFormat) {
    setSetMessage(null)
    const target = freezeSnapshot(partSet.set)
    const asked = setRevision
    const out = await exports.run((o) => client.exportSet(target, format, bedArea, { ...o, revision: asked }).then(exported))
    if (out.ok) {
      const changed = currentSetRevision.current !== asked ? "O arquivo corresponde ao conjunto como estava quando a exportação começou." : ""
      const shown = [out.warning, changed].filter(Boolean).join(" ")
      setSetMessage(shown ? { text: shown, tone: "warning" } : null)
    } else if ("error" in out) setSetMessage({ text: out.failure ? text(out.failure.messages) : out.error, tone: "error" })
  }

  function addCurrentToSet() {
    // The stored parameters (a bin keeps its requested floor); the set normalizes them only to count and build.
    const snap = snapshotPart(stored)
    partSet.update((s) => addEntry(s, snap))
    setAdded(snap.name)
  }

  const setButton = useRef<HTMLButtonElement>(null)
  const setOpener = useRef<HTMLElement | null>(null)
  function openSet(e: MouseEvent<HTMLElement>) {
    setOpener.current = e.currentTarget
    setSetOpen(true)
    setAdded(null)
  }
  const returnFocus = useCallback(() => (setOpener.current?.isConnected ? setOpener.current : setButton.current), [])

  async function readSetFile(file: File): Promise<PartSet | string> {
    try {
      return decodeSet(JSON.parse(await file.text()))
    } catch (e) {
      return e instanceof SyntaxError ? "O arquivo não é um JSON válido." : text(causeMessages(e))
    }
  }

  // Resolve each wall by stable ID against the layout the edit receives, so a stale selection cannot address another wall.
  const { begin, commit, cancel, undo: historyUndo, redo: historyRedo } = bin
  // Every bin change also drops overrides of vanished compartments in the same history entry, so undo brings them back.
  const setBin = useCallback(
    (update: (p: BinParams) => BinParams, mergeKey?: string) => {
      const edited = binEditKey(mergeKey)
      if (edited) setLastEdited(edited)
      setBinRaw((p) => pruneCompartmentOverrides(update(p)), mergeKey)
    },
    [setBinRaw]
  )
  const [removeArmed, setRemoveArmed] = useState<string | null>(null)
  const select = useCallback((s: DividerSelection) => {
    setSelection(s)
    setRemoveArmed(null)
  }, [])
  const dropSelections = useCallback(() => {
    select(null)
    setCutoutSelection(null)
  }, [select])
  const resetView = useCallback(() => {
    // A view asked for with nothing to frame stays pending in the camera; start over in orbit.
    setView((v) => ({ mode: "orbit", n: v.n }))
    dropSelections()
    dispatchSection({ type: "reset" })
    setSectionOpen(false)
  }, [dropSelections])
  const { set: setPlateRaw } = plate
  const { set: setLidRaw } = lid
  const { set: setDrawersRaw } = drawers
  const openInEditor = useCallback(
    (snap: PartSnapshot) => {
      if (snap.kind === "bin") setBinRaw(() => snap.params)
      else if (snap.kind === "lid") setLidRaw(() => snap.params)
      else if (snap.kind === "drawers") setDrawersRaw(() => snap.params)
      else setPlateRaw(() => snap.params)
      setPocketSelection(null)
      setSetOpen(false)
      if (snap.kind === kind) resetView()
      else openPart?.(snap.kind)
    },
    [setBinRaw, setPlateRaw, setLidRaw, setDrawersRaw, kind, resetView, openPart]
  )
  const { undo: plateUndo, redo: plateRedo } = plate
  const { undo: lidUndo, redo: lidRedo } = lid
  const { undo: drawersUndo, redo: drawersRedo } = drawers
  const undo = useCallback(() => {
    if (kind === "baseplate") plateUndo()
    else if (kind === "lid") lidUndo()
    else if (kind === "drawers") drawersUndo()
    else historyUndo()
    dropSelections()
  }, [kind, plateUndo, lidUndo, drawersUndo, historyUndo, dropSelections])
  const redo = useCallback(() => {
    if (kind === "baseplate") plateRedo()
    else if (kind === "lid") lidRedo()
    else if (kind === "drawers") drawersRedo()
    else historyRedo()
    dropSelections()
  }, [kind, plateRedo, lidRedo, drawersRedo, historyRedo, dropSelections])
  const canUndo = kind === "baseplate" ? plate.canUndo : kind === "lid" ? lid.canUndo : kind === "drawers" ? drawers.canUndo : bin.canUndo
  const canRedo = kind === "baseplate" ? plate.canRedo : kind === "lid" ? lid.canRedo : kind === "drawers" ? drawers.canRedo : bin.canRedo
  const isCurrentDefault = useMemo(() => isDefaultPart(kind, bin.value, plateParams, lid.value, drawers.value), [kind, bin.value, plateParams, lid.value, drawers.value])
  const current: Pick<History<unknown>, "recovered" | "settle" | "isolate"> = kind === "baseplate" ? plate : kind === "lid" ? lid : kind === "drawers" ? drawers : bin
  const kindDefault = kind === "baseplate" ? DEFAULT_BASEPLATE : kind === "lid" ? DEFAULT_LID : kind === "drawers" ? DEFAULT_DRAWERS : DEFAULT_BIN
  const draftRecovered = kind === "baseplate"
    ? plate.recovered !== undefined && !isDefaultPlate(plate.recovered)
    : current.recovered !== undefined && JSON.stringify(current.recovered) !== JSON.stringify(kindDefault)
  const resetCurrentPart = useCallback(() => {
    if (kind === "baseplate") setPlateRaw(() => DEFAULT_BASEPLATE)
    else if (kind === "lid") setLidRaw(() => DEFAULT_LID)
    else if (kind === "drawers") setDrawersRaw(() => DEFAULT_DRAWERS)
    else setBinRaw(() => DEFAULT_BIN)
    dropSelections()
    setPocketSelection(null)
  }, [kind, setPlateRaw, setLidRaw, setDrawersRaw, setBinRaw, dropSelections])
  const editWall = useCallback(
    (id: string, f: (l: Layout, w: Wall, ctx: LayoutContext) => Layout, mergeKey?: string) =>
      setBin((p) => {
        const ctx = cavityContext(p)
        const l = withIds(p.layout)
        const w = walls(l, ctx).find((x) => x.id === id)
        return w ? { ...p, layout: f(l, w, ctx) } : p
      }, mergeKey),
    [setBin]
  )
  const onSplit = useCallback(
    (path: Path, axis: Axis, pos: number) => {
      setBin((p) => ({ ...p, layout: splitLeaf(p.layout, path, axis, pos, cavityContext(p)) }))
      select(null)
    },
    [setBin, select]
  )
  const onWallMove = useCallback(
    (id: string, pos: number) => editWall(id, (l, w, ctx) => setWallPosition(l, w.path, w.index, pos, ctx)),
    [editWall]
  )
  const onSetWallPosition = useCallback(
    (id: string, pos: number) => editWall(id, (l, w, ctx) => setWallPosition(l, w.path, w.index, pos, ctx), "wall-position"),
    [editWall]
  )
  const removeLoss = useCallback(
    (id: string) => {
      const ctx = cavityContext(binBuild)
      const l = withIds(binBuild.layout)
      const w = walls(l, ctx).find((x) => x.id === id)
      return w ? removeWallLoss(l, w.path, w.index, ctx) : 0
    },
    [binBuild]
  )
  const onRequestRemove = useCallback(
    (id: string) => {
      if (removeLoss(id) > 0 && removeArmed !== id) {
        setRemoveArmed(id)
        return
      }
      editWall(id, (l, w, ctx) => removeWall(l, w.path, w.index, ctx))
      select(null)
    },
    [removeLoss, removeArmed, editWall, select]
  )
  const onDragStart = useCallback(() => {
    controlDrag.start()
    begin()
  }, [controlDrag, begin])
  const onDragEnd = useCallback(
    (mode: "commit" | "revert") => {
      controlDrag.end()
      if (mode === "commit") commit()
      else cancel()
    },
    [controlDrag, commit, cancel]
  )
  const [dividerDragging, setDividerDragging] = useState(false)
  const onDividerDragStart = useCallback(() => {
    setDividerDragging(true)
    onDragStart()
  }, [onDragStart])
  const onDividerDragEnd = useCallback(
    (mode: "commit" | "revert") => {
      setDividerDragging(false)
      onDragEnd(mode)
    },
    [onDragEnd]
  )
  // Also while the parameters are invalid, so a pocket drag crossing an invalid position keeps its overlay.
  const placedPockets = useMemo(() => {
    if (preflight({ kind: "bin", params: binBuild }).length) return []
    try {
      return binPockets(binBuild)
    } catch {
      return []
    }
  }, [binBuild])
  const onPocketMove = useCallback(
    (id: string, x: number, y: number) => setBin(pocketItemUpdate(id, { x, y }), `pocketItems.${id}.move`),
    [setBin]
  )
  const onPocketResize = useCallback(
    (id: string, patch: Partial<PocketShape>, key: string) => setBin(pocketItemUpdate(id, patch), `pocketItems.${id}.${key}`),
    [setBin]
  )
  const viewportActions = useMemo(
    () =>
      createViewportModeActions({
        effectiveMode,
        stored: bin.value,
        bedArea,
        setBin,
        setViewportMode,
        setSelection,
        setRemoveArmed,
        setPocketSelection,
        setCutoutSelection,
        text,
      }),
    [effectiveMode, bin.value, bedArea, setBin, text]
  )
  const changeViewportMode = viewportActions.changeViewportMode
  const onSplitCompartmentEqual = useCallback(
    (path: Path, axis: Axis, count: number) => {
      setBin((p) => ({ ...p, layout: splitEqual(withIds(p.layout), path, axis, count, cavityContext(p)) }))
      select(null)
    },
    [setBin, select]
  )
  const onSetTabStyle = useCallback(
    (id: string, v: TabStyle | undefined) =>
      setBin((p) => ({ ...p, layout: withIds(p.layout), tabOverrides: setOverride(p.tabOverrides ?? {}, id, v) })),
    [setBin]
  )
  const onSetTabSide = useCallback(
    (id: string, v: WallSide | undefined) =>
      setBin((p) => ({ ...p, layout: withIds(p.layout), tabSideOverrides: setOverride(p.tabSideOverrides ?? {}, id, v) })),
    [setBin]
  )
  const onSetTabText = useCallback(
    (id: string, v: string | undefined) =>
      setBin((p) => ({ ...p, layout: withIds(p.layout), tabTextOverrides: setOverride(p.tabTextOverrides ?? {}, id, v) }), v === undefined ? undefined : `tabTextOverrides.${id}`),
    [setBin]
  )
  const onSetScoopStyle = useCallback(
    (id: string, v: ScoopStyle | undefined) =>
      setBin((p) => ({ ...p, layout: withIds(p.layout), scoopOverrides: setOverride(p.scoopOverrides ?? {}, id, v) })),
    [setBin]
  )
  const onSetScoopSide = useCallback(
    (id: string, v: WallSide | undefined) =>
      setBin((p) => ({ ...p, layout: withIds(p.layout), scoopSideOverrides: setOverride(p.scoopSideOverrides ?? {}, id, v) })),
    [setBin]
  )
  const onAddPocketFromCompartment = viewportActions.onAddPocketFromCompartment
  const onEditPocketFillFromCompartment = useCallback(
    (id: string) => {
      setPocketSelection({ kind: "fill", id })
      changeViewportMode("pockets")
      revealPocketEditor()
    },
    [changeViewportMode]
  )

  const [focus, setFocus] = useState<FocusRequest | null>(null)
  const [diagnosticHighlight, setDiagnosticHighlight] = useState<DiagnosticHighlightState | null>(null)
  const activeDiagnosticHighlight = useMemo(
    () => resolveActiveDiagnosticHighlight(diagnosticHighlight, kind, analysis, valid),
    [diagnosticHighlight, kind, analysis, valid]
  )
  // Undo and part switches must require a new request to highlight it again.
  if (diagnosticHighlight && !activeDiagnosticHighlight) setDiagnosticHighlight(null)
  const analysisRef = useRef(analysis)
  useEffect(() => {
    analysisRef.current = analysis
  }, [analysis])
  const claimed = useRef(0)
  const claim = useCallback((n: number) => {
    if (n <= claimed.current) return false
    claimed.current = n
    return true
  }, [])
  const requestFocus = useCallback((key: string, entity?: EntityRef, opts?: FocusOptions) => {
    setFocus((f) => ({
      key,
      n: (f?.n ?? 0) + 1,
      ...(entity ? { entity } : {}),
      ...(opts?.entities ? { entities: opts.entities } : {}),
      ...(opts?.label ? { label: opts.label } : {}),
      ...(opts?.severity ? { severity: opts.severity } : {}),
      ...(opts?.diagnostic ? { diagnostic: opts.diagnostic } : {}),
    }))
    const nextHighlight = diagnosticHighlightFromFocus(kindRef.current, key, entity, opts, analysisRef.current)
    if (nextHighlight) setDiagnosticHighlight(nextHighlight)
    if (key === "bin.tabTextOverrides" && entity?.kind === "compartment") {
      changeViewportMode("select")
      select({ kind: "compartment", id: entity.id })
    }
  }, [setDiagnosticHighlight, changeViewportMode, select])

  const onEnableCutout = useCallback(
    (target: CutoutTarget) => {
      if (target.kind === "outer") {
        setBin((p) => withWallCutout(p, target.side, { enabled: true }))
      } else {
        setBin((p) => withDividerCutout(p, target.wallId, { enabled: true }))
      }
    },
    [setBin]
  )
  const onChangeCutout = useCallback(
    (target: CutoutTarget, patch: Partial<WallCutout>) => {
      const suffix = Object.keys(patch).sort().join()
      if (target.kind === "outer") {
        setBin((p) => withWallCutout(p, target.side, patch), `wallCutouts.${target.side}.${suffix}`)
      } else {
        setBin((p) => withDividerCutout(p, target.wallId, patch), `dividerCutouts.${target.wallId}.${suffix}`)
      }
    },
    [setBin]
  )
  const onDisableCutout = useCallback(
    (target: CutoutTarget) => {
      if (target.kind === "outer") {
        setBin((p) => withWallCutout(p, target.side, { enabled: false }))
      } else {
        setBin((p) => withDividerCutout(p, target.wallId, { enabled: false }))
      }
      setCutoutSelection(null)
    },
    [setBin]
  )
  const onOpenCutoutInPanel = useCallback(
    (target: CutoutTarget) => {
      if (target.kind === "outer") {
        requestFocus("bin.wallCutouts", { kind: "side", id: target.side }, { highlight: false })
        if (!jumpToSection("sec-bin-recortes")) jumpToSection("sec-bin-paredes")
      } else {
        select({ kind: "wall", id: target.wallId })
        requestFocus("bin.dividerCutouts", { kind: "wall", id: target.wallId }, { highlight: false })
        jumpToSection("sec-bin-divisorias")
      }
    },
    [requestFocus, select]
  )
  const onEditDividerCutoutIn3D = useCallback(
    (wallId: string) => {
      changeViewportMode("cutouts")
      setCutoutSelection({ kind: "divider", wallId })
    },
    [changeViewportMode]
  )
  const applyRepair = useCallback(
    (r: Repair) => {
      // Bound to its revision: a stale press does nothing. Its own history step, never merged with the last edit.
      if (r.revision !== revision) return
      if (stored.kind === "bin") setBinRaw(repairUpdate(r, "bin", revision, currentRevision.current, stored.params))
      else if (stored.kind === "lid") setLidRaw(repairUpdate(r, "lid", revision, currentRevision.current, stored.params))
      else if (stored.kind === "drawers") setDrawersRaw(repairUpdate(r, "drawers", revision, currentRevision.current, stored.params))
      else {
        const repair = repairUpdate(r, "baseplate", revision, currentRevision.current, stored.params)
        const next = repair(stored.params)
        if (next.cellsX !== stored.params.cellsX || next.cellsY !== stored.params.cellsY) {
          const resize = panelResize(stored.params, () => next, setPlateNotice)
          setPlateRaw(p => p === stored.params ? resize(p) : p)
        } else setPlateRaw(repair)
      }
    },
    [revision, stored, setBinRaw, setLidRaw, setDrawersRaw, setPlateRaw]
  )
  const leaveVase = useCallback(() => setBin((p) => ({ ...p, vaseMode: false })), [setBin])
  const editPlate = useCallback(
    (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => {
      if (mergeKey && /^[a-zA-Z]+$/.test(mergeKey)) setLastEdited(`baseplate.${mergeKey}`)
      setPlateParams(update, mergeKey)
    },
    [setPlateParams]
  )
  const plateNoticeNow = reconcilePruneNotice(plateNotice, plateParams)
  if (plateNoticeNow !== plateNotice) setPlateNotice(plateNoticeNow)
  const editLid = useCallback(
    (update: (p: LidParams) => LidParams, mergeKey?: string) => {
      if (mergeKey && /^[a-zA-Z]+$/.test(mergeKey)) setLastEdited(`lid.${mergeKey}`)
      setLidRaw(update, mergeKey)
    },
    [setLidRaw]
  )
  const editDrawers = useCallback(
    (update: (p: DrawersParams) => DrawersParams, mergeKey?: string) => {
      if (mergeKey && /^[a-zA-Z]+$/.test(mergeKey)) setLastEdited(`drawers.${mergeKey}`)
      setDrawersRaw(update, mergeKey)
    },
    [setDrawersRaw]
  )
  const diagnosticsUI = useMemo<DiagnosticsUI>(
    () => ({ analysis, focus, requestFocus, claim, applyRepair, leaveVase, leaveSolid: () => setBin((p) => ({ ...p, solid: false })), dragging }),
    [analysis, focus, requestFocus, claim, applyRepair, leaveVase, setBin, dragging]
  )

  const hasBinPreview = shown?.kind === "bin"
  const ctx = cavityContext(binBuild)
  const binOver = useMemo(() => preflight({ kind: "bin", params: bin.value }).length > 0, [bin.value])
  const labelTextOnly = useMemo(() => labelTextOnlyErrors(analysis), [analysis])
  const showCompartmentOverlay = shouldMountCompartmentOverlay({
    kind,
    solid: binBuild.solid,
    binOver,
    hasBinPreview,
    valid,
    labelTextOnly,
    mode: effectiveMode,
  })
  const showDividerOverlay = shouldMountDividerOverlay({
    kind,
    solid: binBuild.solid,
    binOver,
    hasBinPreview,
    valid,
    dividerDragging,
    mode: effectiveMode,
  })
  const showResizeOverlay = shouldMountResizeOverlay({ kind, hasBinPreview, mode: effectiveMode })
  const resizeModel = useMemo(() => binResizeModel(binBuild), [binBuild])
  // An invalid or over-budget size keeps the last valid mesh, so the view buttons frame the requested size too.
  const resizeFrame = useMemo(() => (showResizeOverlay ? resizeFrameBounds(shownBounds, resizeModel) : null), [showResizeOverlay, shownBounds, resizeModel])
  const onResize = useCallback((edit: ResizeEdit) => commitResize({ begin, commit }, setBin, edit, applyBinResize), [begin, commit, setBin])
  const hasPlatePreview = shown?.kind === "baseplate"
  const plateFit = plateFittedAxes(plateParams)
  const showPlateResizeOverlay = shouldMountPlateResizeOverlay({ kind, hasPlatePreview, mode: plateMode })
  const plateModel = useMemo(() => plateResizeModel(plateParams), [plateParams])
  const plateFrameBounds = useMemo(() => resizeFrameBounds(shownBounds, plateModel), [shownBounds, plateModel])
  const plateResizeFrame = showPlateResizeOverlay ? plateFrameBounds : null
  const { begin: plateBegin, commit: plateCommit } = plate
  const onPlateResize = useCallback(
    (edit: ResizeEdit) => commitPlateResize({ begin: plateBegin, commit: plateCommit }, editPlate, plateParams, edit, setPlateNotice),
    [plateParams, plateBegin, plateCommit, editPlate]
  )
  const plateOver = useMemo(() => preflight({ kind: "baseplate", params: plateParams }).length > 0, [plateParams])
  // An empty plate has no mesh, but its grid is still where cells are turned on.
  // The grid needs no mesh: an empty plate, or a request that does not build after another tab's preview, is still painted.
  const plateGridOk = kind === "baseplate" && !plateOver && !plateGridChecks(plateParams).length
  const showPlatePaintOverlay = shouldMountPlatePaintOverlay({ kind, hasPlatePreview: hasPlatePreview || plateGridOk, overBudget: plateOver, maskIssue: plateMaskIssue, mode: plateMode })
  // Only a request that builds is compared with the mesh: over a stale mesh only the stroke is tinted.
  const shownPlate = plateEmpty || !valid ? null : (shown?.plate ?? null)
  const [platePainting, setPlatePainting] = useState(false)
  const onPlatePaint = useCallback(
    (offCells: [number, number][]) => {
      setPlateNotice(null)
      commitPaint({ begin: plateBegin, commit: plateCommit }, editPlate, offCells)
    },
    [plateBegin, plateCommit, editPlate]
  )
  const plateActive = useMemo(
    () => (plateGridOk ? occupiedMask(plateParams).filter(Boolean).length : 0),
    [plateGridOk, plateParams]
  )
  const canCutPlate = plateActive > 1 && !plateMaskIssue
  const plateModeShown: PlateViewportMode = plateMode === "cuts" && !canCutPlate ? "none" : plateMode
  const showCutOverlay = shouldMountCutOverlay({
    kind,
    hasPlatePreview,
    valid,
    hasSummary: plateSummary !== null,
    canCut: canCutPlate,
    maskIssue: plateMaskIssue,
    split: plateSplit,
    mode: plateModeShown,
  })
  const plateCutOverlay = useMemo(() => {
    if (!showCutOverlay || !plateSummary) return null
    const input = splitInput(withBedArea(plateParams, bedArea))
    const pad = splitPaddings(input)
    const mask = occupiedMask(plateParams)
    const gridPlan: GridSplitPlan = {
      cutsX: plateSummary.plan.cutsX,
      cutsY: plateSummary.plan.cutsY,
      cols: plateSummary.plan.cols,
      rows: plateSummary.plan.rows,
      pieces: plateSummary.plan.pieces.map((p) => ({
        col: p.col,
        row: p.row,
        number: p.number,
        cellX: p.cellX,
        cellY: p.cellY,
        cells: p.cells.map((idx): [number, number] => [idx % plateParams.cellsX, Math.floor(idx / plateParams.cellsX)]),
        x0: p.x0,
        x1: p.x1,
        y0: p.y0,
        y1: p.y1,
        width: p.x1 - p.x0,
        depth: p.y1 - p.y0,
        fits: p.fits,
      })),
    }
    return { plan: gridPlan, padX: pad.x, padY: pad.y, mask, zTop: baseplateHeight(plateParams) }
  }, [showCutOverlay, plateSummary, plateParams, bedArea])
  const plateViewportNotice = kind === "baseplate" ? activePruneNotice(plateNoticeNow, plateParams, "viewport") : null
  const showCutoutOverlay = shouldMountCutoutOverlay({
    kind,
    solid: binBuild.solid,
    binOver,
    hasBinPreview,
    mode: effectiveMode,
  })
  const hasEditableBin = kind === "bin" && !binBuild.solid && !binOver && hasBinPreview
  const layoutWithIds = useMemo(() => (binOver ? binBuild.layout : withIds(binBuild.layout)), [binBuild.layout, binOver])
  const removableSet = useMemo(() => new Set(binOver ? [] : removableIds(binBuild)), [binBuild, binOver])
  // Delete in the viewport only removes what is seen; a removable plate ends below the fixed dividers.
  const selectedWallShown = useMemo(
    () =>
      selection?.kind !== "wall" ||
      binOver ||
      wallShownBySection(sectionPlane, selection.id, layoutWithIds, cavityContext(binBuild), wallBuiltZ(binBuild, removableSet.has(selection.id))),
    [selection, binOver, sectionPlane, layoutWithIds, binBuild, removableSet]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDiagnosticHighlight(null)
      if (inTextField(e) || inModalDialog(e)) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault()
        redo()
      } else if (kind === "bin" && effectiveMode === "dividers" && (e.key === "Delete" || e.key === "Backspace") && selection?.kind === "wall") {
        e.preventDefault()
        if (selectedWallShown) onRequestRemove(selection.id)
      } else if (kind === "bin" && effectiveMode === "cutouts" && (e.key === "Delete" || e.key === "Backspace") && cutoutSelection) {
        e.preventDefault()
        onDisableCutout(cutoutSelection)
      } else if (e.key === "Escape") {
        if (kind === "baseplate") setPlateMode("none")
        select(null)
        if (kind === "bin" && effectiveMode === "pockets") setPocketSelection(null)
        if (kind === "bin" && effectiveMode === "cutouts") setCutoutSelection(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [kind, effectiveMode, undo, redo, selection, cutoutSelection, onRequestRemove, onDisableCutout, select, selectedWallShown])

  const grid = useMemo(
    // Half a foot pitch: 21 mm, or 21 / k with sub-grid feet.
    () => {
      if (binOver) return { x: [], y: [] }
      const k = binBuild.footDivision ?? 1
      return {
        x: halfCellLines(footCount(binBuild.cellsX, k), 42 / k),
        y: halfCellLines(footCount(binBuild.cellsY, k), 42 / k),
      }
    },
    [binBuild.cellsX, binBuild.cellsY, binBuild.footDivision, binOver]
  )

  const modeHint =
    kind === "bin"
      ? viewportModeHint(effectiveMode, {
          solid: binBuild.solid,
          vaseMode: binBuild.vaseMode,
          pocketCount: bin.value.pocketItems.length + Object.keys(bin.value.pocketFills).length,
          canEditDividers: hasEditableBin,
          canEditCutouts: hasEditableBin,
          heightInMm: binBuild.heightMode !== "units",
        })
      : kind === "baseplate"
        ? plateViewportModeHint(plateMode, { fit: plateFit, overBudget: plateOver })
        : null
  const hideModeHint = kind === "bin"
    ? (effectiveMode === "select" || effectiveMode === "dividers") && !valid && !dividerDragging
    : plateMode !== plateModeShown || (plateMode === "cells" && plateMaskIssue)
  const viewportHint = showResizeOverlay
    ? resizeModeHint(modeHint, { handlesSeen: resizeHandlesSeen, editable: resizeModel.fields.some(Boolean) })
    : showPlateResizeOverlay
      ? resizeModeHint(modeHint, { handlesSeen: resizeHandlesSeen, editable: plateModel.fields.some(Boolean) })
      : modeHint
  const binComps = useMemo(() => (binOver ? [] : compartments(layoutWithIds, ctx)), [binOver, layoutWithIds, ctx])
  const binCompartments = binOver ? 1 : binComps.length
  const pocketEditorTarget = useMemo(
    () => (kind === "bin" && effectiveMode === "pockets" && !binOver ? resolvePocketEditorTarget(bin.value.pocketItems ?? [], bin.value.pocketFills ?? {}, binComps, placedPockets, pocketSelection) : null),
    [kind, effectiveMode, binOver, bin.value.pocketItems, bin.value.pocketFills, binComps, placedPockets, pocketSelection]
  )
  const pocketEditorNotes = useMemo(() => (pocketEditorTarget ? pocketEditorMessages(analysis, pocketEditorTarget.entity, text) : []), [analysis, pocketEditorTarget, text])
  const onPocketEditorChange = useCallback(
    (patch: Partial<PocketShape>, key: string) => {
      if (!pocketEditorTarget) return
      const { id } = pocketEditorTarget
      if (pocketEditorTarget.kind === "item") setBin(pocketItemUpdate(id, patch), `pocketItems.${id}.${key}`)
      else setBin(pocketFillUpdate(id, patch), `pocketFills.${id}.${key}`)
    },
    [pocketEditorTarget, setBin]
  )
  const platePieces = plateSummary?.plan.pieces.length ?? 1
  const readout = useMemo(
    () => partReadout(kind, binBuild, plateParams, lid.value, platePieces, binCompartments, drawers.value),
    [kind, binBuild, plateParams, lid.value, platePieces, binCompartments, drawers.value]
  )
  const summary = useMemo<WorkbenchSummary>(
    () => ({
      dimensions: plateEmpty ? "Base vazia" : readout.dimensions,
      details: [...(readout.secondary ? [readout.secondary] : []), ...readout.chips],
    }),
    [readout, plateEmpty]
  )
  const bedStatus = useMemo<WorkbenchBedStatus>(() => {
    const bedDiag = analysis.diagnostics.find((d) => d.rule === "project.bed")
    return { overflows: !!bedDiag, reason: bedDiag ? text(diagnosticText(bedDiag)) : undefined }
  }, [analysis, text])
  const firstErrorDiagnostic = useMemo(
    () => analysis.diagnostics.find((d) => d.severity === "error" && d.fields.length > 0) ?? null,
    [analysis]
  )
  const firstErrorField = firstErrorDiagnostic?.fields[0] ?? null
  return (
    <ControlDragContext.Provider value={controlDrag}>
    <DiagnosticsContext.Provider value={diagnosticsUI}>
    <Workbench
      tool="gridfinity"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={bedStatus}
      summary={summary}
      canUndo={canUndo}
      canRedo={canRedo}
      undo={undo}
      redo={redo}
      reset={resetCurrentPart}
      isDefault={isCurrentDefault}
      actions={
        <Button
          ref={setButton}
          size="default"
          variant="outline"
          onClick={openSet}
          aria-label="Abrir o conjunto"
          title={`Abrir o conjunto (${formatCount(setCount)} ${setCount === 1 ? "peça" : "peças"} para imprimir)`}
        >
          <HugeiconsIcon icon={Layers01Icon} strokeWidth={2} data-icon="inline-start" />
          <span className="max-[370px]:sr-only">Conjunto</span>
          <Badge variant="secondary" className="ml-0.5 h-4.5 px-1.5 text-xs tabular-nums">
            {formatCount(setCount)}
          </Badge>
        </Button>
      }
    >
      <Inspector>
        <FieldResetContext.Provider value={current.isolate}>
        <InspectorBody>
          {bedAreaNotice && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning" role="status">
              {bedAreaNotice}
            </p>
          )}
          {kind === "bin" ? (
            <BinPanel
              params={bin.value}
              onChange={setBin}
              selection={selection}
              onSelect={select}
              pocketSelection={pocketSelection}
              onPocketSelect={setPocketSelection}
              overBudget={overBudget}
              editing={effectiveMode === "dividers"}
              onToggleEditing={() => changeViewportMode(effectiveMode === "dividers" ? "select" : "dividers")}
              onAddedFreePocket={() => changeViewportMode("pockets")}
            />
          ) : kind === "lid" ? (
            <LidPanel params={lid.value} onChange={editLid} />
          ) : kind === "drawers" ? (
            <DrawersPanel params={drawers.value} onChange={editDrawers} />
          ) : (
            <BaseplatePanelView
              params={plateParams}
              summary={plateSummary}
              onChange={editPlate}
              bedArea={bedArea}
              onExportClipKit={exportClipKit}
              clipKitReady={certified(analysis, "coupon")}
              exporting={exporting}
              overBudget={overBudget}
              showMargins={showMargins}
              onShowMargins={setShowMargins}
              pruneNotice={plateNoticeNow}
              onPruneNotice={setPlateNotice}
            />
          )}
        </InspectorBody>
        </FieldResetContext.Provider>
        <ExportDock>
          {kind !== "baseplate" && <BedFitNotice zip={batched} onExportPlain={() => exportFile("3mf")} exporting={exporting || !exportable} />}
          <DiagnosticSummary sizing={plateParams.sizing} />
          <ButtonGroup className="w-full">
            <ExportButton className="flex-1" onClick={() => exportFile("3mf")} disabled={exporting || !exportable}>
              {exporting ? "Gerando…" : "Exportar 3MF"}
            </ExportButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="lg" aria-label="Outros formatos" disabled={exporting || !exportable} className="px-2">
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-72">
                <DropdownMenuItem onSelect={() => exportFile("3mf")}>
                  {batched ? "3MF único (organize as mesas no fatiador)" : "3MF (recomendado)"}
                </DropdownMenuItem>
                {batched && (
                  <DropdownMenuItem disabled={!certified(analysis, "beds")} onSelect={() => exportFile("beds")}>
                    Um 3MF por mesa (.zip, mesa {bedLabel(bedArea)})
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => exportFile("stl")}>STL</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
          {exports.progress && !setOpen && <ExportProgressRow progress={exports.progress} onCancel={exports.cancel} />}
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={addCurrentToSet}
            disabled={!valid || !certified(analysis, "set") || setFull}
            title={setFull ? `O conjunto chegou a ${MAX_SET_ENTRIES} peças, o máximo que o printbench abre de volta.` : "Guardar uma cópia desta peça no conjunto, para exportar várias juntas"}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            Adicionar cópia ao conjunto
          </Button>
          {added && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              “{added}” adicionada ao conjunto ·{" "}
              <button className="underline underline-offset-2" onClick={openSet}>
                ver
              </button>
            </p>
          )}
          {partSet.notice && <p className="text-xs text-warning">{text(partSet.notice)}</p>}
          {meshWarning && meshWarning.length > 0 && <p className="text-xs text-warning">{text(meshWarning)}</p>}
          {exportNote && <p className="text-xs text-muted-foreground">{exportNote}</p>}
          <PreviewStatus previewError={currentFailure ? text(currentFailure.messages) : undefined} exportError={exportFailure ? text(exportFailure.messages) : undefined} onRetry={currentFailure?.retryable ? retryPreview : undefined}>
            {stats ? (
              kind === "baseplate" &&
              shown?.kind === "baseplate" &&
              !plateEmpty &&
              stats.plate && (
                <span className="block">
                  Material: {formatNumber(stats.plate.volume / 1000, 1)} cm³
                  {stats.plate.saved > 0 &&
                    ` · base leve: −${formatNumber(stats.plate.saved / 1000, 1)} cm³ (−${formatNumber((100 * stats.plate.saved) / (stats.plate.volume + stats.plate.saved), 0)} %)`}
                </span>
              )
            ) : (
              valid ? "Carregando motor de geometria…" : "Corrija os parâmetros para gerar a prévia."
            )}
          </PreviewStatus>
        </ExportDock>
      </Inspector>
      <SetSheet
        fonts={fonts}
        open={setOpen}
        onOpenChange={setSetOpen}
        returnFocus={returnFocus}
        set={partSet.set}
        bedArea={bedArea}
        onChange={partSet.update}
        onAddCurrent={valid && certified(analysis, "set") ? addCurrentToSet : null}
        currentLabel={text(partLabel(part))}
        onOpen={openInEditor}
        onExport={exportSet}
        exporting={exporting}
        progress={exports.progress}
        onCancelExport={exports.cancel}
        onSaveFile={() => download(JSON.stringify(encodeSet(partSet.set), null, 2), "conjunto.json", "application/json")}
        onReadFile={readSetFile}
        onReplace={(s) => {
          partSet.update(() => s)
          setSetMessage(null)
        }}
        message={setMessage}
        notice={partSet.notice && text(partSet.notice)}
      />
      <PreviewPane
        // For the browser checks: a slow machine builds for longer than any fixed quiet time.
        data-preview-pending={valid && !currentFailure && shown?.revision !== revision ? "" : undefined}
      >
        <PreviewStage>
          <Viewport parts={shownParts} previewKey={shown} timer={timer} fitKey={kind} view={view.mode} viewRequest={view.n} showDimensions={showDimensions} section={sectionPlane} frame={resizeFrame ?? plateResizeFrame ?? (plateGridOk && (plateEmpty || !hasPlatePreview) ? plateFrameBounds : null)} cameraProbe={cameraProbe} gridSectionSize={PITCH} gridCellSize={PITCH / 6}>
            {kind === "baseplate" && plateParams.sizing === "drawer" && showMargins && valid && hasPlatePreview &&
              shown?.revision === revision && plateModeShown === "none" && !activeDiagnosticHighlight && (
                <DrawerMarginOverlay params={plateParams} />
              )}
            {showCutOverlay && plateCutOverlay && (
              <CutOverlayLayer
                columns={plateParams.cellsX}
                rows={plateParams.cellsY}
                pitch={PITCH}
                zTop={plateCutOverlay.zTop}
                plan={plateCutOverlay.plan}
                bed={bedArea}
                padX={plateCutOverlay.padX}
                padY={plateCutOverlay.padY}
                mask={plateCutOverlay.mask}
                interactive={plateModeShown === "cuts"}
                onCuts={(cutsX, cutsY) =>
                  setPlateParams((p) =>
                    cutsX.length || cutsY.length
                      ? { ...p, splitMode: "manual", cutsX, cutsY }
                      : { ...p, splitMode: "off", cutsX: [], cutsY: [] }
                  )
                }
                onDragStart={() => {
                  controlDrag.start()
                  plate.begin()
                }}
                onDragEnd={(mode) => {
                  controlDrag.end()
                  if (mode === "commit") plate.commit()
                  else plate.cancel()
                }}
              />
            )}
            {kind === "bin" && shown?.kind === "bin" && placedPockets.length > 0 && (
              <PocketOverlay
                pockets={placedPockets}
                z={pocketSurface(binBuild)}
                width={binEnvelope(binBuild).x}
                depth={binEnvelope(binBuild).y}
                selection={pocketSelection}
                interactive={effectiveMode === "pockets"}
                onSelect={setPocketSelection}
                onMove={onPocketMove}
                onResize={onPocketResize}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              />
            )}
            {shown?.kind === "bin" && pocketEditorTarget && !dragging && (
              <PocketEditorOverlay
                target={pocketEditorTarget}
                z={pocketSurface(binBuild)}
                topInset={viewportTopInset}
                messages={pocketEditorNotes}
                onChange={onPocketEditorChange}
                onOpenPanel={() => revealPocketEditor()}
                onClose={() => setPocketSelection(null)}
              />
            )}
            {showCompartmentOverlay && (
              <CompartmentOverlay
                params={binBuild}
                layout={layoutWithIds}
                ctx={ctx}
                z={dividerTop(binBuild)}
                topInset={viewportTopInset}
                selection={selection}
                onSelect={select}
                onSplitEqual={onSplitCompartmentEqual}
                onTabStyle={onSetTabStyle}
                onTabSide={onSetTabSide}
                onTabText={onSetTabText}
                onScoopStyle={onSetScoopStyle}
                onScoopSide={onSetScoopSide}
                onAddPocket={onAddPocketFromCompartment}
                onApplyPocketFix={viewportActions.applyPocketFix}
                onEditPocketFill={onEditPocketFillFromCompartment}
              />
            )}
            {showDividerOverlay && (
              <DividerOverlay
                layout={layoutWithIds}
                ctx={ctx}
                z={dividerTop(binBuild)}
                grid={grid}
                axisMode={axisMode}
                selection={selection}
                removeArmed={removeArmed}
                removeLoss={removeLoss}
                onSelect={select}
                onSplit={onSplit}
                onDragStart={onDividerDragStart}
                onWallMove={onWallMove}
                onDragEnd={onDividerDragEnd}
                onRequestRemove={onRequestRemove}
                onSetWallPosition={onSetWallPosition}
                wallMode={(id) => (removableSet.has(id) ? "removable" : wallModeOf(binBuild, id) === "tall" ? "tall" : "fixed")}
                onSetWallMode={(id, m) => setBin((p) => setWallMode(p, id, m), `wallMode:${id}`)}
                hasCutout={binBuild.vaseMode ? undefined : (id) => !!binBuild.dividerCutouts?.[id]?.enabled}
                onSetCutout={(id, v) => setBin((p) => withDividerCutout(p, id, { enabled: v }), `dividerCutouts.${id}.enabled`)}
                onEditCutout={binBuild.vaseMode ? undefined : onEditDividerCutoutIn3D}
              />
            )}
            {showCutoutOverlay && (
              <CutoutOverlay
                params={binBuild}
                layout={layoutWithIds}
                ctx={ctx}
                removableSet={removableSet}
                selection={cutoutSelection}
                topInset={viewportTopInset}
                onSelect={setCutoutSelection}
                onEnableCutout={onEnableCutout}
                onChangeCutout={onChangeCutout}
                onDisableCutout={onDisableCutout}
                onOpenInPanel={onOpenCutoutInPanel}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              />
            )}
            {showResizeOverlay && <ResizeOverlay model={resizeModel} revision={revision} onResize={onResize} onHandlesSeen={setResizeHandlesSeen} />}
            {showPlateResizeOverlay && <ResizeOverlay model={plateModel} revision={revision} onResize={onPlateResize} onHandlesSeen={setResizeHandlesSeen} />}
            {showPlatePaintOverlay && <PlatePaintOverlay params={plateParams} shown={shownPlate} revision={revision} interactive={plateMode === "cells"} onPainting={setPlatePainting} onPaint={onPlatePaint} />}
            {activeDiagnosticHighlight && shown && (
              <DiagnosticHighlightOverlay
                part={part}
                highlight={activeDiagnosticHighlight}
                plateSummary={kind === "baseplate" ? plateSummary : null}
                shownBounds={shownBounds}
              />
            )}
          </Viewport>
          {stats && shownParts.length > 0 && <PreviewStats timer={timer} triangles={stats.triangles} />}
          {draftRecovered && <DraftNotice onResume={current.settle} onDiscard={resetCurrentPart} />}
        </PreviewStage>
        <PreviewGuidance ref={viewportTopBarRef}>
          {viewportHint && (
            <PreviewHint aria-hidden={hideModeHint}>
              {viewportHint}
            </PreviewHint>
          )}
          {plateViewportNotice && (
            <div className="pointer-events-auto rounded-md border bg-background/95 px-2.5 py-1 shadow-sm">
              <PruneNotice notice={plateViewportNotice} onDismiss={() => setPlateNotice(null)} />
            </div>
          )}
          <PreviewNotice>
            {plateEmpty || (plateIslands && valid) ? (
              <p
                aria-hidden={platePainting}
                className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm aria-hidden:invisible"
                role="status"
              >
                {plateEmpty
                  ? plateMode === "cells"
                    ? "Nenhuma célula ligada — clique na grade para ligar."
                    : "Nenhuma célula ligada — ligue células na grade ao lado ou em Células."
                  : `Base dividida em ${formatNumber(plateParts)} partes. Ligue as partes pelos lados para exportar.`}
              </p>
            ) : !valid && shown && (
              analysis.readiness === "pending" && !analysis.diagnostics.some((d) => d.severity === "error") ? (
                <p className="text-xs text-muted-foreground md:rounded-md md:border md:bg-card md:px-2.5 md:py-1 md:shadow-sm" role="status">
                  {text(analysis.pending[0].reason)}
                  {shownParts.length > 0 && " Mostrando a última prévia."}
                </p>
              ) : (
                <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm" role="status">
                  <span>{shownParts.length > 0 ? "Parâmetros inválidos: mostrando a última peça válida." : "Parâmetros inválidos: sem prévia válida."}</span>
                  {firstErrorDiagnostic && firstErrorField && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="h-5 border-destructive/40 bg-background px-1.5 text-xs text-destructive hover:bg-destructive/10"
                      onClick={() =>
                        requestFocus(fieldKey(firstErrorField), firstErrorField.entity, {
                          entities: firstErrorDiagnostic.entities.length
                            ? firstErrorDiagnostic.entities
                            : firstErrorField.entity
                              ? [firstErrorField.entity]
                              : [],
                          label: text(diagnosticText(firstErrorDiagnostic)),
                          severity: "error",
                          diagnostic: { rule: firstErrorDiagnostic.rule, instance: firstErrorDiagnostic.instance },
                        })
                      }
                    >
                      Ver problema
                    </Button>
                  )}
                </div>
              )
            )}
            {valid && !currentFailure && dragging && shown?.intermediate && shown.revision !== revision && (
              <p className="text-xs text-muted-foreground md:rounded-md md:border md:bg-card md:px-2.5 md:py-1 md:shadow-sm" role="status">
                Prévia intermediária: atualização pendente.
              </p>
            )}
            {valid && currentFailure && (
              <p className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm" role="status">
                {shownParts.length > 0 ? "Mostrando a última prévia válida." : "Sem prévia válida."}
              </p>
            )}
            {activeDiagnosticHighlight && shown && (
              <div className="pointer-events-auto flex max-w-md items-center gap-2 rounded-md border border-border bg-background/95 px-2.5 py-1 text-xs text-foreground shadow-sm">
                <span
                  className={
                    activeDiagnosticHighlight.severity === "warning"
                      ? "size-2 shrink-0 rounded-full bg-warning"
                      : "size-2 shrink-0 rounded-full bg-destructive"
                  }
                  aria-hidden="true"
                />
                <span className="truncate">
                  {activeDiagnosticHighlight.label ?? "Região destacada no 3D"}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-5 shrink-0 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => setDiagnosticHighlight(null)}
                >
                  Limpar destaque
                </Button>
              </div>
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          setView={setView}
          showDimensions={showDimensions}
          setShowDimensions={setShowDimensions}
          viewTools={
            <>
              <SectionControl
                plane={sectionPlane}
                available={shownBounds !== null}
                onOpenChange={setSectionOpen}
                onToggle={() => dispatchSection({ type: "toggle", bounds: shownBounds, camera: cameraProbe.current?.() ?? null })}
              />
              {kind === "drawers" && (
                <ActionTooltip
                  label="Gavetas abertas"
                  description={drawersOpen ? "Fechar as gavetas no móvel" : "Puxar as gavetas até o curso da trava"}
                >
                  <Button
                    size="sm"
                    variant={drawersOpen ? "default" : "ghost"}
                    aria-pressed={drawersOpen}
                    aria-label="Gavetas abertas"
                    className="gap-1.5 px-2"
                    onClick={() => setDrawersOpen((v) => !v)}
                  >
                    <HugeiconsIcon icon={Archive02Icon} className="size-4" />
                    <span className="@max-[580px]/preview:sr-only">Gavetas abertas</span>
                  </Button>
                </ActionTooltip>
              )}
            </>
          }
          viewSecondary={
            sectionPlane && (
              <SectionAdjuster
                plane={sectionPlane}
                open={sectionOpen}
                onOpenChange={setSectionOpen}
                onAxis={(axis) => dispatchSection({ type: "axis", axis, bounds: shownBounds, camera: cameraProbe.current?.() ?? null })}
                onFlip={() => dispatchSection({ type: "flip" })}
                onPosition={(position) => dispatchSection({ type: "position", position, bounds: shownBounds })}
              />
            )
          }
          editTools={
            kind === "baseplate" ? (
              <>
                <ActionTooltip
                  label="Cortes"
                  description={plateCutsModeTitle({ canCut: canCutPlate, maskIssue: plateMaskIssue })}
                  shortcut={canCutPlate ? "Esc" : undefined}
                  disabled={!canCutPlate}
                >
                  <Button
                    size="sm"
                    variant={plateModeShown === "cuts" ? "default" : "ghost"}
                    aria-pressed={plateModeShown === "cuts"}
                    disabled={!canCutPlate}
                    className="gap-1.5 px-2"
                    onClick={() => setPlateMode((m) => (m === "cuts" ? "none" : "cuts"))}
                  >
                    <HugeiconsIcon icon={Scissor01Icon} className="size-3.5" />
                    <span>Cortes</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip label="Redimensionar" description={plateResizeModeTitle({ fit: plateFit })} shortcut="Esc">
                  <Button
                    size="sm"
                    variant={plateMode === "resize" ? "default" : "ghost"}
                    aria-pressed={plateMode === "resize"}
                    className="gap-1.5 px-2"
                    onClick={() => setPlateMode((m) => (m === "resize" ? "none" : "resize"))}
                  >
                    <HugeiconsIcon icon={ArrowExpandDiagonal01Icon} className="size-3.5" />
                    <span>Redimensionar</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip label="Células" description={plateCellsModeTitle()} shortcut="Esc">
                  <Button
                    size="sm"
                    variant={plateMode === "cells" ? "default" : "ghost"}
                    aria-pressed={plateMode === "cells"}
                    className="gap-1.5 px-2"
                    onClick={() => setPlateMode((m) => (m === "cells" ? "none" : "cells"))}
                  >
                    <HugeiconsIcon icon={Grid2X2Icon} className="size-3.5" />
                    <span>Células</span>
                  </Button>
                </ActionTooltip>
              </>
            ) : kind === "bin" ? (
              <>
                <ActionTooltip
                  label="Selecionar"
                  description="Clique em um compartimento no 3D para editar etiqueta, concha, divisão ou bolsão"
                >
                  <Button
                    size="sm"
                    variant={effectiveMode === "select" ? "default" : "ghost"}
                    aria-pressed={effectiveMode === "select"}
                    className="gap-1.5 px-2"
                    onClick={() => changeViewportMode("select")}
                  >
                    <HugeiconsIcon icon={Cursor01Icon} className="size-3.5" />
                    <span>Selecionar</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip
                  label="Divisórias"
                  description={binBuild.solid ? "Indisponível na caixa sólida" : "Clique para dividir compartimentos ou arraste paredes para mover"}
                  disabled={binBuild.solid}
                >
                  <Button
                    size="sm"
                    variant={effectiveMode === "dividers" ? "default" : "ghost"}
                    aria-pressed={effectiveMode === "dividers"}
                    disabled={binBuild.solid}
                    className="gap-1.5 px-2"
                    onClick={() => changeViewportMode("dividers")}
                  >
                    <HugeiconsIcon icon={Layout01Icon} className="size-3.5" />
                    <span>Divisórias</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip
                  label="Recortes"
                  description={binBuild.solid ? "Indisponível na caixa sólida" : "Clique em uma parede ou divisória para ativar e ajustar recortes em U"}
                  disabled={binBuild.solid}
                >
                  <Button
                    size="sm"
                    variant={effectiveMode === "cutouts" ? "default" : "ghost"}
                    aria-pressed={effectiveMode === "cutouts"}
                    disabled={binBuild.solid}
                    className="gap-1.5 px-2"
                    onClick={() => changeViewportMode("cutouts")}
                  >
                    <HugeiconsIcon icon={CropIcon} className="size-3.5" />
                    <span>Recortes</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip
                  label="Bolsões"
                  description={binBuild.vaseMode ? "Indisponível no modo vaso" : "Selecione, mova e redimensione bolsões diretamente no 3D"}
                  disabled={binBuild.vaseMode}
                >
                  <Button
                    size="sm"
                    variant={effectiveMode === "pockets" ? "default" : "ghost"}
                    aria-pressed={effectiveMode === "pockets"}
                    disabled={binBuild.vaseMode}
                    className="gap-1.5 px-2"
                    onClick={() => changeViewportMode("pockets")}
                  >
                    <HugeiconsIcon icon={Square01Icon} className="size-3.5" />
                    <span>Bolsões</span>
                  </Button>
                </ActionTooltip>
                <ActionTooltip
                  label="Redimensionar"
                  description={resizeModeTitle(binBuild.heightMode !== "units")}
                >
                  <Button
                    size="sm"
                    variant={effectiveMode === "resize" ? "default" : "ghost"}
                    aria-pressed={effectiveMode === "resize"}
                    className="gap-1.5 px-2"
                    onClick={() => changeViewportMode("resize")}
                  >
                    <HugeiconsIcon icon={ArrowExpandDiagonal01Icon} className="size-3.5" />
                    <span>Redimensionar</span>
                  </Button>
                </ActionTooltip>
              </>
            ) : undefined
          }
          editSecondary={
            kind === "bin" && effectiveMode === "dividers" && !binBuild.solid ? (
              <>
                <span className="text-xs font-medium text-muted-foreground">Eixo</span>
                <div className="w-28">
                  <Segmented
                    label="Eixo da nova parede"
                    value={axisMode}
                    options={[
                      { value: "auto", label: "Auto" },
                      { value: "x", label: "X" },
                      { value: "y", label: "Y" },
                    ]}
                    onChange={setAxisMode}
                  />
                </div>
              </>
            ) : undefined
          }
        />
      </PreviewPane>
    </Workbench>
    </DiagnosticsContext.Provider>
    </ControlDragContext.Provider>
  )
}

