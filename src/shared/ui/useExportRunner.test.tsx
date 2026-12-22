import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { IntlProvider, messageText } from "@/i18n/testing"
import { EXPORT_PROGRESS_DELAY, ExportProgressRow, progressView, runExport } from "./useExportRunner"

describe("export progress view", () => {
  it("formats build and encode phases and delays progress display by 1 s", () => {
    const shown = (p: Parameters<typeof progressView>[0], locale?: "en") => {
      const v = progressView(p)
      return { label: messageText(v.label, locale), value: v.value }
    }
    expect(EXPORT_PROGRESS_DELAY).toBe(1000)
    expect(shown({ phase: "build", done: 0, total: 4 })).toEqual({ label: "Gerando peças…", value: null })
    expect(shown({ phase: "build", done: 1, total: 1 })).toEqual({ label: "Gerando peças…", value: null })
    expect(shown({ phase: "build", done: 2, total: 4 })).toEqual({ label: "Gerando peças: 2 de 4", value: 50 })
    expect(shown({ phase: "encode" })).toEqual({ label: "Gravando o arquivo…", value: null })
    expect(shown({ phase: "build", done: 2, total: 4 }, "en")).toEqual({ label: "Generating parts: 2 of 4", value: 50 })
  })

  it("renders ExportProgressRow with role=status, label and Cancelar button", () => {
    const row = (locale?: "en") =>
      renderToStaticMarkup(
        <IntlProvider locale={locale}>
          <ExportProgressRow progress={progressView({ phase: "build", done: 2, total: 4 })} onCancel={vi.fn()} />
        </IntlProvider>
      )
    const html = row()
    expect(html).toContain('role="status"')
    expect(html).toContain("Gerando peças: 2 de 4")
    expect(html).toContain("Cancelar")
    expect(row("en")).toContain("Cancel")
  })

  it("drops a result that arrives after the signal was aborted (Cancelar or leaving the page): no download", async () => {
    const file = { data: new Uint8Array([1]), filename: "a.3mf", mime: "model/3mf" }
    const controller = new AbortController()
    const deliver = vi.fn()
    const start = async () => {
      controller.abort()
      return { file }
    }
    await expect(runExport(start, controller.signal, () => {}, deliver)).resolves.toEqual({ ok: false, aborted: true })
    expect(deliver).not.toHaveBeenCalled()

    const done = await runExport(async () => ({ file, warning: "w" }), new AbortController().signal, () => {}, deliver)
    expect(done).toEqual({ ok: true, warning: "w" })
    expect(deliver).toHaveBeenCalledWith(file)
  })

  it("maps a failure with the caller's mapper and reports an AbortError as aborted", async () => {
    const signal = new AbortController().signal
    const fail = await runExport(async () => Promise.reject(new Error("quebrou")), signal, () => {}, vi.fn(), (e) => ({ kind: (e as Error).message }))
    expect(fail).toEqual({ ok: false, error: "quebrou", failure: { kind: "quebrou" } })
    const aborted = await runExport(async () => Promise.reject(new DOMException("x", "AbortError")), signal, () => {}, vi.fn())
    expect(aborted).toEqual({ ok: false, aborted: true })
  })
})
