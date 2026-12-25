import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowDown01Icon, LayoutGridIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import { useOpenPart, useRoutePart } from "@/shared/ui/editorRoute"
import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import type { MeshData } from "@/shared/geometry/stl"
import { useBedArea } from "@/shared/bed/useBedArea"
import type { Trace } from "@/shared/timing/previewTimer"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { useMessage } from "@/shared/ui/useMessage"
import { ExportProgressRow, useExportRunner } from "@/shared/ui/useExportRunner"
import { useHistory } from "@/shared/ui/useHistory"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { usePreviewSequence } from "@/shared/ui/previewSequence"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import { Viewport, type CameraView, type ViewPart } from "@/shared/ui/Viewport"
import {
  ActionTooltip,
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

import { CUP_LIMITS, FIT_LIMITS, HOOK_LIMITS, SHELF_LIMITS, SHELF_SPACINGS, TEST_CLEARANCES, TEST_WIDTHS } from "../core/conventions"
import { bedSize, planTestSet } from "../core/layout"
import {
  accessoryOf,
  DEFAULT_CUP,
  DEFAULT_FIT,
  DEFAULT_HOOK,
  DEFAULT_SHELF,
  DEFAULT_STATE,
  DEFAULT_TEST,
  PARTS,
  type CupSettings,
  type FitSettings,
  type HookSettings,
  type ShelfSettings,
  type ShelfSpacing,
  type SkadisPart,
  type SkadisState,
  type TestSeries,
} from "../core/params"
import { printSize, printsOnSide } from "../core/placement"
import { blockingIssues, exportIssues, testSetIssues, validateAccessory } from "../core/validation"
import { SkadisClient, type PreviewResult } from "../worker/client"
import { failureMessages } from "../worker/failure"
import type { Bed, ExportFormat, ExportTarget, PreviewTarget, SetSeries } from "../worker/protocol"
import { BoardGhost } from "./BoardGhost"
import { NumberField, Segmented } from "./controls"
import { isDefaultPart, skadisSession } from "./storage"

const PART_COLOR = "#efbe62"

/** Memoized: re-rendering with unchanged props would redraw the old mesh and delay the frame with the new one. */
const SkadisViewport = memo(Viewport)

const SERIES: readonly SetSeries[] = ["width", "clearance"]

const listMm = (values: readonly number[]) => `${values.map((v) => formatNumber(v, 2)).join(" · ")} mm`

function SeriesTask(props: {
  step: number
  task: SetSeries
  fit: FitSettings
  shown: boolean
  /** Exporting already, or the series doesn't pass validation. */
  blocked: boolean
  exporting: boolean
  onShow: () => void
  onExport: () => void
}) {
  const { step, task, fit, shown, blocked, exporting, onShow, onExport } = props
  const t = useTranslations("skadis.series")
  // What the series varies and the dimension it keeps from the fit.
  const varies =
    task === "width"
      ? t("width.varies", { widths: listMm(TEST_WIDTHS), clearance: formatNumber(fit.clearance, 2) })
      : t("clearance.varies", { clearances: listMm(TEST_CLEARANCES), width: formatNumber(fit.tongueWidth, 2) })
  return (
    <section
      className={`flex flex-col gap-1.5 rounded-md border p-2.5 ${shown ? "border-primary/60 bg-primary/5" : "border-border/80"}`}
      aria-label={t(`${task}.question`)}
      data-series-task={task}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {step}. {t(`${task}.question`)}
        </span>
        <Button
          size="xs"
          variant={shown ? "default" : "outline"}
          aria-pressed={shown}
          onClick={onShow}
          title={shown ? t("single") : t(`${task}.showTitle`)}
        >
          {t("show")}
        </Button>
      </div>
      <p className="text-xs leading-snug text-muted-foreground tabular-nums">{varies}</p>
      <p className="text-xs leading-snug text-muted-foreground">{t(`${task}.observe`)}</p>
      <Button size="xs" variant="secondary" className="self-start" disabled={blocked} busy={exporting} onClick={onExport}>
        {t(`${task}.export`)}
      </Button>
    </section>
  )
}

const SPACING_OPTIONS: readonly { value: `${ShelfSpacing}`; label: string }[] = SHELF_SPACINGS.map((s) => ({ value: `${s}`, label: `${s} mm` }))

const DEFAULTS_OF: Record<SkadisPart, (s: SkadisState) => SkadisState> = {
  hook: (s) => ({ ...s, fit: DEFAULT_FIT, hook: DEFAULT_HOOK }),
  cup: (s) => ({ ...s, fit: DEFAULT_FIT, cup: DEFAULT_CUP }),
  shelf: (s) => ({ ...s, fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }),
  test: (s) => ({ ...s, fit: DEFAULT_FIT, test: DEFAULT_TEST }),
}

interface Shown {
  target: PreviewTarget
  meshes: PreviewResult["meshes"]
  board?: MeshData
  triangles: number
  warning?: Message
  trace: Trace
}

/** Export failures from the worker keep their messages; the runner's own refusal has only text. */
type ExportError = Message[] | string

function inTextField(e: KeyboardEvent): boolean {
  const t = e.target
  return t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
}

export function App() {
  const t = useTranslations("skadis")
  const common = useTranslations("shared.editor")
  const msg = useMessage()
  const { bedArea, setBedArea, notice: bedAreaNotice } = useBedArea()
  const routePart = useRoutePart(PARTS)
  const openPart = useOpenPart()
  // The tab keeps one draft for every part (the fit is shared); the route says which one is open.
  const atRoute = (s: SkadisState): SkadisState => (routePart && s.part !== routePart ? { ...s, part: routePart } : s)
  const history = useHistory<SkadisState>(atRoute(DEFAULT_STATE), skadisSession, atRoute)
  const state = history.value
  const set = history.set
  const { undo, redo } = history

  const [view, setView] = useState<{ mode: CameraView; n: number }>({ mode: "orbit", n: 0 })
  const [showDimensions, setShowDimensions] = useState(false)
  const [showBoard, setShowBoard] = useState(true)
  const [shown, setShown] = useState<Shown | null>(null)
  const [previewError, setPreviewError] = useState<{ target: PreviewTarget; messages: Message[] } | null>(null)
  const [retry, setRetry] = useState(0)
  const [exportError, setExportError] = useState<ExportError | null>(null)
  const [exportWarning, setExportWarning] = useState<Message | null>(null)

  const exportsRunner = useExportRunner({ mapFailure: failureMessages })
  const timer = usePreviewTimer()
  const sequence = usePreviewSequence()
  const clientRef = useRef<SkadisClient | null>(null)

  // A layout effect: the preview request runs in one too and needs the client on the first commit.
  useLayoutEffect(() => {
    const client = new SkadisClient()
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
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [undo, redo])

  const acc = useMemo(() => accessoryOf(state), [state])
  const issues = useMemo(() => validateAccessory(acc), [acc])
  const setSeries: SetSeries | null = state.part === "test" && state.test.series !== "single" ? state.test.series : null
  const bed = useMemo<Bed>(() => [bedArea.bedWidth, bedArea.bedDepth], [bedArea.bedWidth, bedArea.bedDepth])
  const diagnostics = useMemo(
    () => (setSeries ? testSetIssues(state.fit, setSeries, bedArea) : exportIssues(acc, bedArea)),
    [setSeries, state.fit, acc, bedArea]
  )
  const errors = useMemo(() => blockingIssues(diagnostics), [diagnostics])
  const bedIssue = diagnostics.find((d) => d.severity === "warning")
  const bedWarning = bedIssue ? msg(bedIssue.message) : null
  const previewable = errors.length === 0
  const target = useMemo<PreviewTarget>(
    () => (setSeries ? { kind: "testSet", fit: state.fit, series: setSeries, bed } : { kind: "part", acc, board: showBoard }),
    [setSeries, state.fit, bed, acc, showBoard]
  )

  // In the edit's commit, so the trace starts from the input that caused it.
  useLayoutEffect(() => {
    const client = clientRef.current
    if (!previewable || !client) return sequence.invalidate()
    const trace = timer.begin("worker")
    const accept = sequence.request(trace.id)
    client.preview(target).then(
      (res) => {
        if (!res || !accept(true)) return
        timer.addJobs(trace, res.timings)
        setShown({ target, meshes: res.meshes, board: res.board, triangles: res.triangles, warning: res.warning, trace })
        setPreviewError(null)
      },
      (err: unknown) => {
        if (!accept(false)) return
        setPreviewError({ target, messages: err instanceof Error ? failureMessages(err) : [message("shared.kernel.previewFailed")] })
      }
    )
  }, [previewable, target, timer, retry, sequence])

  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [shown, timer])

  const retryPreview = useCallback(() => {
    clientRef.current?.resetPreviewPool()
    setPreviewError(null)
    setRetry((n) => n + 1)
  }, [])

  const on = useMemo(() => {
    const fit = (key: keyof FitSettings) => (v: number) => set((s) => ({ ...s, fit: { ...s.fit, [key]: v } }), `fit.${key}`)
    const hook = (key: keyof HookSettings) => (v: number) => set((s) => ({ ...s, hook: { ...s.hook, [key]: v } }), `hook.${key}`)
    const cup = (key: keyof CupSettings) => (v: number) => set((s) => ({ ...s, cup: { ...s.cup, [key]: v } }), `cup.${key}`)
    const shelf = (key: Exclude<keyof ShelfSettings, "spacing">) => (v: number) =>
      set((s) => ({ ...s, shelf: { ...s.shelf, [key]: v } }), `shelf.${key}`)
    return {
      thickness: fit("thickness"),
      tongueWidth: fit("tongueWidth"),
      clearance: fit("clearance"),
      reach: hook("reach"),
      tipHeight: hook("tipHeight"),
      armThickness: hook("armThickness"),
      cupWidth: cup("width"),
      cupDepth: cup("depth"),
      cupHeight: cup("height"),
      wall: cup("wall"),
      cupFloor: cup("floor"),
      cornerRadius: cup("cornerRadius"),
      shelfWidth: shelf("width"),
      shelfDepth: shelf("depth"),
      shelfFloor: shelf("floor"),
      lipHeight: shelf("lipHeight"),
      spacing: (v: `${ShelfSpacing}`) => {
        const spacing = SHELF_SPACINGS.find((s) => `${s}` === v)
        if (spacing) set((s) => ({ ...s, shelf: { ...s.shelf, spacing } }))
      },
      series: (series: TestSeries) => set((s) => ({ ...s, test: { ...s.test, series } })),
    }
  }, [set])

  const resetPart = useCallback(() => set((s) => DEFAULTS_OF[s.part](s)), [set])
  const openTestPiece = useCallback(() => {
    set((s) => ({ ...s, part: "test", test: { ...s.test, series: "single" } }))
    openPart?.("test")
  }, [set, openPart])

  const runExport = useCallback(
    async (exportTarget: ExportTarget) => {
      const client = clientRef.current
      if (!client) return
      setExportError(null)
      setExportWarning(null)
      // The warning stays a Message, so it follows a language switch.
      let warning: Message | undefined
      const outcome = await exportsRunner.run(async ({ signal, onProgress }) => {
        const result = await client.exportFile(exportTarget, { signal, onProgress })
        warning = result.warning
        return { file: result.file }
      })
      if (outcome.ok) {
        if (warning) setExportWarning(warning)
      } else if (!("aborted" in outcome)) {
        setExportError(outcome.failure ?? outcome.error)
      }
    },
    [exportsRunner]
  )

  // A 4-piece test series is a bed-dependent multi-part layout, so bed overflow blocks set export while keeping 3D preview.
  const canExport = errors.length === 0 && !(setSeries && bedWarning)
  const exportCurrent = (format: ExportFormat) => {
    if (!canExport || exportsRunner.exporting) return
    void runExport(setSeries ? { kind: "testSet", fit: state.fit, series: setSeries, bed } : { kind: "part", acc, format, bed })
  }

  const fieldError = (field: string) => {
    const issue = issues.find((i) => i.field === field)
    return issue && msg(issue.message)
  }
  const blockerMessages = [...new Set(errors.map((i) => msg(i.message)))]

  const size = printSize(acc)
  const onBed = bedSize(acc, bedArea)
  const setPlan = setSeries ? planTestSet(state.fit, setSeries, bedArea) : null
  const summary: WorkbenchSummary = setPlan
    ? {
        dimensions: `${formatNumber(setPlan.size[0], 1)} × ${formatNumber(setPlan.size[1], 1)} mm`,
        details: [t("summary.series")],
      }
    : {
        dimensions: `${formatNumber(onBed.size[0], 1)} × ${formatNumber(onBed.size[1], 1)} × ${formatNumber(size[2], 1)} mm`,
        details: [t(printsOnSide(acc) ? "summary.onSide" : "summary.upright"), ...(onBed.turned ? [t("summary.turned")] : [])],
      }
  const bedStatus: WorkbenchBedStatus = {
    overflows: !!bedWarning,
    reason: bedWarning ?? (!setPlan && onBed.turned ? common("bedTurned") : undefined),
  }

  const parts = useMemo<ViewPart[]>(() => (shown ? shown.meshes.map(({ mesh, offset }) => ({ mesh, offset, color: PART_COLOR })) : []), [shown])
  const ghost = showBoard && shown?.board ? shown.board : null
  const fitKey = shown ? (shown.target.kind === "testSet" ? "set" : shown.target.acc.kind) : undefined
  const previewSettings = shown ? JSON.stringify(shown.target.kind === "testSet" ? shown.target : shown.target.acc) : undefined
  const failed = previewError && previewError.target === target ? previewError.messages.map(msg).join(" ") : null
  const exportErrorText = exportError === null ? null : typeof exportError === "string" ? exportError : exportError.map(msg).join(" ")
  const stale = !previewable && shown

  return (
    <Workbench
      tool="skadis"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={bedStatus}
      summary={summary}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      undo={undo}
      redo={redo}
      reset={resetPart}
      isDefault={isDefaultPart(state)}
    >
      <Inspector>
        <FieldResetContext.Provider value={history.isolate}>
        <ControlDragContext.Provider value={sequence.drag}>
        <InspectorBody>
          <p className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs leading-snug text-warning" role="note">
            {t.rich("beta", { strong: (chunks) => <strong className="font-semibold">{chunks}</strong> })}
          </p>
          {bedAreaNotice && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning" role="status">
              {bedAreaNotice}
            </p>
          )}

          <ParameterGroup title={t("groups.fit")} icon="connect">
            <NumberField
              label={t("fields.thickness")}
              hint={t("fields.thicknessHint")}
              value={state.fit.thickness}
              min={FIT_LIMITS.thickness[0]}
              max={FIT_LIMITS.thickness[1]}
              step={0.05}
              unit="mm"
              error={fieldError("fit.thickness")}
              defaultValue={DEFAULT_FIT.thickness}
              onChange={on.thickness}
            />
            <NumberField
              label={t("fields.tongueWidth")}
              value={state.fit.tongueWidth}
              min={FIT_LIMITS.tongueWidth[0]}
              max={FIT_LIMITS.tongueWidth[1]}
              step={0.05}
              unit="mm"
              error={fieldError("fit.tongueWidth")}
              defaultValue={DEFAULT_FIT.tongueWidth}
              onChange={on.tongueWidth}
            />
            <NumberField
              label={t("fields.clearance")}
              hint={t("fields.clearanceHint")}
              value={state.fit.clearance}
              min={FIT_LIMITS.clearance[0]}
              max={FIT_LIMITS.clearance[1]}
              step={0.05}
              unit="mm"
              error={fieldError("fit.clearance")}
              defaultValue={DEFAULT_FIT.clearance}
              onChange={on.clearance}
            />
            {state.part !== "test" && (
              <p className="text-xs leading-snug text-muted-foreground">
                {t.rich("untested", {
                  test: (chunks) => (
                    <button type="button" className="font-medium text-foreground underline underline-offset-2 hover:text-foreground/80" onClick={openTestPiece}>
                      {chunks}
                    </button>
                  ),
                })}
              </p>
            )}
          </ParameterGroup>

          {state.part === "hook" && (
            <ParameterGroup title={t("groups.hook")}>
              <NumberField label={t("fields.reach")} hint={t("fields.reachHint")} value={state.hook.reach} min={HOOK_LIMITS.reach[0]} max={HOOK_LIMITS.reach[1]} unit="mm" error={fieldError("hook.reach")} defaultValue={DEFAULT_HOOK.reach} onChange={on.reach} />
              <NumberField label={t("fields.tipHeight")} value={state.hook.tipHeight} min={HOOK_LIMITS.tipHeight[0]} max={HOOK_LIMITS.tipHeight[1]} step={0.5} unit="mm" error={fieldError("hook.tipHeight")} defaultValue={DEFAULT_HOOK.tipHeight} onChange={on.tipHeight} />
              <NumberField label={t("fields.armThickness")} value={state.hook.armThickness} min={HOOK_LIMITS.armThickness[0]} max={HOOK_LIMITS.armThickness[1]} step={0.5} unit="mm" error={fieldError("hook.armThickness")} defaultValue={DEFAULT_HOOK.armThickness} onChange={on.armThickness} />
            </ParameterGroup>
          )}

          {state.part === "cup" && (
            <ParameterGroup title={t("groups.cup")}>
              <NumberField label={t("fields.width")} value={state.cup.width} min={CUP_LIMITS.width[0]} max={CUP_LIMITS.width[1]} unit="mm" error={fieldError("cup.width")} defaultValue={DEFAULT_CUP.width} onChange={on.cupWidth} />
              <NumberField label={t("fields.depth")} value={state.cup.depth} min={CUP_LIMITS.depth[0]} max={CUP_LIMITS.depth[1]} unit="mm" error={fieldError("cup.depth")} defaultValue={DEFAULT_CUP.depth} onChange={on.cupDepth} />
              <NumberField label={t("fields.height")} value={state.cup.height} min={CUP_LIMITS.height[0]} max={CUP_LIMITS.height[1]} unit="mm" error={fieldError("cup.height")} defaultValue={DEFAULT_CUP.height} onChange={on.cupHeight} />
              <NumberField label={t("fields.wall")} value={state.cup.wall} min={CUP_LIMITS.wall[0]} max={CUP_LIMITS.wall[1]} step={0.1} unit="mm" error={fieldError("cup.wall")} defaultValue={DEFAULT_CUP.wall} onChange={on.wall} />
              <NumberField label={t("fields.floor")} value={state.cup.floor} min={CUP_LIMITS.floor[0]} max={CUP_LIMITS.floor[1]} step={0.1} unit="mm" error={fieldError("cup.floor")} defaultValue={DEFAULT_CUP.floor} onChange={on.cupFloor} />
              <NumberField label={t("fields.cornerRadius")} value={state.cup.cornerRadius} min={CUP_LIMITS.cornerRadius[0]} max={CUP_LIMITS.cornerRadius[1]} step={0.5} unit="mm" error={fieldError("cup.cornerRadius")} defaultValue={DEFAULT_CUP.cornerRadius} onChange={on.cornerRadius} />
            </ParameterGroup>
          )}

          {state.part === "shelf" && (
            <ParameterGroup title={t("groups.shelf")}>
              <NumberField label={t("fields.width")} value={state.shelf.width} min={SHELF_LIMITS.width[0]} max={SHELF_LIMITS.width[1]} unit="mm" error={fieldError("shelf.width")} defaultValue={DEFAULT_SHELF.width} onChange={on.shelfWidth} />
              <NumberField label={t("fields.depth")} value={state.shelf.depth} min={SHELF_LIMITS.depth[0]} max={SHELF_LIMITS.depth[1]} unit="mm" error={fieldError("shelf.depth")} defaultValue={DEFAULT_SHELF.depth} onChange={on.shelfDepth} />
              <NumberField label={t("fields.shelfFloor")} value={state.shelf.floor} min={SHELF_LIMITS.floor[0]} max={SHELF_LIMITS.floor[1]} step={0.1} unit="mm" error={fieldError("shelf.floor")} defaultValue={DEFAULT_SHELF.floor} onChange={on.shelfFloor} />
              <NumberField label={t("fields.lipHeight")} hint={t("fields.lipHeightHint")} value={state.shelf.lipHeight} min={SHELF_LIMITS.lipHeight[0]} max={SHELF_LIMITS.lipHeight[1]} step={0.5} unit="mm" error={fieldError("shelf.lipHeight")} defaultValue={DEFAULT_SHELF.lipHeight} onChange={on.lipHeight} />
              <Segmented label={t("fields.spacing")} value={`${state.shelf.spacing}`} options={SPACING_OPTIONS} error={fieldError("shelf.spacing")} defaultValue={`${DEFAULT_SHELF.spacing}`} onChange={on.spacing} />
            </ParameterGroup>
          )}

          {state.part === "test" && (
            <ParameterGroup title={t("groups.test")}>
              {SERIES.map((task, i) => (
                <SeriesTask
                  key={task}
                  step={i + 1}
                  task={task}
                  fit={state.fit}
                  shown={state.test.series === task}
                  blocked={testSetIssues(state.fit, task, bedArea).length > 0}
                  exporting={exportsRunner.exporting}
                  onShow={() => on.series(state.test.series === task ? "single" : task)}
                  onExport={() => runExport({ kind: "testSet", fit: state.fit, series: task, bed })}
                />
              ))}
              <p className="text-xs leading-snug text-muted-foreground">
                {t("test.engraving")}
                {setSeries && (
                  <>
                    {" "}
                    {t.rich("test.back", {
                      back: (chunks) => (
                        <button type="button" className="font-medium text-foreground underline underline-offset-2 hover:text-foreground/80" onClick={() => on.series("single")}>
                          {chunks}
                        </button>
                      ),
                    })}
                  </>
                )}
              </p>
            </ParameterGroup>
          )}

          <p className="text-xs leading-snug text-muted-foreground">
            {t(`printHints.${state.part}`)} {t(setSeries ? "previewNote.series" : "previewNote.part")}
          </p>
        </InspectorBody>
        </ControlDragContext.Provider>
        </FieldResetContext.Provider>

        <ExportDock>
          {bedWarning && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs leading-snug text-warning" role="note" aria-label={common("bedFit")}>
              {bedWarning}
            </p>
          )}
          {errors.length > 0 && <ExportBlocker messages={blockerMessages} />}

          <ButtonGroup className="w-full">
            <ExportButton className="flex-1" onClick={() => exportCurrent("3mf")} disabled={!canExport} busy={exportsRunner.exporting}>
              {exportsRunner.exporting ? common("exporting") : setSeries ? t("export.series") : common("export3mf")}
            </ExportButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="lg" aria-label={common("otherFormats")} disabled={!canExport || !!setSeries} busy={exportsRunner.exporting} className="px-2">
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-56">
                <DropdownMenuItem onSelect={() => exportCurrent("3mf")}>{common("recommended")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportCurrent("stl")}>STL</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>

          {exportsRunner.progress && <ExportProgressRow progress={exportsRunner.progress} onCancel={exportsRunner.cancel} />}
          {exportWarning && <p className="text-xs text-warning">{msg(exportWarning)}</p>}

          <PreviewStatus previewError={failed} exportError={exportErrorText} onRetry={retryPreview}>
            {!shown && common(previewable ? "loading" : "fixParameters")}
          </PreviewStatus>
        </ExportDock>
      </Inspector>

      <PreviewPane
        data-preview-settings={previewSettings}
      >
        <PreviewStage>
          <SkadisViewport
            parts={parts}
            previewKey={shown}
            timer={timer}
            fitKey={fitKey}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
            gridSectionSize={50}
            gridCellSize={10}
          >
            {ghost && <BoardGhost mesh={ghost} />}
          </SkadisViewport>
          {shown && <PreviewStats timer={timer} triangles={shown.triangles} />}
          {history.recovered && !isDefaultPart(history.recovered) && (
            <DraftNotice onResume={history.settle} onDiscard={resetPart} />
          )}
        </PreviewStage>
        <PreviewGuidance>
          <PreviewNotice>
            {stale && (
              <p className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm" role="status">
                {common("lastValid")}
              </p>
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          setView={setView}
          showDimensions={showDimensions}
          setShowDimensions={setShowDimensions}
          viewTools={
            <ActionTooltip
              label={t("board.label")}
              description={t(setSeries ? "board.unavailable" : "board.description")}
              disabled={!!setSeries}
            >
              <Button
                size="sm"
                variant={showBoard && !setSeries ? "default" : "ghost"}
                aria-pressed={showBoard && !setSeries}
                aria-label={t("board.label")}
                disabled={!!setSeries}
                className="gap-1.5 px-2"
                onClick={() => setShowBoard((v) => !v)}
              >
                <HugeiconsIcon icon={LayoutGridIcon} className="size-4" />
                <span className="@max-[580px]/preview:sr-only">{t("board.label")}</span>
              </Button>
            </ActionTooltip>
          }
        />
      </PreviewPane>
    </Workbench>
  )
}
