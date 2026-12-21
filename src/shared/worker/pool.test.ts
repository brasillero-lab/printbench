import { describe, expect, it } from "vitest"

import { WorkerPool, workerCount, type WorkerLike, type WorkerProtocol } from "./pool"

type Req = { id: number; type: "work"; payload: string } | { id: number; type: "warm" }
type Msg =
  | { id: number; type: "ok"; value: string }
  | { id: number; type: "progress"; done: number; total: number }
  | { id: number; type: "ready" }
  | { id: number; type: "error"; message: string }

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null
  onerror: WorkerLike["onerror"] = null
  onmessageerror: WorkerLike["onmessageerror"] = null
  posted: { message: Req; transfer: Transferable[] }[] = []
  terminated = false

  postMessage(message: unknown, transfer: Transferable[] = []) {
    if (this.terminated) throw new Error("posted to a terminated worker")
    this.posted.push({ message: message as Req, transfer })
  }
  terminate() {
    this.terminated = true
  }
  reply(m: unknown) {
    this.onmessage?.({ data: m } as MessageEvent)
  }
  crash() {
    this.onerror?.({ message: "boom", preventDefault() {} } as ErrorEvent)
  }
}

const protocol: WorkerProtocol<Req, Msg, [number, number]> = {
  parseProgress: (m) => (m.type === "progress" ? [m.done, m.total] : undefined),
  parseError: (m) => (m.type === "error" ? new Error(m.message) : null),
  transportError: (id) => new Error(`transport:${id}`),
  abortError: () => new DOMException("cancelled", "AbortError"),
  disposedError: () => new Error("disposed"),
  warmRequest: (id) => ({ id, type: "warm" }),
}

function setup(workers = 4) {
  const created: FakeWorker[] = []
  const pool = new WorkerPool({
    workers,
    createWorker: () => {
      const w = new FakeWorker()
      created.push(w)
      return w
    },
    protocol,
  })
  return { pool, created, preview: () => created[0], exporter: () => created[1] }
}

describe("workerCount", () => {
  it("clamps parallel workers to [1, 4] leaving a core for the page", () => {
    expect(workerCount(undefined)).toBe(1)
    expect(workerCount(1)).toBe(1)
    expect(workerCount(2)).toBe(1)
    expect(workerCount(4)).toBe(3)
    expect(workerCount(8)).toBe(4)
  })
})

