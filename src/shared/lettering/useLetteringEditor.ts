import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"

import type { BedArea } from "@/shared/bed/bedArea"
import { useBedArea } from "@/shared/bed/useBedArea"
import { errorMessage, MessageError } from "@/shared/errors"
import { formatMmUp } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import type { Trace } from "@/shared/timing/previewTimer"
import { withFonts } from "@/shared/text/fonts"
import { usePreviewSequence } from "@/shared/ui/previewSequence"
import { useExportRunner } from "@/shared/ui/useExportRunner"
import { useFont } from "@/shared/ui/useFonts"
import { useHistory, type HistorySlot } from "@/shared/ui/useHistory"
import { useMessage } from "@/shared/ui/useMessage"
import { usePreviewTimer } from "@/shared/ui/usePreviewTimer"
import type { LetteringClient } from "./client"
import type { LetteringFormat } from "./files"
import type { TextSettings } from "./layout"
import type { placeOnBed } from "./params"
import type { LetteringPreview } from "./protocol"

export type Issues = Partial<Record<string, Message>>

/** What a part made of text brings to its editor. A module constant: the editor builds its worker once. */
export interface LetteringTool<P extends TextSettings, V extends LetteringPreview, I extends Issues> {
  defaults: P
  session: HistorySlot<P>
  isDefault: (p: P) => boolean
  createClient: () => LetteringClient<P, V>
  validate: (p: P) => I
  /** The parts that the settings make, when a text can hold a list, each with its line in the field. */
  items?: (p: P) => { line: number; part: P }[]
  dimensions: (p: P) => { width: number; height: number; depth: number }
  layout: (p: P, bed: BedArea) => ReturnType<typeof placeOnBed>
  /** The preview reads the bed. Every other one doesn't rebuild when it changes. */
  previewReadsBed?: (p: P) => boolean
}

const ANY_BED: BedArea = { bedWidth: Infinity, bedDepth: Infinity }
const NO_ISSUES = {}
const exportFailure = (e: unknown) => (e instanceof MessageError ? e.detail : undefined)

