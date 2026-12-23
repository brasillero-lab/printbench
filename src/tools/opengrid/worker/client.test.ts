import { MessageError } from "@/shared/errors"
import { afterEach, describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { message } from "@/shared/message"
import type { WorkerLike } from "@/shared/worker/pool"
import type { Region } from "../core/board"
import { DEFAULT_BOARD } from "../core/params"
import { OpenGridClient } from "./client"
import { failureMessages } from "./failure"
import type { WorkerRequest } from "./protocol"

/** Answers each preview with a one-triangle mesh whose x is the region's x0 (a piece job's: its index), after `delay` ms. */
class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => unknown) | null = null
  onerror: ((event: ErrorEvent) => unknown) | null = null
  onmessageerror: ((event: MessageEvent) => unknown) | null = null
  private readonly seen: { region?: Region; rows?: number; piece?: number; subBoard?: [number, number] }[]
  private readonly delay: number
  constructor(seen: { region?: Region; rows?: number; piece?: number; subBoard?: [number, number] }[], delay: number) {
    this.seen = seen
    this.delay = delay
  }
  postMessage(req: WorkerRequest): void {
    if (req.type === "warm") return void this.reply({ id: req.id, type: "ready" })
    if (req.type !== "preview" && req.type !== "piece" && req.type !== "subBoard") return
    const x = req.type === "preview" ? req.region.x0 : req.type === "piece" ? req.piece : req.board.columns * 100 + req.board.rows
    this.seen.push(
      req.type === "preview"
        ? { region: req.region, rows: req.target.rows }
        : req.type === "piece"
          ? { piece: req.piece }
          : { subBoard: [req.board.columns, req.board.rows] }
    )
    const mesh = { positions: new Float32Array([x, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }
    setTimeout(() => this.reply({ id: req.id, type: "previewed", mesh }), this.delay)
  }
  terminate(): void {}
  private reply(data: unknown) {
    this.onmessage?.({ data } as MessageEvent)
  }
}

/** Refuses every job with a validation message, the way the worker reports a refusal. */
class RefusingWorker extends FakeWorker {
  constructor() {
    super([], 0)
  }
  override postMessage(req: WorkerRequest): void {
    const reply = req.type === "warm" ? { id: req.id, type: "ready" } : { id: req.id, type: "error", messages: [message("opengrid.validation.kitEmpty")] }
    queueMicrotask(() => this.onmessage?.({ data: reply } as MessageEvent))
  }
}

let client: OpenGridClient | null = null
afterEach(() => client?.dispose())

describe("OpenGridClient preview", () => {
  it("builds a large board as one strip per worker and gathers every mesh with its timing", async () => {
    const seen: { region?: Region }[] = []
    client = new OpenGridClient({ workers: 4, createWorker: () => new FakeWorker(seen, 1) })
    const res = await client.preview({ ...DEFAULT_BOARD, columns: 8, rows: 6 })
    // 8 columns in 4: strips along X at 0, 2, 4, 6, 8 cells.
    expect(seen.map((s) => s.region?.x0)).toEqual([-112, -56, 0, 56])
    expect(res?.meshes.map((m) => m.positions[0])).toEqual([-112, -56, 0, 56])
    expect(res?.triangles).toBe(4)
    expect(res?.timings).toHaveLength(4)
  })

  it("rejects with the worker's messages, shown in the current language", async () => {
    client = new OpenGridClient({ workers: 1, createWorker: () => new RefusingWorker() })
    const failure = await client.preview(DEFAULT_BOARD).then(() => null, failureMessages)
    expect(failure?.map((m) => messageText(m))).toEqual(["Ligue pelo menos um item para montar o kit de teste."])
    expect(failure?.map((m) => messageText(m, "en"))).toEqual(["Turn on at least one item to build the fit test."])
    expect(failureMessages(new Error("kernel said no")).map((m) => messageText(m, "en"))).toEqual(["kernel said no"])
    const shared = new MessageError(message("shared.fonts.notLoaded", { font: "Barlow" }))
    expect(failureMessages(shared).map((m) => messageText(m, "en"))).toEqual(["The font Barlow has not loaded yet."])
  })

  it("keeps a small board in one job", async () => {
    const seen: { region?: Region }[] = []
    client = new OpenGridClient({ workers: 4, createWorker: () => new FakeWorker(seen, 1) })
    const res = await client.preview(DEFAULT_BOARD)
    expect(seen).toHaveLength(1)
    expect(seen[0].region).toEqual({ x0: -56, x1: 56, y0: -56, y1: 56 })
    expect(res?.meshes).toHaveLength(1)
  })

  it("is latest-wins: a request waiting behind the running one is dropped for a newer one", async () => {
    const seen: { rows?: number }[] = []
    client = new OpenGridClient({ workers: 4, createWorker: () => new FakeWorker(seen, 5) })
    const first = client.preview({ ...DEFAULT_BOARD, rows: 1 })
    const dropped = client.preview({ ...DEFAULT_BOARD, rows: 2 })
    const last = client.preview({ ...DEFAULT_BOARD, rows: 3 })
    expect(await dropped).toBeNull()
    expect((await first)?.meshes).toHaveLength(1)
    expect((await last)?.meshes).toHaveLength(1)
    expect(seen.map((s) => s.rows)).toEqual([1, 3])
  })

  it("builds each distinct piece of a layout once, in parallel, and places every copy", async () => {
    const seen: { piece?: number }[] = []
    client = new OpenGridClient({ workers: 4, createWorker: () => new FakeWorker(seen, 1) })
    const res = await client.preview({ kind: "kit", variant: "full", pegOffset: 0 })
    // Board, 4 labeled calibration snaps, peg; the board twice on the bed.
    expect(seen.map((s) => s.piece)).toEqual([0, 1, 2, 3, 4, 5])
    expect(res?.meshes.map((m) => m.positions[0])).toEqual([0, 1, 2, 3, 4, 5])
    expect(res?.items.map((i) => i.mesh)).toEqual([0, 0, 1, 2, 3, 4, 5])
    expect(res?.triangles).toBe(7)
    expect(res?.timings).toHaveLength(6)
  })

  it("deduplicates identical split sub-boards in preview and places every copy", async () => {
    const seen: { subBoard?: [number, number] }[] = []
    client = new OpenGridClient({ workers: 4, createWorker: () => new FakeWorker(seen, 1) })
    // 20 × 20 cut at every single cell boundary = 400 1×1 sub-boards: 4 outer corner-chamfered + 396 plain.
    const cuts = Array.from({ length: 19 }, (_, i) => i + 1)
    const res = await client.preview({ ...DEFAULT_BOARD, columns: 20, rows: 20, cutsX: cuts, cutsY: cuts }, [260, 260])
    expect(seen).toHaveLength(5)
    expect(res?.meshes).toHaveLength(5)
    expect(res?.items).toHaveLength(400)
    expect(res?.triangles).toBe(400)
    expect(res?.timings).toHaveLength(5)
  })

  it("bounds total worker creation when distinct split sub-boards exceed the worker count", async () => {
    const seen: { subBoard?: [number, number] }[] = []
    let created = 0
    client = new OpenGridClient({
      workers: 4,
      createWorker: () => {
        created++
        return new FakeWorker(seen, 1)
      },
    })
    // Widths [1, 2, 3, 4, 10] × heights [1, 2, 17] = 15 geometrically distinct sub-boards; pool stays bounded at ≤ 4 + 1.
    const res = await client.preview({ ...DEFAULT_BOARD, columns: 20, rows: 20, cutsX: [1, 3, 6, 10], cutsY: [1, 3] }, [260, 260])
    expect(created).toBeLessThanOrEqual(5)
    expect(seen).toHaveLength(15)
    expect(res?.meshes).toHaveLength(15)
    expect(res?.items).toHaveLength(15)
    expect(res?.timings).toHaveLength(15)
  })
})
