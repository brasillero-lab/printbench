import { useEffect, useLayoutEffect, useMemo, useState, useRef } from "react"
import {
  ArrowDown01Icon,
  Grid2X2Icon,
  PlugSocketIcon,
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
import { Slider } from "@/components/ui/slider"
import { useBedArea } from "@/shared/bed/useBedArea"
import { formatNumber, formatMm } from "@/shared/format"
import type { Trace } from "@/shared/timing/previewTimer"
import { CellPaintOverlay } from "@/shared/ui/CellPaintOverlay"
import { uniformCellGrid } from "@/shared/ui/cellPaintGrid"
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
  MAX_SIDE,
  activeMask,
  clearanceError,
  diagnose,
  footprint,
  keepLargest,
  maskError,
  setOffCells,
  UNITS,
  hasPlugs,
  layout,
  type Grid,
} from "../core/grid"
import { CHARGER_HEIGHT, collarHeight, seat } from "../core/plugs"
import { ChargerClient } from "../worker/client"
import type { Format } from "../worker/build"
import { binOuterSize, HEIGHT_UNIT, PITCH } from "../../core/spec"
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
// Clears the label and outline drawn just above the block.
const PAINT_Z = HEIGHT + 0.15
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
    message: string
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
            message:
              e instanceof Error ? e.message : "Falha ao gerar a prévia.",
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

