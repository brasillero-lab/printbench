import { renderToStaticMarkup as renderPlain } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"

import { recordInput, resetInputClock } from "@/shared/timing/inputClock"
import { PreviewTimer } from "@/shared/timing/previewTimer"
import { PreviewStats } from "./PreviewStats"
import type { Locale } from "next-intl"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"

const renderToStaticMarkup = (node: ReactNode, locale?: Locale) => renderPlain(<IntlProvider locale={locale}>{node}</IntlProvider>)

afterEach(() => resetInputClock())

/** As the smoke scripts' textContent reads it. */
const text = (html: string) => html.replace(/<[^>]+>/g, "")
/** Without the numbers, so only digits ever change on screen. */
const shape = (html: string) => text(html).replace(/(?:\d[\d.,]*|—)+/g, "#")

function clocked() {
  let t = 0
  const timer = new PreviewTimer({ now: () => t, pageOrigin: 0 })
  /** The first job (26 ms) comes back last, the others 16 ms each; 0 workers means cached. */
  const show = (t0: number, workers: number) => {
    const worker = workers > 0
    recordInput({ type: "input", timeStamp: t0 }, t0)
    t = t0 + 1
    const trace = timer.begin(worker ? "worker" : "cache")
    if (worker)
      timer.addJobs(trace, [
        { postedAt: t0 + 2, receivedAt: t0 + 30, worker: { origin: 0, start: t0 + 3, end: t0 + 29 } },
        ...Array.from({ length: workers - 1 }, () => ({ postedAt: t0 + 2, receivedAt: t0 + 20, worker: { origin: 0, start: t0 + 3, end: t0 + 19 } })),
      ])
    const key = {}
    timer.bind(key, trace, worker ? 0 : 1)
    for (const [at, mark] of [
      [t0 + (worker ? 31 : 5), () => timer.committed(key)],
      [t0 + 40, () => timer.frameStart(key)],
      [t0 + 41, () => timer.drawn(key)],
      [t0 + 54, () => timer.presented(key)],
    ] as const) {
      t = at
      mark()
    }
  }
  return { timer, show, at: (v: number) => (t = v) }
}

describe("PreviewStats", () => {
  it("shows the triangles and the last edit's time, keeps it until the next one is measured, with the numbers for checks", () => {
    const { timer, show, at } = clocked()
    const first = renderToStaticMarkup(<PreviewStats timer={timer} triangles={18316} />)
    expect(text(first)).toContain("18.316 triângulos · — ms")
    expect(text(renderToStaticMarkup(<PreviewStats timer={timer} triangles={18316} />, "en"))).toContain("18.316 triangles · — ms")
    expect(first).not.toContain("data-total-ms")
    expect(first).not.toContain("data-trace-id")
    show(100, 1)
    const html = renderToStaticMarkup(<PreviewStats timer={timer} triangles={18316} />)
    expect(text(html)).toContain("18.316 triângulos · 54 ms")
    expect(html).toContain('data-total-ms="54.0"')
    expect(html).toContain('data-draw-ms="41.0"')
    expect(html).toContain('data-trace-id="1"')
    // An edit dropped because the page was hidden: the last values and id stay.
    at(500)
    const onTheWay = timer.begin("worker")
    const pendingKey = {}
    timer.bind(pendingKey, onTheWay)
    timer.committed(pendingKey)
    timer.setHidden(true)
    timer.setHidden(false)
    timer.drawn(pendingKey)
    timer.presented(pendingKey)
    const kept = renderToStaticMarkup(<PreviewStats timer={timer} triangles={18316} />)
    expect(text(kept)).toContain("18.316 triângulos · 54 ms")
    expect(kept).toContain('data-trace-id="1"')
    // Not measured yet: the last time stays, with the new count.
    expect(text(renderToStaticMarkup(<PreviewStats timer={timer} triangles={20480} />))).toContain("20.480 triângulos · 54 ms")
    expect(text(renderToStaticMarkup(<PreviewStats timer={timer} triangles={7_654_321} />))).toContain("7,7 mi triângulos")
  })

  it("open: every row, label and unit is there whatever was measured, so only digits change", () => {
    const { timer, show } = clocked()
    const open = () => renderToStaticMarkup(<PreviewStats timer={timer} triangles={1228} defaultOpen />)
    const empty = open()
    show(100, 1)
    const worker = open()
    for (const t0 of [200, 230, 260]) show(t0, 0) // three cached edits right after: one drag with it
    const cached = open()
    expect(shape(empty)).toBe(shape(worker))
    expect(shape(cached)).toBe(shape(worker))
    expect(worker.indexOf("data-preview-stats")).toBeLessThan(worker.indexOf("Da edição à tela"))
    expect(text(worker)).toContain("Motor 3D (o worker mais lento)26,0 ms")
    expect(text(worker)).toContain("Workers em paralelo1")
    expect(text(worker)).toContain("Soma dos workers26,0 ms")
    expect(text(cached)).toContain("Fila do worker— ms")
    expect(text(cached)).toContain("Workers em paralelo—")
    expect(text(cached)).toContain("Soma dos workers— ms")
    expect(text(cached)).toContain("Medidas: 4")
    // On screen at 154, 254, 284, 314 ms from the first input at 100: 214 ms, ~19 per second, worst gap 100 ms.
    expect(text(cached)).toContain("Mediana54 ms")
    expect(text(cached)).toContain("Pior54 ms")
    expect(text(cached)).toContain("Edições puladas: 0")
    expect(text(cached)).toContain("Quadros4")
    expect(text(cached)).toContain("Por segundo19")
    expect(text(cached)).toContain("Pior intervalo100 ms")
    for (const section of ["Da edição à tela", "Últimas edições", "Último arraste"]) expect(text(empty)).toContain(section)
  })

  it("parallel workers: how many, and their busy time added up", () => {
    const { timer, show } = clocked()
    show(100, 2)
    const html = text(renderToStaticMarkup(<PreviewStats timer={timer} triangles={1228} defaultOpen />))
    expect(html).toContain("Motor 3D (o worker mais lento)26,0 ms")
    expect(html).toContain("Workers em paralelo2")
    expect(html).toContain("Soma dos workers42,0 ms")
  })
})
