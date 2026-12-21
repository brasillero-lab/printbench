import {
  Alert02Icon,
  ArrowDown02Icon,
  ArrowUp02Icon,
  CubeIcon,
  Download04Icon,
  Redo02Icon,
  Rotate01Icon,
  RulerIcon,
  Settings02Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ComponentProps,
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from "react"

import { SkipLink } from "@/components/Brand"
import { cn } from "cn"
import type { ToolId } from "@/components/catalog"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Toaster } from "@/components/ui/sonner"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { bedLabel, type BedArea } from "@/shared/bed/bedArea"
import { formatNumber } from "@/shared/format"
import { SettingsDialog } from "./SettingsDialog"
import { IssueBar } from "./IssueBar"
import { StudioInspector } from "./studio/StudioInspector"
import { revealParameter } from "./studio/reveal"
import { EditorRoute } from "./editorRoute"
import type { CameraView } from "./Viewport"

type Content = { children: ReactNode }

export interface WorkbenchSummary {
  dimensions: string
  details?: readonly string[]
}

export interface WorkbenchBedStatus {
  overflows: boolean
  reason?: string
}

const WorkbenchSummaryContext = createContext<WorkbenchSummary | undefined>(undefined)

interface WorkbenchProps extends Content {
  tool: ToolId
  bedArea: BedArea
  onBedChange: (area: BedArea) => void
  bedStatus?: WorkbenchBedStatus
  summary?: WorkbenchSummary
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  reset: () => void
  isDefault: boolean
  actions?: ReactNode
}

