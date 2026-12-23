import type { Message } from "@/shared/message"
import { describe, expect, it } from "vitest"

import type { MeshData } from "@/shared/geometry/stl"
import { DEFAULT_CHAIN, DEFAULT_TRAY } from "../core/params"
import { SofaClient, type WorkerLike } from "../worker/client"
import type { PreviewTarget, WorkerMessage, WorkerRequest } from "../worker/protocol"
import { PreviewCoordinator } from "./previewCoordinator"

function stubMesh(tag: number): MeshData {
  return {
    positions: new Float32Array([tag, 0, 0, 0, 1, 0, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
  }
}

interface DeferredRequest {
  req: WorkerRequest
  resolve: (meshTag: number) => void
  reject: (message: string) => void
}

const REQUEST_TYPES = new Set(["warm", "preview", "export"])

function isRequest(msg: unknown): msg is WorkerRequest {
  if (typeof msg !== "object" || msg === null) return false
  const m = msg as { id?: unknown; type?: unknown }
  return typeof m.id === "number" && typeof m.type === "string" && REQUEST_TYPES.has(m.type)
}

/** Delays and reorders preview replies deterministically. */
function makeControllableWorkers() {
  const inflight: DeferredRequest[] = []

  const createWorker = (): WorkerLike => {
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage(msg: unknown) {
        if (!isRequest(msg)) throw new Error(`fake worker: unexpected message ${JSON.stringify(msg)}`)
        const req = msg
        if (req.type === "warm") {
          queueMicrotask(() =>
            worker.onmessage?.(new MessageEvent<WorkerMessage>("message", { data: { id: req.id, type: "ready" } satisfies WorkerMessage }))
          )
          return
        }
        if (req.type === "preview") {
          inflight.push({
            req,
            resolve: (meshTag: number) => {
              worker.onmessage?.(new MessageEvent<WorkerMessage>("message", { data: {
                  id: req.id,
                  type: "previewed",
                  mesh: stubMesh(meshTag),
                  stats: { triangles: meshTag, volume: 100, ms: 10 },
                } satisfies WorkerMessage }))
            },
            reject: (message: string) => {
              worker.onmessage?.(new MessageEvent<WorkerMessage>("message", { data: { id: req.id, type: "error", message } satisfies WorkerMessage }))
            },
          })
        }
      },
      terminate() {},
    }
    return worker
  }

  return { createWorker, inflight }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe("sofa preview coordinator", () => {
  it("does not commit a delayed 12-link preview after an invalid edit (3 -> 12 -> invalid 21)", async () => {
    const fake = makeControllableWorkers()
    const client = new SofaClient({ createWorker: fake.createWorker })
    const commits: number[] = []
    const errors: (Message | string)[] = []
    const coord = new PreviewCoordinator(client, {
      onCommit: (c) => commits.push(c.result.stats.triangles),
      onError: (m) => errors.push(m),
    })

    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 3 } })
    await flush()
    expect(fake.inflight).toHaveLength(1)
    fake.inflight[0].resolve(3)
    await flush()
    expect(commits).toEqual([3])

    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 12 } })
    await flush()
    expect(fake.inflight).toHaveLength(2)

    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 21 } })
    await flush()

    fake.inflight[1].resolve(12)
    await flush()
    expect(commits).toEqual([3])
    expect(errors).toEqual([])

    client.dispose()
  })

  it("cancels a queued preview and ignores late errors after an invalid edit", async () => {
    const fake = makeControllableWorkers()
    const client = new SofaClient({ createWorker: fake.createWorker })
    const commits: number[] = []
    const errors: (Message | string)[] = []
    const coord = new PreviewCoordinator(client, {
      onCommit: (c) => commits.push(c.result.stats.triangles),
      onError: (m) => errors.push(m),
    })

    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 4 } })
    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 12 } })
    await flush()
    expect(fake.inflight).toHaveLength(1)

    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 21 } })
    await flush()

    fake.inflight[0].reject("late error")
    await flush()
    expect(fake.inflight).toHaveLength(1)
    expect(commits).toEqual([])
    expect(errors).toEqual([])

    coord.sync({ part: "chain", tray: DEFAULT_TRAY, chain: { ...DEFAULT_CHAIN, linkCount: 5 } })
    await flush()
    expect(fake.inflight).toHaveLength(2)
    expect((fake.inflight[1].req as { target: PreviewTarget }).target).toEqual({
      kind: "chain",
      params: { ...DEFAULT_CHAIN, linkCount: 5 },
    })
    fake.inflight[1].resolve(5)
    await flush()
    expect(commits).toEqual([5])

    client.dispose()
  })
})
