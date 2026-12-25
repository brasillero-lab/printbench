import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useTranslations } from "next-intl"
import { useBedArea } from "@/shared/bed/useBedArea"
import { errorMessage, MessageError } from "@/shared/errors"
import { formatMm, formatNumber } from "@/shared/format"
import type { MeshData } from "@/shared/geometry/stl"
import { message, type Message } from "@/shared/message"
import type { Trace } from "@/shared/timing/previewTimer"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { usePreviewSequence } from "@/shared/ui/previewSequence"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { ExportProgressRow, useExportRunner } from "@/shared/ui/useExportRunner"
import { useHistory } from "@/shared/ui/useHistory"
import { useMessage } from "@/shared/ui/useMessage"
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
  type Holder,
} from "../core/params"
import type { Format } from "../worker/build"
import { HolderClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const Scene = memo(Viewport)
const exportFailure = (e: unknown) =>
  e instanceof MessageError ? e.detail : undefined
interface Shown {
  params: Holder
  mesh: MeshData
  trace: Trace
}

export function App() {
  const t = useTranslations("cables.editor")
  const common = useTranslations("shared.editor")
  const msg = useMessage()
  const show = (m: Message | string) => (typeof m === "string" ? m : msg(m))
  const history = useHistory(defaults, session)
  const { value: p, undo, redo, set } = history
  const reset = () => set(() => defaults)
  const { bedArea, setBedArea, notice } = useBedArea()
  const [view, setView] = useState<{ mode: CameraView; n: number }>({
    mode: "orbit",
    n: 0,
  })
  const [showDimensions, setShowDimensions] = useState(false)
  const [shown, setShown] = useState<Shown | null>(null)
  const [failure, setFailure] = useState<{
    params: Holder
    message: Message | string
  } | null>(null)
  const [exportError, setExportError] = useState<Message | string | null>(null)
  const [retry, setRetry] = useState(0)
  const timer = usePreviewTimer()
  const sequence = usePreviewSequence()
  const [dragging, setDragging] = useState(false)
  const drag = {
    start() {
      sequence.drag.start()
      setDragging(true)
    },
    end() {
      sequence.drag.end()
      setDragging(false)
    },
  }
  const runner = useExportRunner({ mapFailure: exportFailure })
  const client = useRef<HolderClient | null>(null)
  const issues = validate(p)
  const messages = [...new Set(Object.values(issues).map(msg))]
  const valid = Object.keys(issues).length === 0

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
    const worker = new HolderClient()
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
    client.current.preview(p).then(
      (result) => {
        if (!result || !accept(true)) return
        const { mesh, timing } = result
        timer.addJobs(trace, [timing])
        setShown({ params: p, mesh, trace })
        setFailure(null)
      },
      (err: unknown) => {
        if (accept(false))
          setFailure({
            params: p,
            message: errorMessage(err, message("cables.editor.previewFailed")),
          })
      }
    )
  }, [p, valid, retry, timer, sequence])

  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [shown, timer])

  const parts = useMemo(
    () => (shown ? [{ mesh: shown.mesh, color: "#368c88" }] : []),
    [shown]
  )
  const failed = failure?.params === p ? show(failure.message) : null
  const disabled = !valid || runner.exporting
  const exportFile = async (format: Format) => {
    const worker = client.current
    if (disabled || !worker) return
    setExportError(null)
    const result = await runner.run(({ signal, onProgress }) =>
      worker.exportFile(p, bedArea, format, signal, onProgress)
    )
    if (!result.ok && "error" in result)
      setExportError(result.failure ?? result.error)
  }
  const displayed = shown?.params
  const size = displayed && dimensions(displayed)
  const summary = displayed &&
    size && {
      dimensions:
        [size.width, size.depth, displayed.height]
          .map((v) => formatNumber(v))
          .join(" × ") + " mm",
      details: [
        t("summary", {
          opening: formatMm(size.opening),
        }),
      ],
    }
  const placement = valid ? layout(p, bedArea) : undefined
  const turned = placement?.turned
  const bedNote = placement?.overflows
    ? t("bedOverflow", {
        width: formatMm(placement.width),
        depth: formatMm(placement.depth),
      })
    : undefined
  const hint = runner.exporting ? t("exportBusy") : t("exportHint")

  return (
    <Workbench
      tool="moveis"
      bedArea={bedArea}
      onBedChange={setBedArea}
      bedStatus={{
        overflows: !!bedNote,
        reason: bedNote ?? (turned ? t("bedTurned") : undefined),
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
            <ControlDragContext.Provider value={drag}>
              <Controls history={history} issues={issues} />
            </ControlDragContext.Provider>
            <p className="text-xs text-muted-foreground">{t("printHint")}</p>
          </InspectorBody>
        </FieldResetContext.Provider>
        <ExportDock>
          {bedNote && (
            <p role="note" className="text-xs text-warning">
              {bedNote}
            </p>
          )}
          {valid && turned && (
            <p className="text-xs text-muted-foreground">{t("turnedNote")}</p>
          )}
          {!valid ? (
            <ExportBlocker messages={messages} />
          ) : (
            <ButtonGroup className="w-full">
              <ActionTooltip
                label={common("export3mf")}
                description={hint}
                disabled={!valid}
                side="top"
                className="flex-1"
              >
                <ExportButton
                  disabled={!valid}
                  busy={runner.exporting}
                  className="w-full rounded-r-none"
                  onClick={() => exportFile("3mf")}
                >
                  {runner.exporting ? common("exporting") : common("export3mf")}
                </ExportButton>
              </ActionTooltip>
              <DropdownMenu>
                <ActionTooltip
                  label={common("otherFormats")}
                  description={!disabled ? t("chooseFormat") : hint}
                  disabled={!valid}
                  side="top"
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label={common("otherFormats")}
                      size="lg"
                      className="rounded-l-none px-2"
                      disabled={!valid}
                      busy={runner.exporting}
                    >
                      <HugeiconsIcon icon={ArrowDown01Icon} />
                    </Button>
                  </DropdownMenuTrigger>
                </ActionTooltip>
                <DropdownMenuContent side="top" align="end">
                  <DropdownMenuItem onSelect={() => exportFile("3mf")}>
                    {common("recommended")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => exportFile("stl")}>
                    {t("stl")}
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
          <PreviewStatus
            previewError={failed}
            exportError={exportError && show(exportError)}
            onRetry={() => {
              client.current?.reset()
              setFailure(null)
              setRetry((n) => n + 1)
            }}
          >
            {!shown && (valid ? common("loading") : t("fixToPreview"))}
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
            fitKey="cables"
            fitOnEdit={!dragging && displayed === p}
            dimensionParts={1}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
          />
          {shown && (
            <PreviewStats
              timer={timer}
              triangles={shown.mesh.indices.length / 3}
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
                {t("lastValid")}
              </p>
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls
          setView={setView}
          showDimensions={showDimensions}
          setShowDimensions={setShowDimensions}
        />
      </PreviewPane>
    </Workbench>
  )
}
