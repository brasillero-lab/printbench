import { memo, useMemo, useRef, useState, type ReactNode } from "react"
import { ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { formatNumber } from "@/shared/format"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { DraftNotice } from "@/shared/ui/DraftNotice"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { PreviewStats } from "@/shared/ui/PreviewStats"
import { ExportProgressRow } from "@/shared/ui/useExportRunner"
import { useMessage } from "@/shared/ui/useMessage"
import { Viewport, type CameraView } from "@/shared/ui/Viewport"
import {
  ActionTooltip,
  ExportBlocker,
  ExportButton,
  ExportDock,
  Inspector,
  InspectorBody,
  PreviewGuidance,
  PreviewNotice,
  PreviewPane,
  PreviewStage,
  PreviewStatus,
  ViewportControls,
  Workbench,
} from "@/shared/ui/Workbench"
import type { LetteringFormat } from "./files"
import type { TextSettings } from "./layout"
import { COLORS } from "./params"
import type { LetteringPreview } from "./protocol"
import { useOnRelease, type Issues, type useLetteringEditor } from "./useLetteringEditor"

const Scene = memo(Viewport)

function keepExportFocus(group: HTMLDivElement | null) {
  if (!group) return
  return () => {
    if (group.contains(document.activeElement)) group.closest<HTMLElement>("#exportar")?.focus()
  }
}
// Letters with nothing behind them stand against the scene, so they are lighter for the dark theme.
const ALONE = "#429e99"

export interface FormatOption {
  format: LetteringFormat
  label: string
  /** Its name in the menu, when the button says something else. */
  menu?: string
  hint?: string
  /** What to do with the saved file, which can depend on what it holds. */
  next?: string | ((filename: string) => string)
}

/** The options of a part with letters on a body. */
export function useBodyFormats(body: "placa" | "base" | "fundo", swap?: string): [FormatOption, ...FormatOption[]] {
  const t = useTranslations("lettering.editor")
  const common = useTranslations("shared.editor")
  return [
    { format: "3mf", label: common("export3mf"), next: swap },
    { format: "3mf-colors", label: t("colors3mf"), hint: t("colors3mfHint", { body }), next: t("colors3mfOpen") },
    { format: "stl", label: t("stlWhole"), next: swap },
    { format: "stl-colors", label: t("colorsStl"), hint: t("colorsStlHint", { body }), next: t("colorsStlOpen") },
  ]
}

type Editor<P extends TextSettings> = Pick<
  ReturnType<typeof useLetteringEditor<P, LetteringPreview, Issues>>,
  "history" | "p" | "issues" | "invalid" | "valid" | "outdated" | "ready" | "fontFailed" | "bed" | "shown" | "displayed" | "size" | "previewError" | "exportError" | "timer" | "drag" | "dragging" | "runner" | "disabled" | "exportFile" | "steps" | "closeSteps" | "retry"
> & { tool: { defaults: P; isDefault: (p: P) => boolean } }

/** The screen of a part made of text: its controls, notes and export on one side, the preview on the other. */
export function LetteringEditor<P extends TextSettings>({
  editor,
  children,
  notes,
  bedNote,
  batchNotes = [],
  batchChoice,
  onFix,
  details,
  copy,
  formats: [recommended, ...others],
  fitKey,
}: {
  editor: Editor<P>
  /** The tool's controls. */
  children: ReactNode
  /** Facts about the part on screen, under the controls. */
  notes: readonly string[]
  /** Why the part does not fit the bed. */
  bedNote?: string
  /** What a list makes, and what to check in it. */
  batchNotes?: readonly string[]
  /** Something in the list that may be a slip, and a button that settles it. */
  batchChoice?: { text?: string; action?: ReactNode }
  /** After the wrong field takes the focus, out of any filter that hid it. */
  onFix?: () => void
  details?: string[]
  copy: { exportHint: string; lastValid: string }
  /** The first one is the main button's. */
  formats: readonly [FormatOption, ...FormatOption[]]
  /** The camera frames the part again when this changes. */
  fitKey?: string
}) {
  const t = useTranslations("lettering.editor")
  const common = useTranslations("shared.editor")
  const msg = useMessage()
  const [view, setView] = useState<{ mode: CameraView; n: number }>({ mode: "orbit", n: 0 })
  const [showDimensions, setShowDimensions] = useState(false)
  const { history, p, issues, invalid, valid, ready, bed, shown, displayed, size, previewError, timer, runner, disabled, tool } = editor
  const exportButton = useRef<HTMLButtonElement>(null)
  const reset = () => history.set(() => tool.defaults)
  const messages = [...new Set(Object.values(issues).flatMap((issue) => (issue ? msg(issue) : [])))]
  const turned = valid && bed.turned
  const hint = runner.exporting ? t("exportBusy") : copy.exportHint
  // A note that comes or goes would move the slider under the pointer.
  const held = useOnRelease(notes.join("\n"), editor.dragging)
  // Announced when it appears. The sizes in it change with each edit, and the export button carries the latest ones.
  const [heard, setHeard] = useState<string>()
  if (!bedNote && heard !== undefined) setHeard(undefined)
  else if (bedNote && heard === undefined && !editor.dragging) setHeard(bedNote)
  else if (heard && heard !== bedNote) setHeard("")
  const parts = useMemo(() => {
    if (!shown) return []
    const { letters, body } = shown.preview
    return body
      ? [
          { mesh: letters, color: COLORS.letters },
          { mesh: body, color: COLORS.body },
        ]
      : [{ mesh: letters, color: ALONE }]
  }, [shown])
  const summary = size && {
    dimensions: [size.width, size.height, size.depth].map((v) => formatNumber(v, 1)).join(" × ") + " mm",
    details,
  }

  return (
    <Workbench
      tool="letras"
      bedArea={bed.area}
      onBedChange={bed.set}
      bedStatus={{ overflows: !!bedNote, reason: bedNote ?? (turned ? t("bedTurned") : undefined) }}
      summary={summary}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      undo={history.undo}
      redo={history.redo}
      reset={reset}
      isDefault={tool.isDefault(history.value)}
    >
      <Inspector>
        <FieldResetContext.Provider value={history.isolate}>
          <InspectorBody>
            {bed.notice && (
              <p role="status" className="text-xs text-warning">
                {bed.notice}
              </p>
            )}
            <ControlDragContext.Provider value={editor.drag}>{children}</ControlDragContext.Provider>
            <div className="flex flex-col gap-1 text-xs text-muted-foreground empty:hidden">
              {(held ? held.split("\n") : []).map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          </InspectorBody>
        </FieldResetContext.Provider>
        <ExportDock>
          <div role="status" className="empty:absolute">
            {editor.steps && (
              <div data-slot="export-steps" className="flex items-start gap-2 rounded-md bg-muted py-1 pr-1 pl-2.5 text-xs">
                <p className="min-w-0 flex-1 py-1 wrap-anywhere">
                  <span className="block font-medium">{editor.steps.filename}</span>
                  {editor.steps.text}
                </p>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("closeSteps")}
                  onClick={() => {
                    editor.closeSteps()
                    const button = exportButton.current
                    // A wrong value takes the button away.
                    if (button) button.focus()
                    else document.getElementById("exportar")?.focus()
                  }}
                >
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
                </Button>
              </div>
            )}
          </div>
          <p role="status" className="sr-only">
            {heard}
          </p>
          {bedNote && (
            <p id="bed-note" role="note" className="text-xs wrap-anywhere text-warning">
              {bedNote}
            </p>
          )}
          <div role="status" data-slot="export-notes" className="flex flex-col gap-1 text-xs wrap-anywhere empty:absolute">
            {batchNotes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
          {/* Always there, so that a screen reader hears the text when it comes. */}
          <div data-slot="export-choice" className="flex items-center gap-2 text-xs wrap-anywhere has-[p:empty]:sr-only">
            <p role="status" className="min-w-0 flex-1">
              {batchChoice?.text}
            </p>
            {batchChoice?.action}
          </div>
          {turned && <p className="text-xs text-muted-foreground">{t("turnedNote")}</p>}
          {/* On a short phone this panel scrolls. What the person came to press stays in sight. */}
          <div className="sticky -bottom-2 -mb-2 flex flex-col gap-2 bg-card pb-2 md:-bottom-3 md:-mb-3 md:pb-3">
            {invalid ? (
              <ExportBlocker messages={messages} onFix={onFix} />
            ) : (
              <ButtonGroup ref={keepExportFocus} className="w-full">
                <ActionTooltip label={recommended.label} description={hint} disabled={invalid} side="top" className="flex-1">
                  <ExportButton ref={exportButton} aria-describedby={bedNote ? "bed-note" : undefined} disabled={invalid} busy={runner.exporting} className="w-full rounded-r-none" onClick={() => editor.exportFile(recommended.format, recommended.next)}>
                    {runner.exporting ? common("exporting") : recommended.label}
                  </ExportButton>
                </ActionTooltip>
                <DropdownMenu>
                  <ActionTooltip label={common("otherFormats")} description={disabled ? hint : t(others.length > 1 ? "chooseColors" : "chooseFormat")} disabled={invalid} side="top">
                    <DropdownMenuTrigger asChild>
                      <Button aria-label={common("otherFormats")} size="lg" className="rounded-l-none px-2" disabled={invalid} busy={runner.exporting}>
                        <HugeiconsIcon icon={ArrowDown01Icon} />
                      </Button>
                    </DropdownMenuTrigger>
                  </ActionTooltip>
                  <DropdownMenuContent side="top" align="end" className="w-auto max-w-[calc(100vw-1.5rem)] whitespace-nowrap">
                    {[{ ...recommended, label: recommended.menu ?? common("recommended") }, ...others].map(({ format, label, hint, next }) => (
                      <DropdownMenuItem key={format} onSelect={() => editor.exportFile(format, next)}>
                        {hint ? (
                          <span className="flex flex-col">
                            {label}
                            <span className="max-w-56 text-xs whitespace-normal text-muted-foreground">{hint}</span>
                          </span>
                        ) : (
                          label
                        )}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            )}
            {runner.progress && <ExportProgressRow progress={runner.progress} onCancel={runner.cancel} />}
            <PreviewStatus previewError={previewError} exportError={editor.exportError} onRetry={editor.retry}>
              {!ready && !editor.fontFailed ? t("loadingFont") : !shown && (invalid ? t("fixToPreview") : common("loading"))}
            </PreviewStatus>
          </div>
        </ExportDock>
      </Inspector>
      <PreviewPane data-preview-parts={parts.length} data-preview-settings={displayed && JSON.stringify(displayed)}>
        <PreviewStage>
          <Scene
            parts={parts}
            previewKey={shown}
            timer={timer}
            fitKey={fitKey}
            fitOnEdit={!editor.dragging && displayed === p}
            view={view.mode}
            viewRequest={view.n}
            showDimensions={showDimensions}
          />
          {shown && <PreviewStats timer={timer} triangles={parts.reduce((n, { mesh }) => n + mesh.indices.length / 3, 0)} />}
          {history.recovered && !tool.isDefault(history.recovered) && <DraftNotice onResume={history.settle} onDiscard={reset} />}
        </PreviewStage>
        <PreviewGuidance>
          <PreviewNotice>
            {shown && (editor.outdated || previewError) && (
              <p role="status" className="rounded-md border bg-card px-2.5 py-1 text-xs text-destructive">
                {copy.lastValid}
              </p>
            )}
          </PreviewNotice>
        </PreviewGuidance>
        <ViewportControls setView={setView} showDimensions={showDimensions} setShowDimensions={setShowDimensions} />
      </PreviewPane>
    </Workbench>
  )
}