describe("WorkerPool", () => {
  it("starts one preview worker and one warmed export worker, matching replies by id and forwarding progress", async () => {
    const { pool, created, preview, exporter } = setup()
    expect(created).toHaveLength(2)
    expect(exporter().posted.map((p) => p.message.type)).toEqual(["warm"])

    const [h] = pool.poolOf(1)
    const id1 = pool.allocId()
    const id2 = pool.allocId()
    const progress: [number, number][] = []
    const buf = new ArrayBuffer(8)
    const p1 = h.call({ id: id1, type: "work", payload: "a" }, [buf], (p) => progress.push(p))
    const p2 = h.call({ id: id2, type: "work", payload: "b" })

    expect(preview().posted[0].transfer).toEqual([buf])
    // Progress without a callback is ignored and does not settle the call.
    preview().reply({ id: id2, type: "progress", done: 1, total: 2 })
    preview().reply({ id: id1, type: "progress", done: 1, total: 3 })
    preview().reply({ id: id2, type: "ok", value: "B" })
    preview().reply({ id: id1, type: "ok", value: "A" })

    expect(await p1).toEqual({ id: id1, type: "ok", value: "A" })
    expect(await p2).toEqual({ id: id2, type: "ok", value: "B" })
    expect(progress).toEqual([[1, 3]])
  })

  it("grows the preview pool on demand and replaces crashed, unreadable, or id-less workers", async () => {
    const { pool, created } = setup()
    const handles = pool.poolOf(3)
    expect(handles).toHaveLength(3)
    expect(created).toHaveLength(4) // 3 preview + 1 exporter

    const id1 = pool.allocId()
    const p1 = handles[1].call({ id: id1, type: "work", payload: "x" })
    const dead1 = created[2]
    dead1.crash()
    await expect(p1).rejects.toThrow(`transport:${id1}`)
    expect(dead1.terminated).toBe(true)

    const id2 = pool.allocId()
    const p2 = pool.poolOf(3)[1].call({ id: id2, type: "work", payload: "y" })
    const dead2 = created[created.length - 1]
    expect(dead2).not.toBe(dead1)
    dead2.onmessageerror?.({ data: null } as MessageEvent)
    await expect(p2).rejects.toThrow(`transport:${id2}`)
    expect(dead2.terminated).toBe(true)

    const id3 = pool.allocId()
    const p3 = pool.poolOf(3)[1].call({ id: id3, type: "work", payload: "z" })
    const dead3 = created[created.length - 1]
    dead3.reply({ type: "ok" }) // missing numeric id
    await expect(p3).rejects.toThrow(`transport:${id3}`)
    expect(dead3.terminated).toBe(true)

    const fresh = created[created.length - 1]
    const id4 = pool.allocId()
    const p4 = pool.poolOf(3)[1].call({ id: id4, type: "work", payload: "ok" })
    fresh.reply({ id: id4, type: "ok", value: "done" })
    expect(await p4).toEqual({ id: id4, type: "ok", value: "done" })
  })

  it("resetPool terminates in-flight calls with AbortError and replaces every slot", async () => {
    const { pool, created } = setup()
    const [h] = pool.poolOf(1)
    const old = created[0]
    const p = h.call({ id: pool.allocId(), type: "work", payload: "a" })
    pool.resetPool()
    await expect(p).rejects.toMatchObject({ name: "AbortError" })
    expect(old.terminated).toBe(true)
    const fresh = created[created.length - 1]
    const id = pool.allocId()
    const p2 = pool.poolOf(1)[0].call({ id, type: "work", payload: "b" })
    fresh.reply({ id, type: "ok", value: "fresh" })
    expect(await p2).toEqual({ id, type: "ok", value: "fresh" })
  })

  it("withExportWorkers reuses the kept exporter, terminates extra workers on completion, and replaces all on abort or error", async () => {
    const { pool, created, exporter } = setup()
    const kept = exporter()

    const out = await pool.withExportWorkers(async (workers) => {
      const ws = workers(3)
      const reqs = ws.map((w, i) => {
        const id = pool.allocId()
        const p = w.call({ id, type: "work", payload: `s${i}` })
        const raw = i === 0 ? kept : created[created.length - (3 - i)]
        raw.reply({ id, type: "ok", value: `r${i}` })
        return p
      })
      return Promise.all(reqs)
    })
    expect(out.map((m) => (m.type === "ok" ? m.value : ""))).toEqual(["r0", "r1", "r2"])
    expect(kept.terminated).toBe(false)
    expect(created[2].terminated).toBe(true)
    expect(created[3].terminated).toBe(true)

    const abort = new AbortController()
    const aborted = pool.withExportWorkers(async (workers) => {
      const ws = workers(2)
      return Promise.all(ws.map((w) => w.call({ id: pool.allocId(), type: "work", payload: "slow" })))
    }, abort.signal)
    abort.abort()
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" })
    expect(kept.terminated).toBe(true)
    const replacement = created[created.length - 1]
    expect(replacement.terminated).toBe(false)
    expect(replacement.posted.map((p) => p.message.type)).toEqual(["warm"])

    const errored = pool.withExportWorkers(async (workers) => {
      const ws = workers(2)
      const id0 = pool.allocId()
      const id1 = pool.allocId()
      const p0 = ws[0].call({ id: id0, type: "work", payload: "0" })
      const p1 = ws[1].call({ id: id1, type: "work", payload: "1" })
      created[created.length - 1].reply({ id: id1, type: "error", message: "bad" })
      return Promise.all([p0, p1])
    })
    await expect(errored).rejects.toThrow("bad")
    expect(replacement.terminated).toBe(true)
    const afterError = created[created.length - 1]
    expect(afterError.terminated).toBe(false)
    expect(afterError.posted.map((p) => p.message.type)).toEqual(["warm"])
  })

  it("dispose terminates all workers and refuses later requests without spawning new ones", async () => {
    const { pool, created } = setup()
    const [h] = pool.poolOf(1)
    const inFlight = h.call({ id: pool.allocId(), type: "work", payload: "x" })
    const count = created.length
    pool.dispose()
    await expect(inFlight).rejects.toMatchObject({ name: "AbortError" })
    expect(pool.disposed).toBe(true)
    expect(created.every((w) => w.terminated)).toBe(true)
    expect(() => pool.poolOf(1)).toThrow("disposed")
    await expect(pool.withExportWorkers(async () => 1)).rejects.toThrow("disposed")
    expect(created).toHaveLength(count)
  })

  it("dispose also terminates the extra workers of an export in progress", async () => {
    const { pool, created } = setup()
    let extra: FakeWorker | undefined
    const running = pool.withExportWorkers(async (workers) => {
      const ws = workers(2)
      extra = created[created.length - 1]
      return Promise.all(ws.map((w) => w.call({ id: pool.allocId(), type: "work", payload: "slow" })))
    })
    pool.dispose()
    // At once, not only when the export's own cleanup runs after its promise settles.
    expect(extra?.terminated).toBe(true)
    expect(created.every((w) => w.terminated)).toBe(true)
    await expect(running).rejects.toMatchObject({ name: "AbortError" })
  })

  it("runs one export at a time: a second call while one runs is refused and leaves the first alone", async () => {
    const { pool, exporter } = setup()
    const kept = exporter()
    let id = 0
    const first = pool.withExportWorkers(async (workers) => {
      id = pool.allocId()
      return workers(1)[0].call({ id, type: "work", payload: "a" })
    })
    await expect(pool.withExportWorkers(async () => 1)).rejects.toThrow("one export at a time")
    kept.reply({ id, type: "ok", value: "a" })
    await expect(first).resolves.toMatchObject({ type: "ok", value: "a" })
    expect(kept.terminated).toBe(false)
    await expect(pool.withExportWorkers(async () => 2)).resolves.toBe(2)
  })
})
