import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { EXPORT_PROGRESS_DELAY, ExportProgressRow, progressView, runExport } from "./useExportRunner"

describe("export progress view", () => {
  it("formats build and encode phases in pt-BR and delays progress display by 1 s", () => {
    expect(EXPORT_PROGRESS_DELAY).toBe(1000)
    expect(progressView({ phase: "build", done: 0, total: 4 })).toEqual({ label: "Gerando peças…", value: null })
    expect(progressView({ phase: "build", done: 1, total: 1 })).toEqual({ label: "Gerando peças…", value: null })
    expect(progressView({ phase: "build", done: 2, total: 4 })).toEqual({ label: "Gerando peças: 2 de 4", value: 50 })
    expect(progressView({ phase: "encode" })).toEqual({ label: "Gravando o arquivo…", value: null })
  })

  it("renders ExportProgressRow with role=status, label and Cancelar button", () => {
    const html = renderToStaticMarkup(<ExportProgressRow progress={{ label: "Gerando peças: 2 de 4", value: 50 }} onCancel={vi.fn()} />)
    expect(html).toContain('role="status"')
    expect(html).toContain("Gerando peças: 2 de 4")
    expect(html).toContain("Cancelar")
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
