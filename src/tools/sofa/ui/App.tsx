import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Alert02Icon, ArrowDown01Icon, ArrowUp01Icon, Layers01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import { useRoutePart } from "@/shared/ui/editorRoute"
import { formatMm, formatNumber } from "@/shared/format"
import type { MeshData } from "@/shared/geometry/stl"
import { useBedArea } from "@/shared/bed/useBedArea"
import { ExportProgressRow, useExportRunner } from "@/shared/ui/useExportRunner"
import { useHistory } from "@/shared/ui/useHistory"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import { Viewport, type CameraView, type ViewPart } from "@/shared/ui/Viewport"
import {
  ExportBlocker,
  ExportButton,
  ExportDock,
  PreviewStatus,
  Inspector,
  InspectorBody,
  PreviewPane,
  PreviewStage,
  PreviewNotice,
  PreviewGuidance,
  ViewportControls,
  Workbench,
  type WorkbenchBedStatus,
  type WorkbenchSummary,
} from "@/shared/ui/Workbench"
import type { Trace } from "@/shared/timing/previewTimer"
import type { JobTiming } from "@/shared/timing/trace"

import { CHAIN_LIMITS, THICKNESS_LIMITS, TRAY_LIMITS } from "../core/conventions"
import { chainFootprint, checkBedFit, planSetLayout, trayFootprint } from "../core/layout"
import {
  chainDims,
  chainParams,
  cupSpacing,
  DEFAULT_CHAIN_SETTINGS,
  DEFAULT_SOFA_STATE,
  DEFAULT_THICKNESS,
  DEFAULT_TRAY_SETTINGS,
  trayParams,
  type EndConnector,
  type HingeStyle,
  type SofaPartKind,
  type SofaState,
} from "../core/params"
import { assemblePieces, piecePlacements, piecesJobs, piecesKey, type PieceMeshes } from "../core/previewPieces"
import { validateChain, validateTray, validateTrayChainFit } from "../core/validation"
import { SofaClient } from "../worker/client"
import type { BuildStats, ExportFormat, ExportTarget, PreviewTarget } from "../worker/protocol"
import { Advanced, Segmented } from "./controls"
import { NumberField } from "./NumberField"
import { PreviewCoordinator } from "./previewCoordinator"
import { isDefaultPart, sofaSession } from "./storage"

const PART_COLOR = "#eda265"
const SOFA_PART_IDS: readonly SofaPartKind[] = ["tray", "chain"]

/** Memoized: re-rendering with unchanged props would redraw the old mesh and delay the frame with the new one. */
const SofaViewport = memo(Viewport)

const CONNECTOR_OPTIONS: readonly { value: EndConnector; label: string; title: string }[] = [
  { value: "rail", label: "Trilho", title: "Trilho (macho): entra no canal da bandeja ou de outra aba" },
  { value: "groove", label: "Canal", title: "Canal (fêmea): recebe o trilho de outra aba" },
  { value: "none", label: "Nenhum", title: "Ponta lisa, sem encaixe" },
]

const HINGE_OPTIONS: readonly { value: HingeStyle; label: string; title: string }[] = [
  {
    value: "sketch",
    label: "Original",
    title: "O pino é o próprio material da ripa dentro do bolso, sem colares (com as medidas padrão, dobra até cerca de 103°)",
  },
  {
    value: "collar",
    label: "Com colares",
    title: "Pino inteiro preso por colares nas duas pontas do bolso (mais forte; com as medidas padrão, dobra até cerca de 125°)",
  },
]

const TRAY_ADVANCED = ["cornerRadius", "cupRimRadius"] as const
const CHAIN_ADVANCED = ["hingeClearance", "railClearance", "hingesPerLink", "maxBendDeg", "barGap"] as const

interface PiecesEntry {
  meshes: PieceMeshes
  failed: boolean
  timings: readonly JobTiming[]
}

/** A few recent shapes, so undo or a slider dragged back reuses their pieces. */
const KEPT_SHAPES = 6

function keep(map: ReadonlyMap<string, PiecesEntry>, key: string, entry: PiecesEntry): ReadonlyMap<string, PiecesEntry> {
  const next = new Map(map)
  next.delete(key)
  next.set(key, entry)
  while (next.size > KEPT_SHAPES) next.delete(next.keys().next().value!)
  return next
}

/** By identity, not by value: returning to the same values must not revive an earlier request's reply or error. */
function sameRequest(replied: PreviewTarget | undefined, current: PreviewTarget): boolean {
  return replied === current
}

