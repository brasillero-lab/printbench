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
import type { BedArea } from "@/shared/bed/bedArea"
import { useBedArea } from "@/shared/bed/useBedArea"
import { errorMessage, MessageError } from "@/shared/errors"
import { formatMm, formatMmUp, formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import type { Trace } from "@/shared/timing/previewTimer"
import { SCRIPT_FONTS, withFonts } from "@/shared/text/fonts"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { usePreviewSequence } from "@/shared/ui/previewSequence"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { ExportProgressRow, useExportRunner } from "@/shared/ui/useExportRunner"
import { useFont } from "@/shared/ui/useFonts"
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
  hasTails,
  largestSize,
  layout,
  validate,
  type Issues,
  type Sign,
} from "../core/params"
import type { Format, SignPreview } from "../worker/build"
import { SignClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const Scene = memo(Viewport)
const exportFailure = (e: unknown) =>
  e instanceof MessageError ? e.detail : undefined
const BODY = "#2f7f7b"
const LETTERS = "#f0b24a"
// Letters with nothing behind them stand against the scene, so they are lighter for the dark theme.
const ALONE = "#429e99"
const ANY_BED: BedArea = { bedWidth: Infinity, bedDepth: Infinity }
const NO_ISSUES: Issues = {}
interface Shown {
  params: Sign
  preview: SignPreview
  trace: Trace
}

export function App() {
  const t = useTranslations("sign.editor")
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
    params: Sign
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
  const client = useRef<SignClient | null>(null)
  const [fontAttempt, setFontAttempt] = useState(0)
  const { fonts, ready, failed: fontFailed } = useFont(p.font, fontAttempt)
  const issues = useMemo(() => (ready ? withFonts(fonts, () => validate(p)) : NO_ISSUES), [fonts, ready, p])
  const messages = [...new Set(Object.values(issues).map(msg))]
  // A part whose font is still loading is pending, neither valid nor wrong.
  const invalid = Object.keys(issues).length > 0
  const valid = ready && !invalid
  const measured = useMemo(() => (valid ? withFonts(fonts, () => hasTails(p)) : null), [fonts, valid, p])
  // The last answer stays while a font loads or a value is wrong, so the form does not jump.
  const [tailed, setTailed] = useState(false)
  if (measured !== null && measured !== tailed) setTailed(measured)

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
    const worker = new SignClient()
    client.current = worker
    return () => {
      client.current = null
      worker.dispose()
    }
  }, [])

  // Only the advice on loose letters depends on the bed. Other signs don't rebuild when it changes.
  const adviceBed = p.shape === "letters" && p.join === "loose" ? bedArea : ANY_BED

  useLayoutEffect(() => {
    if (!valid || !client.current) return sequence.invalidate()
    const trace = timer.begin("worker")
    const accept = sequence.request(trace.id)
    client.current.preview(p, adviceBed).then(
      (result) => {
        if (!result || !accept(true)) return
        const { preview, timing } = result
        timer.addJobs(trace, [timing])
        setShown({ params: p, preview, trace })
        setFailure(null)
      },
      (err: unknown) => {
        if (accept(false))
          setFailure({
            params: p,
            message: errorMessage(err, message("sign.editor.previewFailed")),
          })
      }
    )
  }, [p, adviceBed, valid, retry, timer, sequence])

  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [shown, timer])

  const parts = useMemo(
    () =>
      shown
        ? [
            { mesh: shown.preview.letters, color: shown.preview.body ? LETTERS : ALONE },
            ...(shown.preview.body ? [{ mesh: shown.preview.body, color: BODY }] : []),
          ]
        : [],
    [shown]
  )
  const failed = fontFailed ? t("fontFailed") : failure?.params === p ? show(failure.message) : null
  // While the font loads, the worker loads it too and validates before it builds.
  const disabled = invalid || runner.exporting
  const exportFile = async (format: Format) => {
    const worker = client.current
    if (disabled || !worker) return
    setExportError(null)
    const result = await runner.run(({ signal, onProgress }) =>
      worker.exportFile(p, bedArea, format, signal, onProgress),
      twoColors(p)
    )
    if (!result.ok && "error" in result)
      setExportError(result.failure ?? result.error)
  }
  const displayed = shown?.params
  const size = displayed && withFonts(fonts, () => dimensions(displayed))
  const summary = displayed &&
    size && {
      dimensions:
        [size.width, size.height, size.depth]
          .map((v) => formatNumber(v, 1))
          .join(" × ") + " mm",
      details: [t("pieces", { count: shown.preview.pieces })],
    }
  // Notes describe the sign on screen until the next one replaces it, so they don't blink during an edit.
  const built = displayed?.shape === p.shape && !invalid ? shown?.preview : undefined
  const twoColors = (sign: Sign) =>
    sign.shape === "plate" ? t("swap", { height: formatMm(sign.plateDepth) }) : sign.shape === "stand" ? t("oneColor") : undefined
  const notes = built
    ? [built.links > 0 && t("links", { count: built.links }), twoColors(p), p.shape === "stand" && t("standHint")].filter(
        (n) => typeof n === "string"
      )
    : []
  const touching = built?.advice?.touching
  const fusedNote = SCRIPT_FONTS.includes(displayed?.font ?? p.font)
    ? t("fusedScript")
    : touching
      ? t("fusedPairs", { ...touching, spacing: formatNumber(touching.spacing) })
      : built?.advice?.leading
        ? t("fusedLines", { leading: formatNumber(built.advice.leading) })
        : t("fused")
  // The note sits above most sliders, so it waits for the release: moving a held slider would slip it off the pointer.
  const [thin, setThin] = useState(false)
  const nowThin = !!built?.thin
  if (!dragging && thin !== nowThin) setThin(nowThin)
  const warnings = {
    fused: built?.fused ? fusedNote : undefined,
    chamfer: built?.chamfer !== undefined && p.edge === "chamfer" ? t("chamferUsed", { used: formatMm(built.chamfer) }) : undefined,
    thin: thin ? t("thin") : undefined,
  }
  const placement = valid ? withFonts(fonts, () => layout(p, bedArea)) : undefined
  const turned = placement?.turned
  const taken = placement && { width: formatMmUp(placement.width), height: formatMmUp(placement.height) }
  const bedNote = !placement?.overflows || !taken ? undefined : overflowNote(taken)
  function overflowNote(taken: { width: string; height: string }) {
    if (p.shape === "letters" && p.join === "loose" && built?.advice) {
      const { tooBig } = built.advice
      if (!tooBig) return t("bedSpread", taken)
      const piece = { width: formatMmUp(tooBig.width), height: formatMmUp(tooBig.height) }
      return tooBig.max ? t("bedPiece", { ...piece, max: formatMm(tooBig.max) }) : t("bedPieceNone", piece)
    }
    const max = withFonts(fonts, () => largestSize(p, bedArea))
    return max ? t("bedOverflow", { ...taken, max: formatMm(max) }) : t("bedSplit", taken)
  }
  const hint = runner.exporting ? t("exportBusy") : t("exportHint")

  return (
    <Workbench
      tool="letras"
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
              <Controls history={history} issues={issues} tailed={tailed} warnings={warnings} />
            </ControlDragContext.Provider>
            <div className="flex flex-col gap-1 text-xs text-muted-foreground empty:hidden">
              {notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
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
          {invalid ? (
            <ExportBlocker messages={messages} />
          ) : (
            <ButtonGroup className="w-full">
              <ActionTooltip
                label={common("export3mf")}
                description={hint}
                disabled={disabled}
                side="top"
                className="flex-1"
              >
                <ExportButton
                  disabled={disabled}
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
                  disabled={disabled}
                  side="top"
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label={common("otherFormats")}
                      size="lg"
                      className="rounded-l-none px-2"
                      disabled={disabled}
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
              setFontAttempt((n) => n + 1)
              setFailure(null)
              setRetry((n) => n + 1)
            }}
          >
            {!ready && !fontFailed ? t("loadingFont") : !shown && (invalid ? t("fixToPreview") : common("loading"))}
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
            fitKey={displayed?.shape}
            fitOnEdit={!dragging && displayed === p}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
          />
          {shown && (
            <PreviewStats
              timer={timer}
              triangles={parts.reduce((n, { mesh }) => n + mesh.indices.length / 3, 0)}
            />
          )}
          {history.recovered && !isDefault(history.recovered) && (
            <DraftNotice onResume={history.settle} onDiscard={reset} />
          )}
        </PreviewStage>
        <PreviewGuidance>
          <PreviewNotice>
            {shown && (invalid || failed) && (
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