export function ActionTooltip({
  label,
  description,
  shortcut,
  side = "bottom",
  disabled = false,
  className,
  children,
}: {
  label: string
  description?: string
  shortcut?: string
  side?: "top" | "right" | "bottom" | "left"
  disabled?: boolean
  className?: string
  children: ReactElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={disabled ? 0 : -1}
          className={cn("inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={6} className="max-w-60 flex-col items-start gap-0.5 px-2.5 py-1.5 text-left">
        <span className="flex items-center gap-1.5 font-semibold">
          <span>{label}</span>
          {shortcut && (
            <kbd className="rounded bg-background/15 px-1 py-0.5 font-mono text-[10px] leading-none font-medium">
              {shortcut}
            </kbd>
          )}
        </span>
        {description && <span className="text-[11px] leading-snug opacity-85">{description}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

function BedButton({
  bedArea,
  bedStatus,
  onOpen,
}: {
  bedArea: BedArea
  bedStatus?: WorkbenchBedStatus
  onOpen: () => void
}) {
  const overflows = !!bedStatus?.overflows
  const sizeText = bedLabel(bedArea)
  const description = overflows
    ? `${bedStatus?.reason ?? `A peça ultrapassa ${sizeText}.`} Clique para ajustar a área da mesa.`
    : bedStatus?.reason
      ? `Área útil atual: ${sizeText}. ${bedStatus.reason} Clique para ajustar ou escolher um preset.`
      : `Área útil atual: ${sizeText}. Clique para ajustar ou escolher um preset.`

  return (
    <ActionTooltip label={overflows ? "Peça maior que a mesa" : "Área da mesa"} description={description}>
      <Button
        variant="outline"
        size="sm"
        onClick={onOpen}
        aria-label={overflows ? `Mesa ${sizeText} — peça maior que a mesa` : `Mesa ${sizeText}`}
        data-bed-overflow={overflows ? "true" : undefined}
        className={
          overflows
            ? "h-7 gap-1.5 border-warning/50 bg-warning/10 px-2 text-xs font-medium text-warning tabular-nums hover:border-warning/70 hover:bg-warning/15 hover:text-warning"
            : "h-7 gap-1.5 border-border/80 bg-muted/45 px-2 text-xs font-medium text-foreground tabular-nums hover:bg-muted"
        }
      >
        {overflows && <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} className="size-3.5 shrink-0" />}
        <span className={overflows ? "max-sm:sr-only" : "text-muted-foreground max-sm:sr-only"}>Mesa</span>
        <span>
          {formatNumber(bedArea.bedWidth)} × {formatNumber(bedArea.bedDepth)} mm
        </span>
      </Button>
    </ActionTooltip>
  )
}

function summaryDetailText(summary: WorkbenchSummary): string {
  return (summary.details ?? []).filter(Boolean).join(" · ")
}

function PreviewSummary({ summary }: { summary: WorkbenchSummary }) {
  const detailText = summaryDetailText(summary)
  return (
    <div
      role="group"
      data-slot="part-summary"
      aria-label="Resumo da peça"
      className="pointer-events-none absolute top-3 left-3 z-20 hidden max-w-[calc(100%-17rem-var(--axes-clearance,0px))] @[580px]/preview:flex @[1000px]/preview:max-w-76 @max-[1000px]/preview:group-has-[[data-preview-stats][aria-expanded=true]]/stage:max-w-[calc(100%-2rem-var(--timing-width,20rem)-var(--axes-clearance,0px))]"
    >
      <ActionTooltip
        label={summary.dimensions}
        description={detailText || undefined}
        side="top"
        className="pointer-events-auto flex max-w-full"
      >
        <div
          data-slot="part-summary-values"
          className="inline-flex h-9 w-full max-w-full items-center gap-2 overflow-hidden px-2 text-xs tabular-nums"
        >
          <HugeiconsIcon icon={RulerIcon} className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-semibold whitespace-nowrap text-foreground">{summary.dimensions}</span>
          {detailText && (
            <>
              <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />
              <span className="min-w-0 truncate text-muted-foreground">{detailText}</span>
            </>
          )}
        </div>
      </ActionTooltip>
    </div>
  )
}

function CompactSummaryBar({ summary }: { summary: WorkbenchSummary }) {
  const detailText = summaryDetailText(summary)
  return (
    <div
      role="group"
      data-slot="part-summary-compact"
      aria-label="Resumo da peça"
      className="order-first flex h-7 shrink-0 items-center gap-1.5 border-b bg-card/95 px-2.5 text-xs tabular-nums @[580px]/preview:hidden"
    >
      <HugeiconsIcon icon={RulerIcon} className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-semibold whitespace-nowrap text-foreground">{summary.dimensions}</span>
      {detailText && (
        <>
          <span aria-hidden="true" className="shrink-0 text-border">
            ·
          </span>
          <span className="min-w-0 truncate text-muted-foreground">{detailText}</span>
        </>
      )}
    </div>
  )
}

export function Workbench({
  tool,
  bedArea,
  onBedChange,
  bedStatus,
  summary,
  canUndo,
  canRedo,
  undo,
  redo,
  reset,
  isDefault,
  actions,
  children,
}: WorkbenchProps) {
  const route = useContext(EditorRoute)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsFocusBed, setSettingsFocusBed] = useState(false)

  const openSettings = useCallback((focusBed = false) => {
    setSettingsFocusBed(focusBed)
    setSettingsOpen(true)
  }, [])

  return (
    <TooltipProvider delayDuration={350} skipDelayDuration={120}>
    <WorkbenchSummaryContext.Provider value={summary}>
    <div data-slot="workbench" className="flex h-dvh flex-col overflow-hidden">
      <SkipLink href="#parametros">Ir para parâmetros</SkipLink>
      <SkipLink href="#previa">Ir para a prévia 3D</SkipLink>
      <SkipLink href="#exportar">Ir para problemas e exportação</SkipLink>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        focusBed={settingsFocusBed}
        bedArea={bedArea}
        onBedChange={onBedChange}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="relative z-40 shrink-0 border-b bg-card px-2 md:px-3.5">
          <div className="flex flex-wrap items-center gap-x-1.5 md:gap-x-3">
            {route?.navigation}
            {route?.compatNote && (
              <p
                data-compat
                className="order-4 basis-full border-t border-border/60 py-1 text-xs text-muted-foreground 2xl:order-none 2xl:basis-auto 2xl:border-t-0 2xl:border-l 2xl:py-0 2xl:pl-3"
              >
                {route.compatNote}
              </p>
            )}

            <div className="ml-auto flex min-h-9 shrink-0 items-center gap-0.5 sm:min-h-11 md:gap-2">
              <div role="group" aria-label="Histórico da peça" className="flex items-center gap-0.5">
                <Button size="icon" variant="ghost" disabled={!canUndo} onClick={undo} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">
                  <HugeiconsIcon icon={Undo02Icon} className="size-4" />
                </Button>
                <Button size="icon" variant="ghost" disabled={!canRedo} onClick={redo} title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer">
                  <HugeiconsIcon icon={Redo02Icon} className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  disabled={isDefault}
                  onClick={reset}
                  aria-label="Restaurar padrão"
                  title={tool === "skadis" ? "Restaurar as medidas padrão desta peça e do encaixe" : "Restaurar medidas padrão desta peça"}
                  className="gap-1.5 px-2 text-muted-foreground"
                >
                  <HugeiconsIcon icon={Rotate01Icon} className="size-4" />
                  <span className="hidden xl:inline">Restaurar</span>
                </Button>
              </div>
              <div className="hidden h-4.5 border-l md:block" />
              <BedButton bedArea={bedArea} bedStatus={bedStatus} onOpen={() => openSettings(true)} />
              <Button size="icon" variant="ghost" onClick={() => openSettings(false)} aria-label="Configurações">
                <HugeiconsIcon icon={Settings02Icon} className="size-4" />
              </Button>
              {actions}
            </div>
          </div>
        </header>

        <div data-slot="workspace" className="flex min-h-0 flex-1 flex-col md:flex-row">{children}</div>
      </div>

      <Toaster position="top-center" duration={2800} />
    </div>
    </WorkbenchSummaryContext.Provider>
    </TooltipProvider>
  )
}

export function Inspector({ children }: Content) {
  return <StudioInspector>{children}</StudioInspector>
}

export function InspectorBody({ children }: Content) {
  return (
    <div
      data-slot="inspector-body"
      className="relative flex flex-col"
    >
      {children}
    </div>
  )
}

export function ExportDock({ children }: Content) {
  return (
    <div
      id="exportar"
      tabIndex={-1}
      data-slot="export-dock"
      className="flex shrink-0 flex-col gap-2 border-t bg-card px-3 py-2 md:px-4 md:py-3"
    >
      {children}
    </div>
  )
}

export function ExportButton({ children, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button size="lg" {...props}>
      <HugeiconsIcon icon={Download04Icon} strokeWidth={2} />
      {children}
    </Button>
  )
}

export function PreviewPane(props: ComponentProps<"main">) {
  return (
    <main
      id="previa"
      tabIndex={-1}
      aria-label="Prévia 3D"
      className="@container/preview relative order-1 flex w-full min-w-0 shrink-0 flex-col md:order-none md:h-full md:flex-1"
      {...props}
    />
  )
}

export function PreviewStage({ children }: Content) {
  const summary = useContext(WorkbenchSummaryContext)
  return (
    <>
      <div
        data-slot="preview-stage"
        className="group/stage relative h-[30dvh] shrink-0 max-md:@max-[580px]/preview:[--scene-height:calc(100%_-_2.5rem)] md:@max-[580px]/preview:[--scene-height:calc(100%_-_3.5rem)] md:h-auto md:min-h-0 md:flex-1"
      >
        {children}
        {summary && <PreviewSummary summary={summary} />}
      </div>
      {summary && <CompactSummaryBar summary={summary} />}
    </>
  )
}

export function PreviewGuidance(props: ComponentProps<"div">) {
  return (
    <div
      className="pointer-events-none relative order-first z-30 flex flex-col items-center gap-1 px-2 floating-preview:absolute floating-preview:inset-x-84 floating-preview:top-3"
      {...props}
    />
  )
}

export function PreviewHint(props: ComponentProps<"p">) {
  return (
    <p
      data-slot="edit-hint"
      className="flex min-h-6 flex-wrap items-center justify-center gap-x-5 py-1 text-center text-xs text-balance text-muted-foreground select-none aria-hidden:invisible floating-preview:min-h-9"
      {...props}
    />
  )
}

export const INVALID_FIELD_SELECTOR = 'input[aria-invalid="true"]:not(:disabled), [aria-invalid="true"] button:not(:disabled)'

export function focusFirstInvalidField(body: ParentNode | null | undefined, message?: string) {
  const matchingField = message && Array.from(body?.querySelectorAll<HTMLElement>(INVALID_FIELD_SELECTOR) ?? []).find((el) =>
    el.getAttribute("aria-describedby")?.split(/\s+/).some((id) => document.getElementById(id)?.textContent === message)
  )
  const field = matchingField || body?.querySelector<HTMLElement>(INVALID_FIELD_SELECTOR)
  const target = field ?? body?.querySelector<HTMLElement>('[role="alert"]')
  revealParameter(target)
  target?.scrollIntoView({ block: "center" })
  field?.focus({ preventScroll: true })
}

export function ExportBlocker({ messages, actions }: { messages: readonly string[]; actions?: ReactNode }) {
  const fix = (index: number) => focusFirstInvalidField(document.querySelector('#parametros [data-slot="inspector-body"]'), messages[index])
  return (
    <IssueBar messages={messages} onFix={actions ? undefined : fix}>
      <ul className="list-disc space-y-2 pl-4">
        {messages.map((message, index) => <li key={index}>{message}</li>)}
      </ul>
      {actions}
    </IssueBar>
  )
}

export function PreviewNotice({ children }: Content) {
  return (
    <div data-slot="preview-notice" className="pointer-events-none absolute inset-x-2 top-full mt-1 flex flex-col items-center gap-1 empty:hidden @[580px]/preview:mt-13 floating-preview:mt-1 [&_button]:pointer-events-auto">
      {children}
    </div>
  )
}

interface PreviewStatusProps extends Content {
  previewError?: string | null
  exportError?: string | null
  onRetry?: () => void
}

export function PreviewStatus({ children, previewError, exportError, onRetry }: PreviewStatusProps) {
  const message = previewError && exportError ? "Falha na prévia e na exportação" : previewError ? "Falha na prévia" : "Falha na exportação"
  return (
    <div data-preview-status="" data-preview-error={previewError ? "" : undefined} className="text-xs text-muted-foreground tabular-nums">
      {previewError || exportError ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="-my-1 flex h-6 w-full items-center gap-1.5 rounded-sm text-destructive focus-visible:outline-2 focus-visible:outline-ring">
              <HugeiconsIcon icon={Alert02Icon} aria-hidden className="size-3.5 shrink-0" />
              <span role="alert" className="truncate">{message}</span>
              <span className="ml-auto shrink-0 underline underline-offset-2">Ver detalhes</span>
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="start" collisionPadding={10} aria-label={message} className="max-h-[50dvh] max-w-[calc(100vw-1.5rem)] gap-2 overflow-y-auto wrap-anywhere">
            {exportError && <p>{exportError}</p>}
            {previewError && <p>{previewError}</p>}
            {previewError && onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Tentar novamente</Button>}
          </PopoverContent>
        </Popover>
      ) : children}
    </div>
  )
}

interface ViewportControlsProps {
  setView: Dispatch<SetStateAction<{ mode: CameraView; n: number }>>
  showDimensions: boolean
  setShowDimensions: Dispatch<SetStateAction<boolean>>
  viewTools?: ReactNode
  viewAdjustment?: ReactNode
  viewSecondary?: ReactNode
  editTools?: ReactNode
  editSecondary?: ReactNode
}

const views = [
  { mode: "top", short: "Cima", label: "Vista de cima", description: "Alinha a câmera sobre o topo da peça", icon: ArrowDown02Icon },
  { mode: "bottom", short: "Baixo", label: "De baixo", description: "Mostra a face inferior, pés e furos", icon: ArrowUp02Icon },
  { mode: "orbit", short: "3D", label: "Enquadrar em 3D", description: "Centraliza a peça em perspectiva 3/4", icon: CubeIcon },
] as const

export function ViewportControls({
  setView,
  showDimensions,
  setShowDimensions,
  viewTools,
  viewAdjustment,
  viewSecondary,
  editTools,
  editSecondary,
}: ViewportControlsProps) {
  return (
    <div
      data-slot="preview-controls"
      className="relative z-30 flex shrink-0 flex-wrap items-center justify-center gap-1 border-t bg-card p-1 floating-preview:[&_button[data-size=sm]]:h-8.5 floating-preview:absolute floating-preview:bottom-3 floating-preview:left-1/2 floating-preview:w-max floating-preview:max-w-[calc(100%-14rem)] floating-preview:-translate-x-1/2 floating-preview:gap-2 floating-preview:rounded-xl floating-preview:border floating-preview:p-1.5 floating-preview:shadow-sm"
    >
      <div role="group" aria-label="Visualização" className="flex max-w-full flex-wrap items-center justify-center gap-1">
        <ActionTooltip
          label="Medidas"
          description="Exibe as dimensões totais em mm no 3D (estilo ajustável em Configurações)"
        >
          <Button
            size="sm"
            variant={showDimensions ? "default" : "ghost"}
            aria-pressed={showDimensions}
            aria-label="Medidas"
            className="gap-1.5 px-2"
            onClick={() => setShowDimensions((value) => !value)}
          >
            <HugeiconsIcon icon={RulerIcon} className="size-4" />
            <span className="@max-[580px]/preview:sr-only">Medidas</span>
          </Button>
        </ActionTooltip>
        {viewTools}
      </div>
      {viewAdjustment && (
        <div className="flex items-center gap-2 @max-[680px]/preview:order-last @max-[680px]/preview:basis-full @max-[680px]/preview:justify-center @[680px]/preview:border-l @[680px]/preview:px-3">
          {viewAdjustment}
        </div>
      )}
      {editTools && (
        <div
          role="group"
          aria-label="Modo do 3D"
          className="flex max-w-full flex-wrap items-center justify-center gap-0.5 @max-[370px]/preview:max-w-64 @max-[850px]/preview:order-3 @max-[850px]/preview:basis-full @[850px]/preview:border-l @[850px]/preview:pl-2 @max-[1100px]/preview:[&_svg]:hidden max-md:[&_button]:px-1.5 max-md:[&_button]:text-(length:--text-caption)"
        >
          {editTools}
        </div>
      )}
      <div role="group" aria-label="Câmera" className="flex shrink-0 items-center gap-0.5 border-l pl-1 floating-preview:pl-2">
        {views.map(({ mode, short, label, description, icon }) => (
          <ActionTooltip key={mode} label={label} description={description}>
            <Button
              size="sm"
              className="gap-1.5 px-1.5 @[1240px]/preview:px-2.5"
              variant="ghost"
              aria-label={label}
              onClick={() => setView((view) => ({ mode, n: view.n + 1 }))}
            >
              <HugeiconsIcon icon={icon} className="size-4" />
              <span className={editTools ? "@max-[1240px]/preview:hidden" : "@max-[850px]/preview:hidden"}>{short}</span>
            </Button>
          </ActionTooltip>
        ))}
      </div>
      {(viewSecondary || editSecondary) && (
        <div className="order-first flex max-w-full flex-wrap items-center justify-center gap-x-4 gap-y-1 floating-preview:absolute floating-preview:bottom-full floating-preview:mb-1.5 floating-preview:w-max floating-preview:rounded-lg floating-preview:border floating-preview:bg-card floating-preview:px-2 floating-preview:py-1 floating-preview:shadow-sm basis-full">
          {viewSecondary}
          {editSecondary && <div className="flex items-center gap-1.5">{editSecondary}</div>}
        </div>
      )}
    </div>
  )
}

export function CameraTools({
  setView,
  showDimensions,
  setShowDimensions,
  children,
}: {
  setView: Dispatch<SetStateAction<{ mode: CameraView; n: number }>>
  showDimensions: boolean
  setShowDimensions: Dispatch<SetStateAction<boolean>>
  children?: ReactNode
}) {
  return <ViewportControls setView={setView} showDimensions={showDimensions} setShowDimensions={setShowDimensions} viewTools={children} />
}
