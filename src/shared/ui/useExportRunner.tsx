import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { formatCount } from "@/shared/format"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { message, type Message } from "@/shared/message"
import { useMessage } from "./useMessage"

export type { EncodedFile, ExportProgress }

/** ms. */
export const EXPORT_PROGRESS_DELAY = 1000

export interface ProgressView {
  label: Message
  value: number | null
}

export function progressView(p: ExportProgress): ProgressView {
  if (p.phase === "encode") return { label: message("shared.export.encoding"), value: null }
  // The booleans run when the first part is meshed.
  if (p.done === 0 || p.total <= 1) return { label: message("shared.export.building"), value: null }
  return { label: message("shared.export.progress", { done: formatCount(p.done), total: formatCount(p.total) }), value: (100 * p.done) / p.total }
}

export function download(data: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export type ExportStart = (opts: { signal: AbortSignal; onProgress: (p: ExportProgress) => void }) => Promise<{ file: EncodedFile; warning?: string }>

export type ExportOutcome<TFailure = never> =
  | { ok: true; warning?: string }
  | { ok: false; error: string; failure?: TFailure }
  | { ok: false; aborted: true }

export interface ExportRunnerOptions<TFailure = never> {
  mapFailure?: (error: unknown) => TFailure
}

// A result that arrives after Cancelar or after leaving the page is dropped.
export async function runExport<TFailure = never>(
  start: ExportStart,
  signal: AbortSignal,
  onProgress: (p: ExportProgress) => void,
  deliver: (file: EncodedFile) => void,
  mapFailure?: (error: unknown) => TFailure
): Promise<ExportOutcome<TFailure>> {
  try {
    const { file, warning } = await start({ signal, onProgress })
    if (signal.aborted) return { ok: false, aborted: true }
    deliver(file)
    return warning ? { ok: true, warning } : { ok: true }
  } catch (e) {
    if ((e as Error).name === "AbortError") return { ok: false, aborted: true }
    const error = (e as Error).message
    return mapFailure ? { ok: false, error, failure: mapFailure(e) } : { ok: false, error }
  }
}

export function useExportRunner<TFailure = never>(options?: ExportRunnerOptions<TFailure>) {
  const t = useTranslations("shared.export")
  const mapFailure = options?.mapFailure
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState<ProgressView | null>(null)
  const abort = useRef<AbortController | null>(null)

  const run = useCallback(
    async (start: ExportStart): Promise<ExportOutcome<TFailure>> => {
      if (abort.current) return { ok: false, error: t("busy") }
      const controller = new AbortController()
      abort.current = controller
      setExporting(true)
      let latest: ProgressView = { label: message("shared.export.building"), value: null }
      let visible = false
      const timer = setTimeout(() => {
        visible = true
        setProgress(latest)
      }, EXPORT_PROGRESS_DELAY)
      try {
        return await runExport(
          start,
          controller.signal,
          (p) => {
            latest = progressView(p)
            if (visible) setProgress(latest)
          },
          (file) => {
            download(file.data as BlobPart, file.filename, file.mime)
            toast.success(t("done"), { description: file.filename })
          },
          mapFailure
        )
      } finally {
        clearTimeout(timer)
        abort.current = null
        setProgress(null)
        setExporting(false)
      }
    },
    [mapFailure, t]
  )

  const cancel = useCallback(() => {
    if (!abort.current || abort.current.signal.aborted) return
    abort.current.abort()
    toast(t("cancelled"))
  }, [t])
  // Leaving the page cancels: nobody would get the download, and the shared export worker would be stopped by the next Cancelar.
  useEffect(() => () => abort.current?.abort(), [])
  return { exporting, progress, run, cancel }
}

export function ExportProgressRow({ progress, onCancel }: { progress: ProgressView; onCancel: () => void }) {
  const t = useTranslations("shared.export")
  const text = useMessage()
  const row = useRef<HTMLDivElement>(null)
  // The row goes away with its button, so the focus moves to the one that started the export.
  useLayoutEffect(() => {
    const here = row.current
    return () => {
      if (!here?.contains(document.activeElement)) return
      const panel = here.closest<HTMLElement>('[data-slot="export-dock"], [role="dialog"]')
      const button = panel?.querySelector<HTMLElement>("[data-export]:not(:disabled)")
      ;(button ?? panel)?.focus()
    }
  }, [])
  return (
    <div ref={row} className="flex flex-col gap-1.5" role="status">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner aria-hidden="true" className="size-3" />
        <span className="flex-1 tabular-nums">{text(progress.label)}</span>
        <Button variant="ghost" size="xs" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
      {progress.value !== null && <Progress value={progress.value} />}
    </div>
  )
}
