import { MessageError } from "@/shared/errors"
import { afterEach, describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { message } from "@/shared/message"
import type { WorkerLike } from "@/shared/worker/pool"
import { DEFAULT_CUP, DEFAULT_FIT, type Accessory } from "../core/params"
import { SkadisClient } from "./client"
import { failureMessages } from "./failure"
import type { WorkerRequest } from "./protocol"

type Seen = { worker: number; req: WorkerRequest }

/** Answers each preview job with a one-triangle mesh whose first x is the worker's number, after `delay` ms. */
class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => unknown) | null = null
  onerror: ((event: ErrorEvent) => unknown) | null = null
  onmessageerror: ((event: MessageEvent) => unknown) | null = null
  private readonly seen: Seen[]
  private readonly n: number
  private readonly delay: number
  constructor(seen: Seen[], n: number, delay: number) {
    this.seen = seen
    this.n = n
    this.delay = delay
  }
  postMessage(req: WorkerRequest): void {
    this.seen.push({ worker: this.n, req })
    if (req.type === "warm") return void this.reply({ id: req.id, type: "ready" })
    if (req.type === "export") return
    const mesh = { positions: new Float32Array([this.n, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }
    setTimeout(() => this.reply({ id: req.id, type: "previewed", mesh }), this.delay)
  }
  terminate(): void {}
  private reply(data: unknown) {
    this.onmessage?.({ data } as MessageEvent)
  }
}

function fakeClient(seen: Seen[], delay = 1): SkadisClient {
  let n = 0
  return new SkadisClient({ workers: 4, createWorker: () => new FakeWorker(seen, n++, delay) })
}

const CUP: Accessory = { kind: "cup", fit: DEFAULT_FIT, cup: DEFAULT_CUP }
const jobs = (seen: Seen[]) => seen.filter((s) => s.req.type !== "warm")

let client: SkadisClient | null = null
afterEach(() => client?.dispose())

describe("SkadisClient preview", () => {
  it("builds the part and its board patch on two workers; the board stays out of the model's meshes and count", async () => {
    const seen: Seen[] = []
    client = fakeClient(seen)
    const res = await client.preview({ kind: "part", acc: CUP, board: true })
    const sent = jobs(seen)
    expect(sent.map((s) => s.req.type)).toEqual(["part", "board"])
    expect(new Set(sent.map((s) => s.worker)).size).toBe(2)
    expect(res?.meshes).toHaveLength(1)
    expect(res?.board).toBeDefined()
    expect(res?.triangles).toBe(1)
    expect(res?.timings).toHaveLength(2)
  })

  it("builds each test piece of a series on its own worker, offset to its spot on the bed", async () => {
    const seen: Seen[] = []
    client = fakeClient(seen)
    const res = await client.preview({ kind: "testSet", fit: DEFAULT_FIT, series: "width", bed: [260, 260] })
    const sent = jobs(seen)
    expect(sent.map((s) => s.req.type)).toEqual(["piece", "piece", "piece", "piece"])
    expect(new Set(sent.map((s) => s.worker)).size).toBe(4)
    // planTestSet: four 24 mm pieces with 6 mm between them, centred.
    expect(res?.meshes.map((m) => m.offset)).toEqual([
      [-45, 0, 0],
      [-15, 0, 0],
      [15, 0, 0],
      [45, 0, 0],
    ])
    expect(res?.board).toBeUndefined()
    expect(res?.triangles).toBe(4)
  })

  it("warms every preview worker with the label font once, after the first preview", async () => {
    const seen: Seen[] = []
    client = fakeClient(seen)
    const fontWarms = () => seen.filter((s) => s.req.type === "warm" && s.req.font).map((s) => s.worker)
    const first = client.preview({ kind: "part", acc: CUP, board: false })
    expect(fontWarms()).toEqual([])
    await first
    await new Promise((r) => setTimeout(r, 5))
    // Worker 1 is the kept export worker, warmed without the font at startup.
    expect(fontWarms().sort()).toEqual([0, 2, 3, 4])
    await client.preview({ kind: "part", acc: CUP, board: false })
    expect(fontWarms()).toHaveLength(4)
  })

  it("is latest-wins: a request waiting behind the running one resolves to null unsent", async () => {
    const seen: Seen[] = []
    client = fakeClient(seen, 5)
    const first = client.preview({ kind: "part", acc: CUP, board: false })
    const dropped = client.preview({ kind: "part", acc: { ...CUP, cup: { ...DEFAULT_CUP, height: 80 } }, board: false })
    const last = client.preview({ kind: "part", acc: { ...CUP, cup: { ...DEFAULT_CUP, height: 90 } }, board: false })
    expect(await dropped).toBeNull()
    expect((await first)?.meshes).toHaveLength(1)
    expect((await last)?.meshes).toHaveLength(1)
    const heights = jobs(seen).map((s) => (s.req.type === "part" && s.req.acc.kind === "cup" ? s.req.acc.cup.height : null))
    expect(heights).toEqual([70, 90])
  })
})

describe("SkadisClient failures", () => {
  it("rejects with the worker's messages, shown in the current language", async () => {
    const failing = (): WorkerLike => ({
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage(req: WorkerRequest) {
        const data = req.type === "warm" ? { id: req.id, type: "ready" } : { id: req.id, type: "error", messages: [message("skadis.validation.cupNoRoom")] }
        setTimeout(() => this.onmessage?.({ data } as MessageEvent), 0)
      },
      terminate() {},
    })
    client = new SkadisClient({ workers: 1, createWorker: failing })
    const err = await client.preview({ kind: "part", acc: CUP, board: false }).then(
      () => null,
      (e: unknown) => e
    )
    expect(failureMessages(err).map((m) => messageText(m))).toEqual(["As paredes e o fundo não deixam espaço dentro do pote."])
    expect(failureMessages(err).map((m) => messageText(m, "en"))).toEqual(["The walls and bottom leave no room inside the cup."])
  })

  it("passes a foreign error's text through unchanged", () => {
    expect(failureMessages(new Error("kernel exploded")).map((m) => messageText(m, "en"))).toEqual(["kernel exploded"])
    const shared = new MessageError(message("shared.fonts.notLoaded", { font: "Barlow" }))
    expect(failureMessages(shared).map((m) => messageText(m, "en"))).toEqual(["The font Barlow has not loaded yet."])
  })
})
