import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useBedArea } from "@/shared/bed/useBedArea"
import { formatMm, formatNumber } from "@/shared/format"
import type { MeshData } from "@/shared/geometry/stl"
import type { Trace } from "@/shared/timing/previewTimer"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { usePreviewSequence } from "@/shared/ui/previewSequence"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { ExportProgressRow, useExportRunner } from "@/shared/ui/useExportRunner"
import { useHistory } from "@/shared/ui/useHistory"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import { Viewport, type CameraView } from "@/shared/ui/Viewport"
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
} from "@/shared/ui/Workbench"
import {
  defaults,
  dimensions,
  layout,
  validate,
  type Pull,
} from "../core/params"
import type { AssemblyMeshes } from "../worker/build"
import { AssemblyMenu, hidden, sceneParts, visibleLayers } from "./AssemblyView"
import { PullClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const Scene = memo(Viewport)
interface Shown {
  params: Pull
  mesh: MeshData
  assembly?: AssemblyMeshes
  trace: Trace
}

export function App() {
  const history = useHistory(defaults, session)
  const { value: p, undo, redo, set } = history
  const reset = () => set(() => defaults)
  const { bedArea, setBedArea, notice } = useBedArea()
  const [view, setView] = useState<{ mode: CameraView; n: number }>({
    mode: "orbit",
    n: 0,
  })
  const [showDimensions, setShowDimensions] = useState(false)
  const [layers, setLayers] = useState(hidden)
  const withAssembly = Object.values(visibleLayers(p, layers)).some(Boolean)
  const [shown, setShown] = useState<Shown | null>(null)
  const [failure, setFailure] = useState<{
    params: Pull
    message: string
  } | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const timer = usePreviewTimer()
  const sequence = usePreviewSequence()
  const runner = useExportRunner()
  const client = useRef<PullClient | null>(null)
  const issues = validate(p)
  const messages = [...new Set(Object.values(issues))]
  const valid = messages.length === 0

  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        (e.target instanceof Element && e.target.closest('[role="dialog"]')) ||
        (e.target instanceof HTMLElement &&
          (e.target.matches("input, textarea") || e.target.isContentEditable))
      )
        return
      const key = e.key.toLowerCase()
      if (key !== "z" && key !== "y") return
      e.preventDefault()
      if (key === "y" || e.shiftKey) redo()
      else undo()
    }
    window.addEventListener("keydown", keyDown)
    return () => window.removeEventListener("keydown", keyDown)
  }, [undo, redo])

  useLayoutEffect(() => {
    const worker = new PullClient()
    client.current = worker
    return () => {
      client.current = null
      worker.dispose()
    }
  }, [])

  useLayoutEffect(() => {
    if (!valid || !client.current) return sequence.invalidate()
    const trace = timer.begin("worker")
    const accept = sequence.request(trace.id)
    client.current.preview(p, withAssembly).then(
      (result) => {
        if (!result || !accept(true)) return
        const { mesh, assembly, timing } = result
        timer.addJobs(trace, [timing])
        setShown({ params: p, mesh, assembly, trace })
        setFailure(null)
      },
      (err: unknown) => {
        if (accept(false))
          setFailure({
            params: p,
            message:
              err instanceof Error ? err.message : "Falha ao gerar a prévia.",
          })
      }
    )
  }, [p, valid, retry, timer, withAssembly, sequence])

  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [shown, timer])

  const parts = useMemo(
    () => (shown ? sceneParts(shown, layers) : []),
    [shown, layers]
  )
  const failed = failure?.params === p ? failure.message : null
  const disabled = !valid || runner.exporting
  const exportFile = async () => {
    const worker = client.current
    if (disabled || !worker) return
    setExportError(null)
    const result = await runner.run(({ signal, onProgress }) =>
      worker.exportFile(p, bedArea, signal, onProgress)
    )
    if (!result.ok && "error" in result) setExportError(result.error)
  }
  const displayed = shown?.params
  const summary = displayed && {
    dimensions:
      [dimensions(displayed).width, displayed.depth, displayed.height]
        .map((v) => formatNumber(v))
        .join(" × ") + " mm",
    details: [`${formatMm(dimensions(displayed).gap)} livres no centro`],
  }
  const { turned, overflows, width } = layout(p, bedArea)
  const bedNote =
    valid && overflows
      ? `A alça ocupa ${formatMm(width)} × ${formatMm(p.depth)}. Reduza as medidas ou escolha uma mesa maior.`
      : undefined
  const hint = runner.exporting
    ? "Gerando o arquivo…"
    : "Uma alça deitada, com os furos na horizontal."

  return (
    <Workbench
      tool="moveis"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={{
        overflows: !!bedNote,
        reason:
          bedNote ?? (turned ? "A alça cabe girada 90° na mesa." : undefined),
      }}
      summary={summary}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      undo={undo}
      redo={redo}
      reset={reset}
      isDefault={isDefault(p)}
    >
      <Inspector>
        <FieldResetContext.Provider value={history.isolate}>
          <InspectorBody>
            {notice && (
              <p role="status" className="text-xs text-warning">
                {notice}
              </p>
            )}
            <ControlDragContext.Provider value={sequence.drag}>
              <Controls history={history} issues={issues} />
            </ControlDragContext.Provider>
            <p className="text-xs text-muted-foreground">
              Imprima a alça deitada, como na prévia. Confira o topo dos furos
              horizontais no fatiador.
            </p>
          </InspectorBody>
        </FieldResetContext.Provider>
        <ExportDock>
          {bedNote && (
            <p role="note" className="text-xs text-warning">
              {bedNote}
            </p>
          )}
          {valid && turned && (
            <p className="text-xs text-muted-foreground">
              A alça será girada 90° para caber na mesa.
            </p>
          )}
          {!valid ? (
            <ExportBlocker messages={messages} />
          ) : (
            <ActionTooltip
              label="Exportar 3MF"
              description={hint}
              disabled={disabled}
              side="top"
              className="w-full"
            >
              <ExportButton
                className="w-full"
                disabled={disabled}
                onClick={exportFile}
              >
                {runner.exporting ? "Gerando…" : "Exportar 3MF"}
              </ExportButton>
            </ActionTooltip>
          )}
          {runner.progress && (
            <ExportProgressRow
              progress={runner.progress}
              onCancel={runner.cancel}
            />
          )}
          <PreviewStatus
            previewError={failed}
            exportError={exportError}
            onRetry={() => {
              client.current?.reset()
              setFailure(null)
              setRetry((n) => n + 1)
            }}
          >
            {!shown &&
              (valid
                ? "Carregando motor de geometria…"
                : "Corrija as medidas para ver a prévia.")}
          </PreviewStatus>
        </ExportDock>
      </Inspector>
      <PreviewPane
        data-preview-parts={parts.length}
        data-preview-settings={displayed && JSON.stringify(displayed)}
      >
        <PreviewStage>
          <Scene
            parts={parts}
            previewKey={shown}
            timer={timer}
            fitKey={
              shown ? (parts.length > 1 ? "assembly" : "pull") : undefined
            }
            dimensionParts={1}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
          />
          {shown && (
            <PreviewStats
              timer={timer}
              triangles={parts.reduce(
                (n, part) => n + part.mesh.indices.length / 3,
                0
              )}
            />
          )}
          {history.recovered && !isDefault(history.recovered) && (
            <DraftNotice onResume={history.settle} onDiscard={reset} />
          )}
        </PreviewStage>
        <PreviewGuidance>
          <PreviewNotice>
            {shown && (!valid || failed) && (
              <p
                role="status"
                className="rounded-md border bg-card px-2.5 py-1 text-xs text-destructive"
              >
                Mostrando a última alça válida.
              </p>
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          viewTools={<AssemblyMenu p={p} layers={layers} set={setLayers} />}
          setView={setView}
          showDimensions={showDimensions}
          setShowDimensions={setShowDimensions}
        />
      </PreviewPane>
    </Workbench>
  )
}