export function App() {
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
  const [paintMode, setPaintMode] = useState(false)
  const [stroking, setStroking] = useState(false)
  const reset = () => {
    history.set(() => DEFAULT_GRID)
    selection.close()
  }
  const fieldIssues = [
    sizeError(grid, "columns"),
    sizeError(grid, "rows"),
    clearanceError(grid),
  ].filter((message) => message !== undefined)
  const mask = useMemo(() => activeMask(grid), [grid])
  const diag = useMemo(() => diagnose(grid), [grid])
  const maskIssue = maskError(grid)
  const issues = maskIssue ? [...fieldIssues, maskIssue] : fieldIssues
  const issue = issues.length > 0
  // Loose parts still build, so the scene shows what the message is about.
  const unbuildable = fieldIssues.length > 0 || !diag.active
  // The only cell of a block can't go, but one left removed by a resize must be able to come back.
  const canPaint = grid.cells.length > 1 || !diag.active
  // Cleared for good, so growing the grid again does not bring the mode back.
  if (paintMode && !canPaint) setPaintMode(false)
  const painting = paintMode && canPaint
  const plugged = hasPlugs(grid)
  const examples = show && plugged
  const { shown, drag, client, timer, error, onRetry } = useHolder(
    grid,
    examples,
    unbuildable
  )
  const runner = useExportRunner()
  const [exportError, setExportError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const displayed = shown?.grid ?? grid
  const { width, depth, turn } = layout(displayed, bedArea)
  const block = footprint(displayed)
  const requested = layout(grid, bedArea)
  const paintGrid = useMemo(
    () => uniformCellGrid(grid.columns, grid.rows, PITCH, PAINT_Z),
    [grid.columns, grid.rows]
  )
  const { overflows } = requested
  const ready = !issue && !runner.exporting
  const exportHint = runner.exporting
    ? "Aguarde o fim da exportação."
    : "Baixar somente o suporte"
  const bedWarning = overflows
    ? "A grade ultrapassa a mesa nos dois sentidos. Reduza as colunas ou as linhas."
    : undefined
  const download = async (format: Format) => {
    const instance = client.current
    if (!instance || !ready) return
    setExportError(null)
    setWarning(null)
    const result = await runner.run((opts) =>
      instance.export(grid, bedArea, format, opts)
    )
    if (result.ok) setWarning(result.warning ?? null)
    else if ("error" in result) setExportError(result.error)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return
      if (e.key === "Escape") setPaintMode(false)
      if (!(e.ctrlKey || e.metaKey)) return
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
  // The whole grid with removed cells and their plugs, so painting never moves the camera.
  const tallest = show
    ? Math.max(
        ...displayed.cells.map(({ type }) =>
          type === "none"
            ? HEIGHT
            : seat(type) + collarHeight(type) + CHARGER_HEIGHT
        )
      )
    : HEIGHT
  const [frameX, frameY] = [displayed.columns, displayed.rows].map(
    (n) => binOuterSize(n) / 2
  )
  const total = tallest > HEIGHT ? tallest + MAX_LIFT : HEIGHT
  const stale = !!shown && (unbuildable || error)
  const sameSize =
    shown?.grid.columns === grid.columns && shown.grid.rows === grid.rows
  const canPick = sameSize && diag.active > 0
  const shownMask = useMemo(
    () => (shown && sameSize ? activeMask(shown.grid) : null),
    [shown, sameSize]
  )
  const maskActions = maskIssue && !fieldIssues.length && (
    <div className="flex flex-wrap gap-1.5">
      {diag.componentCount > 1 && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => history.set(keepLargest)}
        >
          Manter só a maior
        </Button>
      )}
      {!painting && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            selection.close()
            setPaintMode(true)
          }}
        >
          Corrigir no 3D
        </Button>
      )}
      {history.canUndo && (
        <Button size="xs" variant="ghost" onClick={undo}>
          Desfazer
        </Button>
      )}
    </div>
  )
  return (
    <Workbench
      tool="gridfinity"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={{
        overflows,
        reason:
          bedWarning ??
          (requested.turn ? "A peça cabe na mesa girada 90°." : undefined),
      }}
      summary={{
        dimensions:
          [width, depth, HEIGHT].map((n) => formatNumber(n)).join(" × ") +
          " mm",
        details: [
          `${formatNumber(block.columns)} × ${formatNumber(block.rows)} · ${formatNumber(UNITS)} U`,
          ...(turn ? ["Girada na mesa"] : []),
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
            <ExportBlocker
              messages={issues}
              actions={maskActions || undefined}
            />
          ) : (
            <ButtonGroup className="w-full">
              <ActionTooltip
                label="Exportar 3MF"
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
                  {runner.exporting ? "Gerando…" : "Exportar 3MF"}
                </ExportButton>
              </ActionTooltip>
              <DropdownMenu>
                <ActionTooltip
                  label="Outros formatos"
                  description={ready ? "Escolher entre 3MF e STL" : exportHint}
                  disabled={!ready}
                  side="top"
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label="Outros formatos"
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
                    3MF (recomendado)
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
          {warning && <p className="text-xs text-warning">{warning}</p>}
          <PreviewStatus
            previewError={error}
            exportError={exportError}
            onRetry={onRetry}
          >
            {!shown &&
              (issue
                ? grid.invalid
                  ? "Corrija o tamanho da grade para gerar a prévia."
                  : fieldIssues.length
                    ? "Corrija a folga para gerar a prévia."
                    : "Ligue uma célula para gerar a prévia."
                : "Carregando motor de geometria…")}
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
            fitKey={`${displayed.columns}x${displayed.rows}-${total}`}
            frame={{
              min: [-frameX, -frameY, 0],
              max: [frameX, frameY, total],
            }}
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
                examples={painting ? undefined : extra}
                lift={lift}
                interactive={!painting && diag.active > 0}
              />
            )}
            {(painting || maskIssue) && (
              <CellPaintOverlay
                grid={paintGrid}
                mask={mask}
                capacity={MAX_SIDE * MAX_SIDE}
                shownMask={shownMask}
                diag={diag}
                interactive={painting}
                showRequestOn={!shown && diag.active > 0}
                onPainting={setStroking}
                onPaint={(offCells) =>
                  history.set((g) => setOffCells(g, offCells))
                }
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
            {painting ? (
              "Clique ou arraste para desligar (−) ou ligar (+) · Esc fecha"
            ) : (
              <SelectionHint selection={canPick ? selection : null} />
            )}
          </PreviewHint>
          <PreviewNotice>
            {maskIssue && !fieldIssues.length && (
              <p
                role="status"
                aria-hidden={stroking}
                className="rounded-md border border-destructive/50 bg-background px-2.5 py-1 text-xs font-medium text-destructive shadow-sm aria-hidden:invisible"
              >
                {maskIssue}
              </p>
            )}
            {stale && (
              <p
                role="status"
                className="rounded-md bg-card px-2 py-1 text-xs text-destructive"
              >
                Mostrando a última peça válida.
              </p>
            )}
            {!painting && <CellPicker grid={grid} selection={selection} />}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          setView={setView}
          showDimensions={dimensions}
          setShowDimensions={setDimensions}
          editTools={
            <ActionTooltip
              label="Células"
              description={
                canPaint
                  ? "Ligue ou desligue células clicando ou arrastando no 3D"
                  : "Aumente a grade para desligar células"
              }
              shortcut={canPaint ? "Esc" : undefined}
              disabled={!canPaint}
            >
              <Button
                size="sm"
                variant={painting ? "default" : "ghost"}
                aria-pressed={painting}
                disabled={!canPaint}
                onClick={() => {
                  selection.close()
                  setPaintMode(!painting)
                }}
              >
                <HugeiconsIcon icon={Grid2X2Icon} /> Células
              </Button>
            </ActionTooltip>
          }
          viewTools={
            <ActionTooltip
              label="Carregadores"
              description={
                painting
                  ? "Feche o modo Células para ver as fontes"
                  : plugged
                    ? "Mostrar fontes de exemplo apenas na prévia"
                    : "Escolha um encaixe para exibir a fonte"
              }
              disabled={!plugged || painting}
            >
              <Button
                size="sm"
                aria-label="Carregadores"
                variant={examples ? "default" : "ghost"}
                aria-pressed={examples}
                disabled={!plugged || painting}
                onClick={() => setShow(!show)}
              >
                <HugeiconsIcon icon={PlugSocketIcon} /> Carregadores
              </Button>
            </ActionTooltip>
          }
          viewAdjustment={
            examples &&
            !painting && (
              <>
                <span className="text-xs">Levantar</span>
                <Slider
                  className="w-28"
                  thumbLabel="Levantar carregadores"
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