function fieldSetters<S extends object>(
  defaults: S,
  set: (key: keyof S & string, value: S[keyof S]) => void
): { [K in keyof S]: (value: S[K]) => void } {
  return Object.fromEntries(
    (Object.keys(defaults) as (keyof S & string)[]).map((key) => [key, (value: S[keyof S]) => set(key, value)])
  ) as unknown as { [K in keyof S]: (value: S[K]) => void }
}

function inTextField(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
}

interface ShownPreview {
  kind: SofaPartKind
  target: PreviewTarget
  mesh: MeshData
  stats: BuildStats
  warning?: string
  trace?: Trace
}

export function App() {
  const { bedArea, setBedArea, notice: bedAreaNotice } = useBedArea()
  const routePart = useRoutePart(SOFA_PART_IDS)
  // The tab keeps one draft for both parts (the thickness is shared); the route says which one is open.
  const atRoute = (s: SofaState): SofaState => (routePart && s.part !== routePart ? { ...s, part: routePart } : s)
  const history = useHistory<SofaState>(atRoute(DEFAULT_SOFA_STATE), sofaSession, atRoute)
  const state = history.value
  const setHistory = history.set
  // A run of edits of one field is one gesture; undo, redo, reset or a part switch starts a new one. Late pieces show only within their gesture.
  const [gesture, setGesture] = useState<{ field: string | null }>(() => ({ field: null }))
  const startGesture = useCallback((field: string | null) => {
    setGesture((g) => (field !== null && field === g.field ? g : { field }))
  }, [])
  const { undo: historyUndo, redo: historyRedo } = history
  const undo = useCallback(() => {
    startGesture(null)
    historyUndo()
  }, [startGesture, historyUndo])
  const redo = useCallback(() => {
    startGesture(null)
    historyRedo()
  }, [startGesture, historyRedo])

  const [view, setView] = useState<{ mode: CameraView; n: number }>({ mode: "orbit", n: 0 })
  const [showDimensions, setShowDimensions] = useState(false)
  const [workerReply, setWorkerReply] = useState<{ target: PreviewTarget; shown?: ShownPreview; error?: string } | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportWarning, setExportWarning] = useState<string | null>(null)

  const exportsRunner = useExportRunner()
  const timer = usePreviewTimer()
  // Bound to whatever preview shows the latest edit's settings, so an edit riding on earlier jobs is timed from its own input. `waited`: its pieces were not cached.
  const editTrace = useRef<{ target: PreviewTarget; trace: Trace; waited: boolean } | null>(null)
  const entryNow = useRef<PiecesEntry | undefined>(undefined)
  const workerTraces = useRef(new WeakMap<PreviewTarget, Trace>())
  const clientRef = useRef<SofaClient | null>(null)
  const previewCoordinatorRef = useRef<PreviewCoordinator | null>(null)
  const inflight = useRef(new Map<string, PiecesEntry & { pending: number }>())
  // Trace id of the preview on screen: a late preview never replaces a newer one.
  const onScreen = useRef(0)
  const shapeNow = useRef("")
  const gestureNow = useRef<object | null>(null)

  // A layout effect: the pieces request runs in one too and needs the client on the first commit.
  useLayoutEffect(() => {
    const jobs = inflight.current
    const client = new SofaClient()
    const coordinator = new PreviewCoordinator(client, {
      onCommit: ({ kind, result, target }) => {
        const trace = workerTraces.current.get(target)
        if (trace) timer.addJobs(trace, [result.timing])
        setWorkerReply({ target, shown: { kind, target, mesh: result.mesh, stats: result.stats, warning: result.warning, trace } })
      },
      onError: (message, target) => {
        setWorkerReply({ target, error: message })
      },
    })
    clientRef.current = client
    previewCoordinatorRef.current = coordinator
    return () => {
      coordinator.invalidate()
      previewCoordinatorRef.current = null
      clientRef.current = null
      // Shapes asked of this client must be asked again of the next (strict mode mounts twice).
      jobs.clear()
      client.dispose()
    }
  }, [timer])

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
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [undo, redo])

  const { thickness, tray: traySettings, chain: chainSettings } = state
  const tray = useMemo(() => trayParams({ thickness, tray: traySettings }), [thickness, traySettings])
  const chain = useMemo(() => chainParams({ thickness, chain: chainSettings }), [thickness, chainSettings])
  const trayIssues = useMemo(() => validateTray(tray), [tray])
  const chainIssues = useMemo(() => validateChain(chain), [chain])
  const crossIssue = useMemo(() => validateTrayChainFit(tray, chain), [tray, chain])

  const currentIssues = state.part === "tray" ? trayIssues : chainIssues
  const currentValid = currentIssues.length === 0

  const currentFootprint = useMemo(
    () => (state.part === "tray" ? trayFootprint(tray) : chainFootprint(chain)),
    [state.part, tray, chain]
  )

  const bedFit = useMemo(
    () =>
      checkBedFit(
        currentFootprint,
        bedArea,
        state.part === "tray" ? "A bandeja" : "A aba articulada"
      ),
    [currentFootprint, bedArea, state.part]
  )

  const setLayout = useMemo(
    () => planSetLayout(tray, chain, bedArea),
    [tray, chain, bedArea]
  )

  const setBlockingReason = useMemo(() => {
    if (trayIssues.length > 0) return `Bandeja inválida: ${trayIssues[0].message}`
    if (chainIssues.length > 0) return `Aba inválida: ${chainIssues[0].message}`
    if (crossIssue) return crossIssue
    if (!setLayout.ok) return setLayout.message
    return null
  }, [trayIssues, chainIssues, crossIssue, setLayout])

  // Pieces are cut per shape in the workers and laid out here in the same render; a new shape keeps the last preview until its pieces land. Whatever the pieces can't make is built whole by the worker.
  const target = useMemo<PreviewTarget>(
    () => (state.part === "tray" ? { kind: "tray", params: tray } : { kind: "chain", params: chain }),
    [state.part, tray, chain]
  )
  const placements = useMemo(() => (currentValid ? piecePlacements(target) : null), [currentValid, target])
  const shapeKey = useMemo(() => piecesKey(target), [target])
  const [pieces, setPieces] = useState<ReadonlyMap<string, PiecesEntry>>(() => new Map())
  const entry = pieces.get(shapeKey)
  const [landed, setLanded] = useState<{ key: string; target: PreviewTarget; trace: Trace; gesture: object } | null>(null)
  // Synced before the next effect starts the edit's trace from `entryNow`: a stale entry would time a cache hit as waiting on workers.
  useLayoutEffect(() => {
    entryNow.current = entry
    shapeNow.current = shapeKey
    gestureNow.current = gesture
  }, [entry, shapeKey, gesture])
  useLayoutEffect(() => {
    const cached = entryNow.current
    editTrace.current = { target, trace: timer.begin("cache"), waited: !cached || cached.failed }
  }, [target, timer])
  const direct = useMemo<ShownPreview | null>(() => {
    if (!placements || !entry || entry.failed) return null
    const laid = assemblePieces(placements, entry.meshes)
    if (!laid) return null
    return { kind: state.part, target, mesh: laid.mesh, stats: { triangles: laid.mesh.indices.length / 3, volume: 0, ms: laid.ms } }
  }, [placements, entry, state.part, target])

  // A layout effect, before the frame; replies land in state together in one render.
  useLayoutEffect(() => {
    const client = clientRef.current
    const key = shapeKey
    if (!client || !placements || pieces.has(key) || inflight.current.has(key)) return
    const jobs = piecesJobs(target)
    const asked = editTrace.current
    const trace = asked && asked.target === target ? asked.trace : timer.begin("cache")
    const timings: JobTiming[] = []
    const gathering: PiecesEntry & { pending: number } = { meshes: {}, pending: jobs.length, failed: false, timings }
    inflight.current.set(key, gathering)
    const settle = () => {
      if (inflight.current.get(key) !== gathering || clientRef.current !== client) return
      inflight.current.delete(key)
      setPieces((prev) => keep(prev, key, { meshes: gathering.meshes, failed: gathering.failed, timings: gathering.timings }))
      // Newest request wins: a flap's three jobs can settle after a later shape's single one.
      if (!gathering.failed && key !== shapeNow.current && gesture === gestureNow.current && trace.id > onScreen.current)
        setLanded((prev) => (prev && prev.trace.id >= trace.id ? prev : { key, target, trace, gesture }))
    }
    jobs.forEach((job, slot) => {
      client
        .pieces(job, slot)
        .then((res) => {
          if (!res) return void (inflight.current.get(key) === gathering && inflight.current.delete(key))
          if (clientRef.current !== client) return
          Object.assign(gathering.meshes, res.meshes)
          timings.push(res.timing)
          if (--gathering.pending === 0) settle()
        })
        .catch(() => {
          gathering.failed = true
          settle()
        })
    })
  }, [placements, pieces, shapeKey, target, timer, gesture])

  const currentTrace = useCallback((): Trace => {
    const t = editTrace.current
    return t && t.target === target && !t.trace.recorded ? t.trace : timer.begin("cache")
  }, [target, timer])

  useLayoutEffect(() => {
    if (!direct) return
    const trace = currentTrace()
    const t = editTrace.current
    if (t && t.trace === trace && t.waited && entry) {
      timer.addJobs(trace, entry.timings)
      t.waited = false
    }
    timer.bind(direct, trace, direct.stats.ms)
    onScreen.current = Math.max(onScreen.current, trace.id)
  }, [direct, entry, timer, currentTrace])

  // While the current valid edit waits for its pieces, pieces landing for shapes already dragged past show as they arrive, so a drag moves the part instead of freezing. Same gesture only, and only newer than what is on screen.
  const waitsForPieces = !!placements && !entry
  const lateFor =
    waitsForPieces && landed && landed.gesture === gesture && landed.key !== shapeKey && landed.target.kind === state.part ? landed : null
  const lateEntry = lateFor ? pieces.get(lateFor.key) : undefined
  const late = useMemo<ShownPreview | null>(() => {
    if (!lateFor || !lateEntry || lateEntry.failed) return null
    const placed = piecePlacements(lateFor.target)
    const laid = placed && assemblePieces(placed, lateEntry.meshes)
    if (!laid) return null
    return { kind: lateFor.target.kind, target: lateFor.target, mesh: laid.mesh, stats: { triangles: laid.mesh.indices.length / 3, volume: 0, ms: laid.ms } }
  }, [lateFor, lateEntry])
  const needsWorker = currentValid && (!placements || !!entry?.failed)

  // Every state change invalidates a reply still on its way, so a late one never overwrites the canvas.
  useEffect(() => {
    const coordinator = previewCoordinatorRef.current
    if (!needsWorker) {
      coordinator?.invalidate()
      return
    }
    // The edit's own trace: a fallback after failed pieces keeps counting from the input.
    workerTraces.current.set(target, currentTrace())
    coordinator?.sync({ part: state.part, tray, chain }, target)
  }, [needsWorker, target, state.part, tray, chain, currentTrace])

  // Only for the request it was built for: an older reply or error must not come back on a later fallback.
  const reply = needsWorker && sameRequest(workerReply?.target, target) ? workerReply : null
  const previewError = reply?.error ?? null

  // Kept in state, adjusted during render: React re-runs this function, not its children.
  const live = direct ?? reply?.shown ?? late
  const replied = reply?.shown
  useLayoutEffect(() => {
    if (!replied?.trace) return
    timer.bind(replied, replied.trace)
    onScreen.current = Math.max(onScreen.current, replied.trace.id)
  }, [replied, timer])
  useLayoutEffect(() => {
    if (!late || live !== late || !lateFor || !lateEntry) return
    if (lateFor.trace.jobs.length === 0) timer.addJobs(lateFor.trace, lateEntry.timings)
    timer.bind(late, lateFor.trace, late.stats.ms)
    onScreen.current = Math.max(onScreen.current, lateFor.trace.id)
  }, [late, live, lateFor, lateEntry, timer])
  // An invalid edit or a whole build ends the gesture, so pieces asked before it never show after it.
  if (landed && !waitsForPieces) setLanded(null)
  if ((!currentValid || needsWorker) && gesture.field !== null) setGesture({ field: null })
  const [lastShown, setLastShown] = useState<ShownPreview | null>(null)
  if (live && live !== lastShown) setLastShown(live)
  const shown = live ?? lastShown

  const updateThickness = useCallback(
    (thickness: number) => {
      startGesture("thickness")
      setHistory((s) => ({ ...s, thickness }), "thickness")
    },
    [setHistory, startGesture]
  )

  // One stable setter per field: NumberField and Segmented are memoized, so other fields don't re-render.
  const onTray = useMemo(
    () =>
      fieldSetters(DEFAULT_TRAY_SETTINGS, (key, value) => {
        startGesture(`tray.${key}`)
        setHistory((s) => ({ ...s, tray: { ...s.tray, [key]: value } }), `tray.${key}`)
      }),
    [setHistory, startGesture]
  )
  const onChain = useMemo(
    () =>
      fieldSetters(DEFAULT_CHAIN_SETTINGS, (key, value) => {
        startGesture(`chain.${key}`)
        setHistory((s) => ({ ...s, chain: { ...s.chain, [key]: value } }), `chain.${key}`)
      }),
    [setHistory, startGesture]
  )


  const isCurrentDefault = isDefaultPart(state)

  const resetCurrentPart = useCallback(() => {
    startGesture(null)
    setHistory((s) =>
      s.part === "tray"
        ? { ...s, thickness: DEFAULT_THICKNESS, tray: DEFAULT_TRAY_SETTINGS }
        : { ...s, thickness: DEFAULT_THICKNESS, chain: DEFAULT_CHAIN_SETTINGS }
    )
  }, [setHistory, startGesture])

  const runExportTarget = useCallback(
    async (target: ExportTarget) => {
      const client = clientRef.current
      if (!client) return
      setExportError(null)
      setExportWarning(null)
      const outcome = await exportsRunner.run(({ signal, onProgress }) =>
        client.exportFile(target, { signal, onProgress })
      )
      if (outcome.ok) {
        if (outcome.warning) setExportWarning(outcome.warning)
      } else if (!("aborted" in outcome)) {
        setExportError(outcome.error)
      }
    },
    [exportsRunner]
  )

  const exportCurrent = useCallback(
    (format: ExportFormat) => {
      if (!currentValid) return
      const target: ExportTarget =
        state.part === "tray" ? { kind: "tray", params: tray, format } : { kind: "chain", params: chain, format }
      void runExportTarget(target)
    },
    [currentValid, state.part, tray, chain, runExportTarget]
  )

  const exportSet = useCallback(() => {
    if (setBlockingReason) return
    void runExportTarget({
      kind: "set",
      tray,
      chain,
      bed: [bedArea.bedWidth, bedArea.bedDepth],
    })
  }, [setBlockingReason, tray, chain, bedArea.bedWidth, bedArea.bedDepth, runExportTarget])

  const retryPreview = useCallback(() => {
    // The pool restarts: in-flight and failed shapes are asked again of the fresh workers.
    inflight.current.clear()
    clientRef.current?.resetPreviewPool()
    setPieces((prev) => new Map([...prev].filter(([, e]) => !e.failed)))
    setWorkerReply(null)
    // A fresh trace from the click: the wait before it is not the retried build's.
    const trace = timer.begin("worker")
    editTrace.current = { target, trace, waited: true }
    if (!placements) {
      workerTraces.current.set(target, trace)
      previewCoordinatorRef.current?.sync({ part: state.part, tray, chain }, target)
    }
  }, [placements, state.part, tray, chain, target, timer])

  const shownParts: ViewPart[] = useMemo(
    () => (shown ? [{ mesh: shown.mesh, color: PART_COLOR }] : []),
    [shown]
  )

  const fieldError = (field: string) => currentIssues.find((i) => i.field === field)?.message
  const blockerMessages = [...new Set(currentIssues.map((i) => i.message))]
  const advancedFlagged = (fields: readonly string[]) => currentIssues.some((i) => fields.includes(i.field))

  const trayCupInfo = useMemo(() => {
    if (state.part !== "tray" || state.tray.cupCount <= 0) return null
    const spacing = cupSpacing(state.tray)
    const mouth = state.tray.cupDiameter + 2 * state.tray.cupRimRadius
    return `Folga entre recortes: ${formatMm(spacing)} · boca Ø${formatNumber(mouth)} mm`
  }, [state.part, state.tray])

  const travel = useMemo(() => (chainIssues.length === 0 ? chainDims(chain).travel : null), [chain, chainIssues])
  const travelText = travel
    ? `${formatNumber(travel.forward, 1)}° para o lado dos chanfros e ${formatNumber(travel.reverse, 1)}° para o outro`
    : null

  const thicknessField = (
    <NumberField
      label="Espessura"
      hint="bandeja e aba"
      value={state.thickness}
      min={THICKNESS_LIMITS[0]}
      max={THICKNESS_LIMITS[1]}
      step={0.5}
      unit="mm"
      error={fieldError("thickness")}
      defaultValue={DEFAULT_THICKNESS}
      onChange={updateThickness}
    />
  )

  const dimsReadout = `${formatNumber(currentFootprint.x)} × ${formatNumber(currentFootprint.y)} × ${formatNumber(currentFootprint.z)} mm`
  const summary: WorkbenchSummary = {
    dimensions: dimsReadout,
    details:
      state.part === "tray"
        ? [`${state.tray.cupCount} ${state.tray.cupCount === 1 ? "copo" : "copos"}`, `espessura ${formatMm(state.thickness)}`]
        : [
            `${state.chain.linkCount} ripas`,
            ...(travel ? [`dobra ${formatNumber(travel.forward, 1)}° / −${formatNumber(travel.reverse, 1)}°`] : []),
          ],
  }
  const bedStatus: WorkbenchBedStatus = {
    overflows: !bedFit.fits,
    reason: bedFit.message ?? (bedFit.rotated ? "A peça cabe na mesa girada 90°." : undefined),
  }

  return (
    <Workbench
      tool="sofa"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={bedStatus}
      summary={summary}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      undo={undo}
      redo={redo}
      reset={resetCurrentPart}
      isDefault={isCurrentDefault}
    >
      <Inspector>
        <FieldResetContext.Provider value={history.isolate}>
        <InspectorBody>
          {bedAreaNotice && (
            <p
              className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning"
              role="status"
            >
              {bedAreaNotice}
            </p>
          )}

          {state.part === "tray" ? (
            <>
              <ParameterGroup title="Bandeja">
                <NumberField
                  label="Largura"
                  value={state.tray.width}
                  min={TRAY_LIMITS.width[0]}
                  max={TRAY_LIMITS.width[1]}
                  step={1}
                  unit="mm"
                  error={fieldError("width")}
                  defaultValue={DEFAULT_TRAY_SETTINGS.width}
                  onChange={onTray.width}
                />
                <NumberField
                  label="Comprimento"
                  value={state.tray.length}
                  min={TRAY_LIMITS.length[0]}
                  max={TRAY_LIMITS.length[1]}
                  step={1}
                  unit="mm"
                  error={fieldError("length")}
                  defaultValue={DEFAULT_TRAY_SETTINGS.length}
                  onChange={onTray.length}
                />
                {thicknessField}
              </ParameterGroup>

              <ParameterGroup title="Porta-copos">
                <NumberField
                  label="Quantidade de copos"
                  value={state.tray.cupCount}
                  min={TRAY_LIMITS.cupCount[0]}
                  max={TRAY_LIMITS.cupCount[1]}
                  step={1}
                  error={fieldError("cupCount")}
                  defaultValue={DEFAULT_TRAY_SETTINGS.cupCount}
                  onChange={onTray.cupCount}
                />
                <NumberField
                  label="Diâmetro do copo"
                  value={state.tray.cupDiameter}
                  min={TRAY_LIMITS.cupDiameter[0]}
                  max={TRAY_LIMITS.cupDiameter[1]}
                  step={0.5}
                  unit="mm"
                  disabled={state.tray.cupCount === 0}
                  error={fieldError("cupDiameter")}
                  defaultValue={DEFAULT_TRAY_SETTINGS.cupDiameter}
                  onChange={onTray.cupDiameter}
                />
                <NumberField
                  label="Profundidade"
                  value={state.tray.cupDepth}
                  min={TRAY_LIMITS.cupDepth[0]}
                  max={TRAY_LIMITS.cupDepth[1]}
                  step={0.1}
                  unit="mm"
                  disabled={state.tray.cupCount === 0}
                  error={fieldError("cupDepth")}
                  defaultValue={DEFAULT_TRAY_SETTINGS.cupDepth}
                  onChange={onTray.cupDepth}
                />
                {trayCupInfo && (
                  <p aria-hidden={!currentValid} className="text-xs leading-snug text-muted-foreground tabular-nums aria-hidden:invisible">
                    {trayCupInfo}
                  </p>
                )}
              </ParameterGroup>

              <ParameterGroup sectionName="Avançado">
                <Advanced flagged={advancedFlagged(TRAY_ADVANCED)} modified={TRAY_ADVANCED.some((k) => state.tray[k] !== DEFAULT_TRAY_SETTINGS[k])}>
                  <NumberField
                    label="Arredondamento dos cantos"
                    value={state.tray.cornerRadius}
                    min={TRAY_LIMITS.cornerRadius[0]}
                    max={TRAY_LIMITS.cornerRadius[1]}
                    step={0.5}
                    unit="mm"
                    error={fieldError("cornerRadius")}
                    defaultValue={DEFAULT_TRAY_SETTINGS.cornerRadius}
                    onChange={onTray.cornerRadius}
                  />
                  <NumberField
                    label="Arredondamento da borda do copo"
                    value={state.tray.cupRimRadius}
                    min={TRAY_LIMITS.cupRimRadius[0]}
                    max={TRAY_LIMITS.cupRimRadius[1]}
                    step={0.1}
                    unit="mm"
                    disabled={state.tray.cupCount === 0}
                    error={fieldError("cupRimRadius")}
                    defaultValue={DEFAULT_TRAY_SETTINGS.cupRimRadius}
                    onChange={onTray.cupRimRadius}
                  />
                </Advanced>
              </ParameterGroup>
            </>
          ) : (
            <>
              <ParameterGroup title="Aba articulada">
                <NumberField
                  label="Comprimento"
                  value={state.chain.length}
                  min={CHAIN_LIMITS.length[0]}
                  max={CHAIN_LIMITS.length[1]}
                  step={1}
                  unit="mm"
                  error={fieldError("length")}
                  defaultValue={DEFAULT_CHAIN_SETTINGS.length}
                  onChange={onChain.length}
                />
                <NumberField
                  label="Número de ripas"
                  value={state.chain.linkCount}
                  min={CHAIN_LIMITS.linkCount[0]}
                  max={CHAIN_LIMITS.linkCount[1]}
                  step={1}
                  error={fieldError("linkCount")}
                  defaultValue={DEFAULT_CHAIN_SETTINGS.linkCount}
                  onChange={onChain.linkCount}
                />
                <NumberField
                  label="Largura da ripa"
                  value={state.chain.linkWidth}
                  min={CHAIN_LIMITS.linkWidth[0]}
                  max={CHAIN_LIMITS.linkWidth[1]}
                  step={0.5}
                  unit="mm"
                  error={fieldError("linkWidth")}
                  defaultValue={DEFAULT_CHAIN_SETTINGS.linkWidth}
                  onChange={onChain.linkWidth}
                />
                {thicknessField}
                <Segmented
                  label="Encaixe na ponta de cima"
                  value={state.chain.startConnector}
                  options={CONNECTOR_OPTIONS}
                  error={fieldError("startConnector")}
                  defaultValue={DEFAULT_CHAIN_SETTINGS.startConnector}
                  onChange={onChain.startConnector}
                />
                <Segmented
                  label="Encaixe na ponta de baixo"
                  value={state.chain.endConnector}
                  options={CONNECTOR_OPTIONS}
                  error={fieldError("endConnector")}
                  defaultValue={DEFAULT_CHAIN_SETTINGS.endConnector}
                  onChange={onChain.endConnector}
                />
                <Segmented
                  label="Dobradiça"
                  value={state.chain.hingeStyle}
                  options={HINGE_OPTIONS}
                  error={fieldError("hingeStyle")}
                  defaultValue={DEFAULT_CHAIN_SETTINGS.hingeStyle}
                  onChange={onChain.hingeStyle}
                />
                <p className="text-xs leading-snug text-muted-foreground">
                  Pontas com encaixe têm metade da largura · ponta de cima à esquerda na mesa · impressão plana,
                  chanfros para cima{travelText ? ` · cada dobradiça dobra ${travelText}` : ""}.
                </p>
              </ParameterGroup>

              <ParameterGroup sectionName="Avançado">
                <Advanced flagged={advancedFlagged(CHAIN_ADVANCED)} modified={CHAIN_ADVANCED.some((k) => state.chain[k] !== DEFAULT_CHAIN_SETTINGS[k])}>
                  <NumberField
                    label="Folga da dobradiça"
                    value={state.chain.hingeClearance}
                    min={CHAIN_LIMITS.hingeClearance[0]}
                    max={CHAIN_LIMITS.hingeClearance[1]}
                    step={0.01}
                    unit="mm"
                    error={fieldError("hingeClearance")}
                    defaultValue={DEFAULT_CHAIN_SETTINGS.hingeClearance}
                    onChange={onChain.hingeClearance}
                  />
                  <NumberField
                    label="Folga do encaixe na bandeja"
                    value={state.chain.railClearance}
                    min={CHAIN_LIMITS.railClearance[0]}
                    max={CHAIN_LIMITS.railClearance[1]}
                    step={0.01}
                    unit="mm"
                    error={fieldError("railClearance")}
                    defaultValue={DEFAULT_CHAIN_SETTINGS.railClearance}
                    onChange={onChain.railClearance}
                  />
                  <NumberField
                    label="Dobradiças por ripa"
                    value={state.chain.hingesPerLink}
                    min={CHAIN_LIMITS.hingesPerLink[0]}
                    max={CHAIN_LIMITS.hingesPerLink[1]}
                    step={1}
                    error={fieldError("hingesPerLink")}
                    defaultValue={DEFAULT_CHAIN_SETTINGS.hingesPerLink}
                    onChange={onChain.hingesPerLink}
                  />
                  <NumberField
                    label="Dobra máxima"
                    value={state.chain.maxBendDeg}
                    min={CHAIN_LIMITS.maxBendDeg[0]}
                    max={CHAIN_LIMITS.maxBendDeg[1]}
                    step={0.5}
                    unit="°"
                    error={fieldError("maxBendDeg")}
                    defaultValue={DEFAULT_CHAIN_SETTINGS.maxBendDeg}
                    onChange={onChain.maxBendDeg}
                  />
                  <NumberField
                    label="Vão entre ripas"
                    value={state.chain.barGap}
                    min={CHAIN_LIMITS.barGap[0]}
                    max={CHAIN_LIMITS.barGap[1]}
                    step={0.05}
                    unit="mm"
                    error={fieldError("barGap")}
                    defaultValue={DEFAULT_CHAIN_SETTINGS.barGap}
                    onChange={onChain.barGap}
                  />
                </Advanced>
              </ParameterGroup>
            </>
          )}
        </InspectorBody>
        </FieldResetContext.Provider>

        <ExportDock>
          {bedFit.message && (
            <p
              className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs leading-snug text-warning"
              role="note"
              aria-label="Encaixe na mesa"
            >
              {bedFit.message}
            </p>
          )}

          {!currentValid && <ExportBlocker messages={blockerMessages} />}

          <ButtonGroup className="w-full">
            <ExportButton
              className="flex-1"
              onClick={() => exportCurrent("3mf")}
              disabled={exportsRunner.exporting || !currentValid}
            >
              {exportsRunner.exporting ? "Gerando…" : "Exportar 3MF"}
            </ExportButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="lg"
                  aria-label="Outros formatos"
                  disabled={exportsRunner.exporting || !currentValid}
                  className="px-2"
                >
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-64">
                <DropdownMenuItem onSelect={() => exportCurrent("3mf")}>
                  3MF (recomendado)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportCurrent("stl")}>STL</DropdownMenuItem>
                <DropdownMenuItem disabled={!!setBlockingReason} onSelect={exportSet}>
                  Conjunto: 1 bandeja + 2 abas (3MF)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>

          {setBlockingReason ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline" className="w-full text-warning" aria-description={setBlockingReason}>
                  <HugeiconsIcon icon={Alert02Icon} data-icon="inline-start" />
                  Conjunto indisponível
                  <HugeiconsIcon icon={ArrowUp01Icon} data-icon="inline-end" />
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" aria-label="Exportação do conjunto" className="max-w-[calc(100vw-1.5rem)]">
                <p role="note">{setBlockingReason}</p>
              </PopoverContent>
            </Popover>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={exportSet}
              disabled={exportsRunner.exporting}
              title="Exportar 1 bandeja e 2 abas articuladas juntas em um único 3MF, dispostas na mesa"
            >
              <HugeiconsIcon icon={Layers01Icon} strokeWidth={2} data-icon="inline-start" />
              Exportar conjunto (3MF)
            </Button>
          )}

          {exportsRunner.progress && (
            <ExportProgressRow progress={exportsRunner.progress} onCancel={exportsRunner.cancel} />
          )}

          {exportWarning && (
            <p className="text-xs text-warning">{exportWarning}</p>
          )}

          <PreviewStatus previewError={previewError} exportError={exportError} onRetry={retryPreview}>
            {!shown && (currentValid ? "Carregando motor de geometria…" : "Corrija os parâmetros para gerar a prévia.")}
          </PreviewStatus>
        </ExportDock>
      </Inspector>

      <PreviewPane
        data-preview-settings={shown ? JSON.stringify(shown.target.params) : undefined}
      >
        <PreviewStage>
          <SofaViewport
            parts={shownParts}
            previewKey={shown}
            timer={timer}
            fitKey={shown?.kind}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
            gridSectionSize={50}
            gridCellSize={10}
          />
          {shown && <PreviewStats timer={timer} triangles={shown.stats.triangles} />}
          {history.recovered && !isDefaultPart(history.recovered) && (
            <DraftNotice onResume={history.settle} onDiscard={resetCurrentPart} />
          )}
        </PreviewStage>
        <PreviewGuidance>
          <PreviewNotice>
            {!currentValid && shown && (
              <p
                className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm"
                role="status"
              >
                Parâmetros inválidos: mostrando a última peça válida.
              </p>
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls setView={setView} showDimensions={showDimensions} setShowDimensions={setShowDimensions} />
      </PreviewPane>
    </Workbench>
  )
}