/** Everything that the editor of a part made of text does between its controls and the screen. */
export function useLetteringEditor<P extends TextSettings, V extends LetteringPreview, I extends Issues>(tool: LetteringTool<P, V, I>) {
  const t = useTranslations("lettering.editor")
  const msg = useMessage()
  const show = (m: Message | string) => (typeof m === "string" ? m : msg(m))
  const history = useHistory(tool.defaults, tool.session)
  const { value, undo, redo } = history
  /** The line of the text that the person is on. The preview shows its part, or the one before it. */
  const [line, setLine] = useState(1)
  const items = useMemo(() => tool.items?.(value) ?? [{ line: 1, part: value }], [tool, value])
  const index = Math.max(0, items.findLastIndex((item) => item.line <= line))
  const p = items[index]?.part ?? value
  const { bedArea, setBedArea, notice } = useBedArea()
  const [shown, setShown] = useState<{ params: P; preview: V; trace: Trace } | null>(null)
  const [failure, setFailure] = useState<{ params: P; message: Message | string } | null>(null)
  const [exportError, setExportError] = useState<Message | string | null>(null)
  const [steps, setSteps] = useState<{ filename: string; text: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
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
  const client = useRef<LetteringClient<P, V> | null>(null)
  const { fonts, ready, failed: fontFailed } = useFont(p.font, attempt)
  const issues = useMemo(() => (ready ? withFonts(fonts, () => tool.validate(value)) : (NO_ISSUES as I)), [fonts, ready, value, tool])
  // A part whose font is still loading is pending, neither valid nor wrong.
  const invalid = Object.keys(issues).length > 0
  const valid = ready && !invalid
  const alone = p === value
  /** A wrong line of a list stops the export, and the other parts still show. */
  const drawable = useMemo(() => (alone ? valid : ready && !Object.keys(withFonts(fonts, () => tool.validate(p))).length), [alone, valid, ready, fonts, tool, p])

  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        (e.target instanceof Element && e.target.closest('[role="dialog"]')) ||
        (e.target instanceof HTMLElement && (e.target.matches("input, textarea") || e.target.isContentEditable))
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
    const worker = tool.createClient()
    client.current = worker
    return () => {
      client.current = null
      worker.dispose()
    }
  }, [tool])

  const previewBed = tool.previewReadsBed?.(p) ? bedArea : ANY_BED
  useLayoutEffect(() => {
    if (!drawable || !client.current) return sequence.invalidate()
    const trace = timer.begin("worker")
    const accept = sequence.request(trace.id)
    client.current.preview(p, previewBed).then(
      (result) => {
        if (!result || !accept(true)) return
        const { preview, timing } = result
        timer.addJobs(trace, [timing])
        setShown({ params: p, preview, trace })
        setFailure(null)
      },
      (err: unknown) => {
        if (accept(false)) setFailure({ params: p, message: errorMessage(err, message("lettering.editor.previewFailed")) })
      }
    )
  }, [p, previewBed, drawable, attempt, timer, sequence])

  useLayoutEffect(() => {
    if (shown) timer.bind(shown, shown.trace)
  }, [shown, timer])

  // While the font loads, the worker loads it too and validates before it builds.
  const disabled = invalid || runner.exporting
  // Memoized by hand: a search for the letters that fit hangs on these, and each preview or export event renders again.
  const placement = useMemo(() => (valid && alone ? withFonts(fonts, () => tool.layout(p, bedArea)) : undefined), [valid, alone, fonts, tool, p, bedArea])
  /** The size that does not fit the bed, rounded up so that it never looks as if it did. */
  const overflow = useMemo(() => (placement?.overflows ? { width: formatMmUp(placement.width), height: formatMmUp(placement.height) } : undefined), [placement])
  const displayed = shown?.params
  return {
    tool,
    history,
    /** The part on screen. The history holds the settings that a list shares. */
    p,
    items,
    index,
    line,
    setLine,
    issues,
    invalid,
    valid,
    drawable,
    /** The part on screen is an older one, because the one that the person is on has a mistake. */
    outdated: ready && !drawable,
    ready,
    fonts,
    fontFailed,
    bed: { area: bedArea, set: setBedArea, notice, turned: !!placement?.turned },
    overflow,
    shown,
    displayed,
    size: displayed && withFonts(fonts, () => tool.dimensions(displayed)),
    previewError: fontFailed ? t("fontFailed") : failure?.params === p ? show(failure.message) : null,
    /** What to do in the slicer with the last saved file. */
    steps,
    closeSteps: () => setSteps(null),
    exportError: exportError && show(exportError),
    timer,
    drag,
    dragging,
    runner,
    disabled,
    /** `next` becomes the steps, once the file is saved. */
    async exportFile(format: LetteringFormat, next?: string | ((filename: string) => string)) {
      const worker = client.current
      if (disabled || !worker) return
      setExportError(null)
      let filename = ""
      let notes: readonly Message[] = []
      const result = await runner.run(async ({ signal, onProgress }) => {
        const saved = await worker.exportFile(value, bedArea, format, signal, onProgress)
        filename = saved.file.filename
        notes = saved.notes ?? []
        return saved
      })
      const text = [typeof next === "function" ? next(filename) : next, ...notes.map((note) => msg(note))].filter(Boolean).join(" ")
      if (result.ok) setSteps(text ? { filename, text } : null)
      if (!result.ok && "error" in result) setExportError(result.failure ?? result.error)
    },
    retry() {
      client.current?.reset()
      setFailure(null)
      setAttempt((n) => n + 1)
    },
  }
}

/** The last value from before a drag. A note above a held slider would push it off the pointer. */
export function useOnRelease<T>(value: T, dragging: boolean): T {
  const [held, setHeld] = useState(value)
  if (!dragging && held !== value) setHeld(value)
  return dragging ? held : value
}
