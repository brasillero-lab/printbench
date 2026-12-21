import { describe, expect, it } from "vitest"

import { DEFAULT_CHAIN, DEFAULT_TRAY } from "../core/params"
import type { PiecesJob } from "../core/previewPieces"
import { SofaClient, type WorkerLike } from "./client"
import type { WorkerRequest } from "./protocol"

function fakeWorkers() {
  const sent: { worker: number; job: PiecesJob }[] = []
  const pending: (() => void)[] = []
  let count = 0
  const createWorker = (): WorkerLike => {
    const index = count++
    const w: WorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      terminate() {},
      postMessage(message: unknown) {
        const req = message as WorkerRequest
        if (req.type !== "pieces") return
        sent.push({ worker: index, job: req.job })
        pending.push(() => w.onmessage?.({ data: { id: req.id, type: "pieces", meshes: {}, ms: 1 } } as MessageEvent))
      },
    }
    return w
  }
  return { createWorker, sent, answerAll: () => pending.splice(0).forEach((f) => f()) }
}

describe("sofa client pieces jobs", () => {
  it("runs the bar templates on separate workers and keeps only the newest waiting job per worker", async () => {
    const fake = fakeWorkers()
    const client = new SofaClient({ createWorker: fake.createWorker })
    const chain = (template: 0 | 1 | 2, maxBendDeg: number): PiecesJob => ({ kind: "chain", params: { ...DEFAULT_CHAIN, maxBendDeg }, template })

    const first = [0, 1, 2].map((t) => client.pieces(chain(t as 0 | 1 | 2, 90), t))
    expect(new Set(fake.sent.map((s) => s.worker)).size).toBe(3)
    const slot0 = fake.sent[0].worker

    // Two newer shapes while the first is cutting: the middle one is dropped unsent, the newest waits.
    const middle = client.pieces(chain(0, 80), 0)
    const newest = client.pieces(chain(0, 70), 0)
    expect(await middle).toBeNull()
    expect(fake.sent).toHaveLength(3)

    fake.answerAll()
    for (const r of await Promise.all(first)) {
      expect(r).toMatchObject({ meshes: {}, ms: 1 })
      expect(r!.timing.receivedAt).toBeGreaterThanOrEqual(r!.timing.postedAt)
    }
    await Promise.resolve()
    await Promise.resolve()
    expect(fake.sent.at(-1)).toEqual({ worker: slot0, job: chain(0, 70) })
    fake.answerAll()
    expect(await newest).toMatchObject({ meshes: {}, ms: 1 })

    const tray = client.pieces({ kind: "tray", params: DEFAULT_TRAY }, 0)
    await Promise.resolve()
    fake.answerAll()
    expect(await tray).toMatchObject({ meshes: {}, ms: 1 })
    client.dispose()
  })
})
