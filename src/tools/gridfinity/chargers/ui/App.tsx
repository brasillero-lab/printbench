import { useTranslations } from "next-intl"
import { useEffect, useLayoutEffect, useState, useRef } from "react"
import { ArrowDown01Icon, PlugSocketIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Slider } from "@/components/ui/slider"
import { useBedArea } from "@/shared/bed/useBedArea"
import { errorMessage } from "@/shared/errors"
import { message, type Message } from "@/shared/message"
import { useMessage } from "@/shared/ui/useMessage"
import { formatNumber, formatMm } from "@/shared/format"
import type { Trace } from "@/shared/timing/previewTimer"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { usePreviewSequence } from "@/shared/ui/previewSequence"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { historySlot, useHistory } from "@/shared/ui/useHistory"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import { useExportRunner, ExportProgressRow } from "@/shared/ui/useExportRunner"
import { Viewport, type CameraView } from "@/shared/ui/Viewport"
import {
  ActionTooltip,
  ExportBlocker,
  ExportButton,
  ExportDock,
  Inspector,
  InspectorBody,
  PreviewNotice,
  PreviewPane,
  PreviewStage,
  PreviewStatus,
  PreviewGuidance,
  PreviewHint,
  ViewportControls,
  Workbench,
} from "@/shared/ui/Workbench"
import {
  DEFAULT_GRID,
  HEIGHT,
  clearanceError,
  UNITS,
  hasPlugs,
  layout,
  type Grid,
} from "../core/grid"
import { CHARGER_HEIGHT, collarHeight, seat } from "../core/plugs"
import { ChargerClient } from "../worker/client"
import type { Format } from "../worker/build"
import { HEIGHT_UNIT, PITCH } from "../../core/spec"
import { Cells } from "./Cells"
import { Controls } from "./Controls"
import { isDraft, isDefaultDraft, sizeError, type Draft } from "../core/draft"
import {
  CellEditor,
  CellPicker,
  SelectionHint,
  useSelection,
} from "./CellEditor"

const MAX_LIFT = 44
const session = historySlot<Draft>({
  key: "printbench:gridfinity:chargers:1",
  encode: JSON.stringify,
  decode: (raw) => {
    const parsed: unknown = JSON.parse(raw)
    return isDraft(parsed) ? parsed : undefined
  },
})

interface Shown {
  grid: Grid
  result: NonNullable<Awaited<ReturnType<ChargerClient["preview"]>>>
  trace: Trace
}

function useHolder(grid: Grid, examples: boolean, invalid: boolean) {
  const timer = usePreviewTimer()
  const sequence = usePreviewSequence()
  const client = useRef<ChargerClient | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const [failed, setFailed] = useState<{
    grid: Grid
    examples: boolean
    message: Message | string
  } | null>(null)
  const [retry, setRetry] = useState(0)
  useLayoutEffect(() => {
    const instance = new ChargerClient()
    client.current = instance
    return () => {
      client.current = null
      instance.dispose()
    }
  }, [])
  useLayoutEffect(() => {
    if (invalid || !client.current) return sequence.invalidate()
    const trace = timer.begin("worker")
    const accept = sequence.request(trace.id)
    client.current.preview(grid, examples).then(
      (result) => {
        if (!result || !accept(true)) return
        timer.addJobs(trace, result.timings)
        setShown({ grid, result, trace })
        setFailed(null)
      },
      (e: unknown) => {
        if (accept(false))
          setFailed({
            grid,
            examples,
            message: errorMessage(e, message("chargers.errors.preview")),
          })
      }
    )
  }, [grid, examples, invalid, timer, retry, sequence])
  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [timer, shown])
  const error =
    failed?.grid === grid && failed.examples === examples
      ? failed.message
      : null
  return {
    shown,
    drag: sequence.drag,
    client,
    timer,
    error,
    onRetry: () => {
      setFailed(null)
      setRetry((n) => n + 1)
    },
  }
}

const exportFailure = (e: unknown) => errorMessage(e, message("chargers.errors.worker"))

export function App() {
  const t = useTranslations("chargers.app")
  const common = useTranslations("shared.editor")
  const msg = useMessage()
  const history = useHistory<Draft>(DEFAULT_GRID, session)
  const { value: grid, undo, redo } = history
  const { bedArea, setBedArea, notice } = useBedArea()
  const [view, setView] = useState<{ mode: CameraView; n: number }>({
    mode: "orbit",
    n: 0,
  })
  const [dimensions, setDimensions] = useState(false)
  const [show, setShow] = useState(false)
  const [lift, setLift] = useState(0)
  const selection = useSelection(grid)
  const reset = () => {
    history.set(() => DEFAULT_GRID)
    selection.close()
  }
  const issues = [
    sizeError(grid, "columns"),
    sizeError(grid, "rows"),
    clearanceError(grid),
  ].filter((issue) => issue !== undefined)
  const issue = issues.length > 0
  const plugged = hasPlugs(grid)
  const examples = show && plugged
  const { shown, drag, client, timer, error, onRetry } = useHolder(
    grid,
    examples,
    issue
  )
  const runner = useExportRunner({ mapFailure: exportFailure })
  const [exportError, setExportError] = useState<Message | string | null>(null)
  const [warning, setWarning] = useState<Message | null>(null)
  const displayed = shown?.grid ?? grid
  const { width, depth, turn } = layout(displayed, bedArea)
  const requested = layout(grid, bedArea)
  const { overflows } = requested
  const ready = !issue && !runner.exporting
  const exportHint = runner.exporting ? t("exportWait") : t("exportHolder")
  const bedWarning = overflows ? t("bedOverflow") : undefined
  const download = async (format: Format) => {
    const instance = client.current
    if (!instance || !ready) return
    setExportError(null)
    setWarning(null)
    // The runner shows warnings as text; the mesh's own warning stays a message.
    let meshWarning: Message | undefined
    const result = await runner.run((opts) =>
      instance.export(grid, bedArea, format, opts).then(({ file, warning }) => ((meshWarning = warning), { file }))
    )
    if (result.ok) setWarning(meshWarning ?? null)
    else if ("error" in result) setExportError(result.failure ?? result.error)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.defaultPrevented ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return
      const key = e.key.toLowerCase()
      if (key !== "z" && key !== "y") return
      e.preventDefault()
      if (key === "y" || e.shiftKey) redo()
      else undo()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [undo, redo])

  const parts = shown
    ? shown.result.meshes.map((mesh) => ({ mesh, color: "#179ca2" }))
    : []
  const triangles = shown
    ? shown.result.meshes.reduce((n, m) => n + m.indices.length / 3, 0)
    : 0
  const extra = shown?.result.examples
  const tallest =
    extra && shown
      ? Math.max(
          ...shown.grid.cells.map(({ type }) =>
            type === "none"
              ? HEIGHT
              : seat(type) + collarHeight(type) + CHARGER_HEIGHT
          )
        )
      : HEIGHT
  const total = extra ? tallest + MAX_LIFT : HEIGHT
  const stale = !!shown && (issue || error)
  const canPick =
    shown?.grid.columns === grid.columns && shown.grid.rows === grid.rows
  return (
    <Workbench
      tool="gridfinity"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={{
        overflows,
        reason:
          bedWarning ??
          (requested.turn ? common("bedTurned") : undefined),
      }}
      summary={{
        dimensions:
          [width, depth, HEIGHT].map((n) => formatNumber(n)).join(" × ") +
          " mm",
        details: [
          `${formatNumber(displayed.columns)} × ${formatNumber(displayed.rows)} · ${formatNumber(UNITS)} U`,
          ...(turn ? [t("turned")] : []),
        ],
      }}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      undo={undo}
      redo={redo}
      reset={reset}
      isDefault={isDefaultDraft(grid)}
    >
      <Inspector>
        <FieldResetContext.Provider value={history.isolate}>
          <InspectorBody>
            {notice && (
              <p role="status" className="text-xs text-warning">
                {notice}
              </p>
            )}
            <ControlDragContext.Provider
              value={{
                start: () => {
                  // Commit typed dimensions before taking the resize snapshot.
                  if (document.activeElement instanceof HTMLInputElement)
                    document.activeElement.blur()
                  drag.start()
                  history.begin()
                },
                end: () => {
                  drag.end()
                  history.commit()
                },
              }}
            >
              <Controls history={history} />
            </ControlDragContext.Provider>
          </InspectorBody>
        </FieldResetContext.Provider>
        <ExportDock>
          {bedWarning && (
            <p role="note" className="text-xs text-warning">
              {bedWarning}
            </p>
          )}
          {issue ? (
            <ExportBlocker messages={issues.map(msg)} />
          ) : (
            <ButtonGroup className="w-full">
              <ActionTooltip
                label={common("export3mf")}
                description={exportHint}
                disabled={!ready}
                side="top"
                className="flex-1"
              >
                <ExportButton
                  disabled={!ready}
                  className="w-full rounded-r-none"
                  onClick={() => download("3mf")}
                >
                  {runner.exporting ? common("exporting") : common("export3mf")}
                </ExportButton>
              </ActionTooltip>
              <DropdownMenu>
                <ActionTooltip
                  label={common("otherFormats")}
                  description={ready ? t("chooseFormat") : exportHint}
                  disabled={!ready}
                  side="top"
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label={common("otherFormats")}
                      size="lg"
                      className="rounded-l-none px-2"
                      disabled={!ready}
                    >
                      <HugeiconsIcon icon={ArrowDown01Icon} />
                    </Button>
                  </DropdownMenuTrigger>
                </ActionTooltip>
                <DropdownMenuContent side="top" align="end">
                  <DropdownMenuItem onSelect={() => download("3mf")}>
                    {common("recommended")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => download("stl")}>
                    STL
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>
          )}
          {runner.progress && (
            <ExportProgressRow
              progress={runner.progress}
              onCancel={runner.cancel}
            />
          )}
          {warning && <p className="text-xs text-warning">{msg(warning)}</p>}
          <PreviewStatus
            previewError={error && msg(error)}
            exportError={exportError && msg(exportError)}
            onRetry={onRetry}
          >
            {!shown &&
              (issue
                ? grid.invalid
                  ? t("fixSize")
                  : t("fixClearance")
                : common("loading"))}
          </PreviewStatus>
        </ExportDock>
      </Inspector>
      <PreviewPane
        data-preview-settings={shown ? JSON.stringify(shown.grid) : undefined}
      >
        <PreviewStage>
          <Viewport
            parts={parts}
            previewKey={shown}
            timer={timer}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={dimensions}
            fitKey={
              shown
                ? `${shown.grid.columns}x${shown.grid.rows}-${total}`
                : undefined
            }
            frame={
              shown && extra
                ? {
                    min: [-width / 2, -depth / 2, 0],
                    max: [width / 2, depth / 2, total],
                  }
                : undefined
            }
            gridSectionSize={PITCH}
            gridCellSize={HEIGHT_UNIT}
          >
            {shown && (
              <Cells
                grid={shown.grid}
                selected={selection.selected}
                anchor={selection.anchor}
                onMiss={selection.close}
                pick={(name, mode) => {
                  if (canPick) selection.pick(name, mode)
                }}
                examples={extra}
                lift={lift}
              />
            )}
          </Viewport>
          <CellEditor history={history} selection={selection} />
          {shown && <PreviewStats timer={timer} triangles={triangles} />}
          {history.recovered && !isDefaultDraft(history.recovered) && (
            <DraftNotice onResume={history.settle} onDiscard={reset} />
          )}
        </PreviewStage>
        <PreviewGuidance>
          <PreviewHint>
            <SelectionHint selection={canPick ? selection : null} />
          </PreviewHint>
          <PreviewNotice>
            {stale && (
              <p
                role="status"
                className="rounded-md bg-card px-2 py-1 text-xs text-destructive"
              >
                {t("stale")}
              </p>
            )}
            <CellPicker grid={grid} selection={selection} />
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          setView={setView}
          showDimensions={dimensions}
          setShowDimensions={setDimensions}
          viewTools={
            <ActionTooltip
              label={t("chargers")}
              description={plugged ? t("chargersShow") : t("chargersPick")}
              disabled={!plugged}
            >
              <Button
                size="sm"
                aria-label={t("chargers")}
                variant={examples ? "default" : "ghost"}
                aria-pressed={examples}
                disabled={!plugged}
                onClick={() => setShow(!show)}
              >
                <HugeiconsIcon icon={PlugSocketIcon} /> {t("chargers")}
              </Button>
            </ActionTooltip>
          }
          viewAdjustment={
            examples && (
              <>
                <span className="text-xs">{t("lift")}</span>
                <Slider
                  className="w-28"
                  thumbLabel={t("liftLabel")}
                  min={0}
                  max={MAX_LIFT}
                  step={1}
                  value={[lift]}
                  onValueChange={([v]) => setLift(v)}
                />
                <span className="w-11 text-right text-xs tabular-nums">
                  {formatMm(lift)}
                </span>
              </>
            )
          }
        />
      </PreviewPane>
    </Workbench>
  )
}
