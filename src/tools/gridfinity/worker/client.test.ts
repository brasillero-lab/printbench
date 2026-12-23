import { describe, expect, it } from "vitest"

import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { addEntry, emptySet } from "@/tools/gridfinity/core/project/set"
import { snapshotPart } from "@/tools/gridfinity/core/project/snapshot"
import { acceptPreview } from "@/shared/ui/previewSequence"
import { DEFAULT_BASEPLATE_BUILD } from "@/tools/gridfinity/core/baseplate"
import { errorText } from "@/tools/gridfinity/core/textTesting"
import { GeometryClient, type WorkerLike } from "./client"
import { BuildError, rawMessage } from "./failure"
import type { Failure, NamedMeshData, PartSpec, WorkerMessage, WorkerRequest } from "./protocol"

const tetra = () => ({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) })

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null
  onerror: WorkerLike["onerror"] = null
  onmessageerror: WorkerLike["onmessageerror"] = null
  requests: WorkerRequest[] = []
  posted: { message: WorkerRequest; transfer: Transferable[] }[] = []
  terminated = false

  postMessage(message: unknown, transfer: Transferable[] = []) {
    if (this.terminated) throw new Error("posted to a terminated worker")
    this.requests.push(message as WorkerRequest)
    this.posted.push({ message: message as WorkerRequest, transfer })
  }
  terminate() {
    this.terminated = true
  }
  /** Warm-ups excluded. */
  open(): WorkerRequest[] {
    return this.requests.filter((r) => r.type !== "warm")
  }
  reply(m: WorkerMessage) {
    this.onmessage?.({ data: m } as MessageEvent)
  }
  /** By default one small object per manifest entry; given parts take the manifest's identity (and role when they have none), in order. */
  finishBuild(parts?: NamedMeshData[], triangles = 0) {
    const req = this.open().shift()!
    this.requests.splice(this.requests.indexOf(req), 1)
    const expect = req.type === "build" ? (req.expect ?? []) : []
    const out = parts
      ? parts.map((p, i) => (expect[i] ? { ...p, key: p.key ?? expect[i].key, role: p.role ?? expect[i].role } : p))
      : expect.map(({ role, key }, i) => ({ key, name: `objeto ${i + 1}`, mesh: tetra(), ...(role === "body" ? {} : { role }) }))
    this.reply({ id: req.id, type: "built", ok: true, parts: out, stats: { triangles, volume: 0, ms: 1 } })
  }
  failOpen(message: string, extra: Partial<Failure> = {}) {
    const req = this.open()[0]
    this.requests.splice(this.requests.indexOf(req), 1)
    this.reply({ id: req.id, type: "error", failure: { operation: req.id, stage: "build", messages: [rawMessage(message)], retryable: true, ...extra } })
  }
  crash() {
    this.onerror?.({ message: "boom", preventDefault() {} } as ErrorEvent)
  }
}

function setup() {
  const workers: FakeWorker[] = []
  const client = new GeometryClient({
    workers: 4,
    createWorker: () => {
      const w = new FakeWorker()
      workers.push(w)
      return w
    },
  })
  // Created by the constructor: preview worker 0, then the kept export worker.
  return { client, workers, preview: () => workers[0], exporter: () => workers[1] }
}

const bin: PartSpec = { kind: "bin", params: DEFAULT_BIN }
const rejection = (p: Promise<unknown>): Promise<BuildError> =>
  p.then(
    () => {
      throw new Error("expected a rejection")
    },
    (e: BuildError) => e
  )
const tick = () => new Promise((r) => setTimeout(r, 0))

describe("geometry client lifecycle", () => {
  it("dispose with a preview running and one queued: both reject, no worker starts again", async () => {
    const { client, workers, preview } = setup()
    const running = client.build(bin, "preview")
    const queued = client.build(bin, "preview")
    await tick()
    expect(preview().open()).toHaveLength(1)
    const created = workers.length
    client.dispose()
    await expect(queued).rejects.toThrow("Cliente de geometria encerrado.")
    await expect(running).rejects.toThrow()
    await tick()
    expect(workers.length).toBe(created)
    expect(workers.every((w) => w.terminated)).toBe(true)
    await expect(client.build(bin, "preview")).rejects.toThrow("Cliente de geometria encerrado.")
    await expect(client.exportFile(bin, "3mf", DEFAULT_BED_AREA)).rejects.toThrow("Cliente de geometria encerrado.")
    expect(workers.length).toBe(created)
  })

  it("a preview worker that crashes rejects its request with the pt-BR message and is replaced", async () => {
    const { client, workers, preview } = setup()
    const first = client.build(bin, "preview")
    await tick()
    const dead = preview()
    dead.crash()
    const err = await rejection(first)
    expect(errorText(err)).toBe("O motor de geometria parou de responder. Tente de novo; se continuar, recarregue a página.")
    expect(errorText(err, "en")).toBe("The geometry kernel stopped responding. Try again; if it keeps happening, reload the page.")
    expect(dead.terminated).toBe(true)
    const next = client.build(bin, "preview")
    await tick()
    const fresh = workers[workers.length - 1]
    expect(fresh).not.toBe(dead)
    expect(fresh.open()).toHaveLength(1)
    fresh.finishBuild()
    await expect(next).resolves.toMatchObject({ ok: true })
  })

  it("an unreadable reply (messageerror) fails the same way, and a queued preview still runs", async () => {
    const { client, workers, preview } = setup()
    const first = client.build(bin, "preview")
    const queued = client.build(bin, "preview")
    await tick()
    preview().onmessageerror?.({ data: null } as MessageEvent)
    expect(errorText(await rejection(first))).toMatch(/^O motor de geometria parou de responder/)
    await tick()
    const fresh = workers[workers.length - 1]
    expect(fresh.open()).toHaveLength(1)
    fresh.finishBuild()
    await expect(queued).resolves.toMatchObject({ ok: true })
  })

  it("an export worker that crashes rejects the export (no endless progress) and the next export gets a new one", async () => {
    const { client, workers, exporter } = setup()
    const progress: unknown[] = []
    const exp = client.exportFile(bin, "3mf", DEFAULT_BED_AREA, { onProgress: (p) => progress.push(p) })
    await tick()
    const dead = exporter()
    expect(dead.open()).toHaveLength(1)
    dead.crash()
    expect(errorText(await rejection(exp))).toMatch(/^O motor de geometria parou de responder/)
    const before = workers.length
    const again = client.exportFile(bin, "stl", DEFAULT_BED_AREA)
    await tick()
    expect(workers.length).toBe(before)
    const fresh = workers[workers.length - 1]
    expect(fresh).not.toBe(dead)
    expect(fresh.requests.some((r) => r.type === "warm")).toBe(true)
    fresh.finishBuild()
    await tick()
    const enc = fresh.open().find((r) => r.type === "encode")!
    fresh.reply({ id: enc.id, type: "file", file: { data: new Uint8Array([1]), filename: "x.stl", mime: "model/stl" } })
    await expect(again).resolves.toMatchObject({ file: { filename: "x.stl" } })
  })
})

describe("preview throttling", () => {
  it("A running, B queued, C replaces B: B settles with null unsent, C runs after A, each reply resolves its own request", async () => {
    const { client, preview } = setup()
    const part = (cellsX: number): PartSpec => ({ kind: "bin", params: { ...DEFAULT_BIN, cellsX } })
    const a = client.build(part(1), "preview")
    await tick()
    const b = client.build(part(2), "preview")
    const c = client.build(part(3), "preview")
    // Settled within a tick, not left pending.
    await expect(Promise.race([b, tick().then(() => "pending")])).resolves.toBeNull()
    await tick()
    const w = preview()
    const sent = () => w.open().map((r) => (r.type === "build" && r.part.kind === "bin" ? r.part.params.cellsX : null))
    expect(sent()).toEqual([1])
    w.finishBuild(undefined, 111)
    await expect(a).resolves.toMatchObject({ ok: true, stats: { triangles: 111 } })
    await tick()
    expect(sent()).toEqual([3])
    w.finishBuild(undefined, 333)
    await expect(c).resolves.toMatchObject({ ok: true, stats: { triangles: 333 } })
    const [ra, rc] = [await a, await c]
    expect(rc!.id).toBeGreaterThan(ra!.id)
    expect(w.posted.filter((m) => m.message.type === "build").map((m) => (m.message.type === "build" && m.message.part.kind === "bin" ? m.message.part.params.cellsX : null))).toEqual([1, 3])
  })
})

describe("shared mesh buffers are transferred once", () => {
  /** Two copies of one mesh and one mesh of its own. */
  const meshes = () => {
    const shared = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }
    const own = { positions: new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]), indices: new Uint32Array([0, 1, 2]) }
    const parts: NamedMeshData[] = [
      { name: "a", mesh: shared },
      { name: "b", mesh: shared },
      { name: "c", mesh: own },
    ]
    return { parts, buffers: [shared.positions.buffer, shared.indices.buffer, own.positions.buffer, own.indices.buffer] }
  }
  /** By identity, not equal copies, each listed once. */
  const sameBuffers = (transfer: Transferable[], buffers: ArrayBufferLike[]) => {
    expect(transfer).toHaveLength(buffers.length)
    expect(new Set(transfer).size).toBe(transfer.length)
    for (const [i, b] of buffers.entries()) expect(transfer.some((t) => t === b), `buffer ${i} transferred itself`).toBe(true)
  }

  it("encode of a part export: each buffer once", async () => {
    const { client, exporter } = setup()
    const exp = client.exportFile({ kind: "bin", params: { ...DEFAULT_BIN, thumbscrew: true } }, "3mf", DEFAULT_BED_AREA)
    await tick()
    const { parts, buffers } = meshes()
    exporter().finishBuild(parts)
    await tick()
    const enc = exporter().posted.find((m) => m.message.type === "encode")!
    sameBuffers(enc.transfer, buffers)
    exporter().reply({ id: enc.message.id, type: "file", file: { data: new Uint8Array([1]), filename: "x.3mf", mime: "model/3mf" } })
    await expect(exp).resolves.toMatchObject({ file: { filename: "x.3mf" } })
  })

  it("encodeSet of a set export: each buffer once, across sources and copies", async () => {
    const { client, workers, exporter } = setup()
    let s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 1, thumbscrew: true } }))
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 1, heightUnits: 4, thumbscrew: true } }), 2)
    const exp = client.exportSet(s, "3mf", DEFAULT_BED_AREA)
    await tick()
    const { parts, buffers } = meshes()
    const busy = [exporter(), ...workers.slice(2)].filter((w) => w.open().some((r) => r.type === "build"))
    expect(busy).toHaveLength(2)
    busy[0].finishBuild(parts.slice(0, 2))
    busy[1].finishBuild(parts.slice(1))
    await tick()
    const enc = exporter().posted.find((m) => m.message.type === "encodeSet")!
    sameBuffers(enc.transfer, buffers)
    exporter().reply({ id: enc.message.id, type: "file", file: { data: new Uint8Array([1]), filename: "conjunto.3mf", mime: "model/3mf" } })
    await expect(exp).resolves.toMatchObject({ file: { filename: "conjunto.3mf" } })
  })
})

describe("set export on the export workers", () => {
  const set = (quantities: number[], params = (i: number) => ({ ...DEFAULT_BIN, cellsX: i + 1 })) => {
    let s = emptySet()
    quantities.forEach((q, i) => (s = addEntry(s, snapshotPart({ kind: "bin", params: params(i) }), q)))
    return s
  }
  const builds = (workers: FakeWorker[]) => workers.flatMap((w) => w.requests.filter((r) => r.type === "build"))

  it("builds each distinct part once on a queue over the pool, then encodes every copy on the kept worker", async () => {
    const { client, workers, exporter } = setup()
    // 5 distinct bins (quantities 3, 1, 1, 1, 2) and the first one again: 5 builds for 6 entries.
    let s = set([3, 1, 1, 1, 2])
    s = addEntry(s, s.entries[0].part, 4)
    const progress: unknown[] = []
    const exp = client.exportSet(s, "3mf", DEFAULT_BED_AREA, { onProgress: (p) => progress.push(p) })
    await tick()
    // The kept export worker and 3 fresh.
    const exportWorkers = [exporter(), ...workers.slice(2)]
    expect(exportWorkers).toHaveLength(4)
    expect(exportWorkers.map((w) => w.open().length)).toEqual([1, 1, 1, 1])
    workers[3].finishBuild()
    await tick()
    expect(workers[3].open()).toHaveLength(1)
    for (let i = 0; i < 3; i++) {
      for (const w of exportWorkers) if (w.open().some((r) => r.type === "build")) w.finishBuild()
      await tick()
    }
    expect(builds(workers)).toHaveLength(0)
    const enc = exporter().open().find((r) => r.type === "encodeSet")!
    expect(enc).toBeDefined()
    if (enc.type !== "encodeSet") throw new Error("expected encodeSet")
    // 3 + 1 + 1 + 1 + 2 + 4 copies.
    expect(enc.input.instances).toHaveLength(12)
    expect(enc.input.sources).toHaveLength(5)
    expect(new Set(enc.input.instances.map((i) => i.name)).size).toBe(12)
    exporter().reply({ id: enc.id, type: "file", file: { data: new Uint8Array([1]), filename: "conjunto.3mf", mime: "model/3mf" } })
    await expect(exp).resolves.toMatchObject({ file: { filename: "conjunto.3mf" } })
    expect(progress[0]).toEqual({ phase: "build", done: 0, total: 5 })
    expect(progress.at(-1)).toEqual({ phase: "encode" })
    expect(workers.slice(2).every((w) => w.terminated)).toBe(true)
  })

  it("Cancelar mid-set terminates every export worker, rejects with AbortError and encodes nothing", async () => {
    const { client, workers, exporter } = setup()
    const abort = new AbortController()
    const exp = client.exportSet(set([2, 1, 1, 1, 1, 1]), "beds", DEFAULT_BED_AREA, { signal: abort.signal })
    await tick()
    const kept = exporter()
    const exportWorkers = [kept, ...workers.slice(2)]
    exportWorkers[0].finishBuild()
    exportWorkers[1].finishBuild()
    await tick()
    abort.abort()
    await expect(exp).rejects.toMatchObject({ name: "AbortError" })
    expect(exportWorkers.every((w) => w.terminated)).toBe(true)
    expect(workers.some((w) => w.requests.some((r) => r.type === "encodeSet"))).toBe(false)
    await tick()
    const fresh = workers[workers.length - 1]
    expect(fresh.terminated).toBe(false)
    expect(fresh.requests.map((r) => r.type)).toEqual(["warm"])
    expect(workers[0].terminated).toBe(false)
  })

  it("an entry with invalid parameters fails before any build, naming it", async () => {
    const { client, workers } = setup()
    const s = set([1, 1], (i) => ({ ...DEFAULT_BIN, cellsX: i === 1 ? 0 : 2 }))
    expect(errorText(await rejection(client.exportSet(s, "3mf", DEFAULT_BED_AREA)))).toMatch(/^“Caixa 0×1×3”: /)
    expect(builds(workers)).toHaveLength(0)
    expect(errorText(await rejection(client.exportSet(emptySet(), "3mf", DEFAULT_BED_AREA)))).toBe("O conjunto está vazio.")
  })

  it("a failed build in an extra worker: every export worker stops, the error names the entry, a retry runs on a fresh worker", async () => {
    const { client, workers, exporter } = setup()
    let s = emptySet()
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 3 } }, { name: "Gaveta A" }))
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 2 } }, { name: "Gaveta B" }))
    const exp = client.exportSet(s, "3mf", DEFAULT_BED_AREA)
    await tick()
    const kept = exporter()
    const extra = workers[2]
    extra.failOpen("falhou")
    expect(errorText(await rejection(exp))).toBe("“Gaveta B”: falhou")
    await expect(exp).rejects.toMatchObject({ failure: { kind: "set", entry: "Gaveta B", stage: "build" } })
    expect(kept.terminated).toBe(true)
    expect(extra.terminated).toBe(true)
    const fresh = workers[workers.length - 1]
    expect(fresh.requests.map((r) => r.type)).toEqual(["warm"])
    // Not queued behind the old build.
    const retry = client.exportSet(s, "3mf", DEFAULT_BED_AREA)
    await tick()
    expect(fresh.open().filter((r) => r.type === "build")).toHaveLength(1)
    client.dispose()
    await expect(retry).rejects.toThrow()
  })

  it("a cancelled set export stays an AbortError (no entry prefix)", async () => {
    const { client } = setup()
    const abort = new AbortController()
    const exp = client.exportSet(set([1, 1]), "3mf", DEFAULT_BED_AREA, { signal: abort.signal })
    await tick()
    abort.abort()
    const err = await exp.catch((e: Error) => e)
    expect(err).toMatchObject({ name: "AbortError", message: "gridfinity.worker.cancelled" })
  })

  it("a failed build stops the queue: no new jobs start, the export rejects", async () => {
    const { client, workers, exporter } = setup()
    const exp = client.exportSet(set([1, 1, 1, 1, 1, 1]), "3mf", DEFAULT_BED_AREA)
    await tick()
    const w = exporter()
    w.failOpen("falhou")
    expect(errorText(await rejection(exp))).toMatch(/: falhou$/)
    await tick()
    expect(workers.flatMap((x) => x.posted.filter((m) => m.message.type === "build"))).toHaveLength(4)
  })
})

describe("typed failures, revisions and recovery (P1a)", () => {
  const split: PartSpec = { kind: "baseplate", params: { ...DEFAULT_BASEPLATE_BUILD, cellsX: 6, cellsY: 2, splitMode: "manual", cutsX: [2, 4], joinMethod: "clip" } }

  it("a preview carries its revision both ways: the request, the result and a failure", async () => {
    const { client, preview } = setup()
    const ok = client.build(bin, "preview", 7)
    await tick()
    const req = preview().open()[0]
    expect(req).toMatchObject({ type: "build", revision: 7 })
    preview().finishBuild()
    await expect(ok).resolves.toMatchObject({ ok: true, revision: 7 })
    const bad = client.build(bin, "preview", 8)
    await tick()
    preview().failOpen("Não foi possível gerar “Caixa”: o sólido ficou vazio.", { stage: "solid", rule: "worker.solid.empty", role: "body", retryable: false })
    const err = await rejection(bad)
    expect(err).toBeInstanceOf(BuildError)
    expect(err.failure).toMatchObject({ kind: "preview", revision: 8, stage: "solid", rule: "worker.solid.empty", role: "body", retryable: false })
  })

  it("late replies: a success or an error for an older revision does not count for the current one (acceptPreview)", async () => {
    const { client, preview } = setup()
    // 2 is sent after 1; 3 replaces 2 in the queue.
    const r1 = client.build(bin, "preview", 1)
    await tick()
    const r2 = client.build(bin, "preview", 2)
    const r3 = client.build(bin, "preview", 3)
    await expect(r2).resolves.toBeNull()
    preview().failOpen("falhou")
    const late = (await rejection(r1)).failure
    expect(late.revision).toBe(1)
    expect(acceptPreview({ revision: late.revision!, ok: false }, { shown: 0, current: 3 })).toBe(false)
    await tick()
    preview().finishBuild()
    const res = await r3
    expect(res!.revision).toBe(3)
    expect(acceptPreview({ revision: res!.revision!, ok: true }, { shown: 0, current: 3 })).toBe(true)
    expect(acceptPreview({ revision: 1, ok: true }, { shown: 3, current: 3 })).toBe(false)
    expect(acceptPreview({ revision: 2, ok: true }, { shown: 1, current: 3 })).toBe(false)
    expect(acceptPreview({ revision: 2, ok: true }, { shown: 1, current: 3, dragging: true })).toBe(true)
    expect(acceptPreview({ revision: 2, ok: false }, { shown: 1, current: 3, dragging: true })).toBe(false)
  })

  it("a preview-only failure, then the export of the same revision runs its own checks and delivers", async () => {
    const { client, preview, exporter } = setup()
    const p = client.build(bin, "preview", 5)
    await tick()
    preview().failOpen("falhou na prévia", { stage: "build", retryable: true })
    await expect(p).rejects.toMatchObject({ failure: { kind: "preview", revision: 5 } })
    const exp = client.exportFile(bin, "3mf", DEFAULT_BED_AREA, { revision: 5 })
    await tick()
    expect(exporter().open().map((r) => r.type)).toEqual(["build"])
    exporter().finishBuild()
    await tick()
    const enc = exporter().open().find((r) => r.type === "encode")!
    exporter().reply({ id: enc.id, type: "file", file: { data: new Uint8Array([1]), filename: "caixa.3mf", mime: "model/3mf" } })
    await expect(exp).resolves.toMatchObject({ file: { filename: "caixa.3mf" } })
  })

  it("a transient failure (the worker dies) is retryable; Tentar novamente replaces the workers and the same revision builds", async () => {
    const { client, workers, preview } = setup()
    const first = client.build(bin, "preview", 4)
    await tick()
    preview().crash()
    const err = await rejection(first)
    expect(err.failure).toMatchObject({ stage: "transport", retryable: true, kind: "preview", revision: 4 })
    // The pool already has a replacement; the retry gets another fresh one anyway (a new kernel).
    const replacement = workers.at(-1)!
    expect(replacement).not.toBe(preview())
    expect(replacement.terminated).toBe(false)
    client.resetPreviewWorkers()
    expect(replacement.terminated).toBe(true)
    const fresh = workers.at(-1)!
    expect(fresh).not.toBe(replacement)
    const again = client.build(bin, "preview", 4)
    await tick()
    expect(fresh.open()).toHaveLength(1)
    fresh.finishBuild()
    await expect(again).resolves.toMatchObject({ ok: true, revision: 4 })
  })

  it("a reply without an id (null, or an object with no id) fails the calls in flight and replaces the worker", async () => {
    for (const bad of [null, {}, { type: "built" }]) {
      const { client, workers, preview } = setup()
      const p = client.build(bin, "preview", 1)
      await tick()
      const dead = preview()
      dead.onmessage?.({ data: bad } as MessageEvent)
      const err = await rejection(p)
      expect(err.failure).toMatchObject({ stage: "transport", retryable: true })
      expect(dead.terminated).toBe(true)
      const again = client.build(bin, "preview", 2)
      await tick()
      const fresh = workers.at(-1)!
      expect(fresh).not.toBe(dead)
      fresh.finishBuild()
      await expect(again).resolves.toMatchObject({ ok: true, revision: 2 })
    }
  })

  it("set and kit exports carry their revision on failure", async () => {
    const { client, exporter } = setup()
    const s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: DEFAULT_BIN }))
    const exp = client.exportSet(s, "3mf", DEFAULT_BED_AREA, { revision: 12 })
    await tick()
    exporter().failOpen("falhou")
    expect((await rejection(exp)).failure).toMatchObject({ kind: "set", revision: 12 })
    const empty = await rejection(client.exportSet(emptySet(), "3mf", DEFAULT_BED_AREA, { revision: 13 }))
    expect(empty.failure).toMatchObject({ kind: "set", revision: 13, stage: "input" })
  })

  it("a reply of the wrong shape is a transport failure, retryable", async () => {
    const { client, preview } = setup()
    const p = client.build(bin, "preview", 1)
    await tick()
    const req = preview().open()[0]
    preview().reply({ id: req.id, type: "ready" })
    await expect(p).rejects.toMatchObject({ failure: { stage: "transport", retryable: true } })
  })

  it("a split export whose share comes back short: nothing is encoded, the export rejects with the manifest failure", async () => {
    const { client, workers, exporter } = setup()
    const exp = client.exportFile(split, "beds", DEFAULT_BED_AREA)
    await tick()
    const busy = [exporter(), ...workers.slice(2)].filter((w) => w.open().some((r) => r.type === "build"))
    expect(busy.length).toBeGreaterThan(1)
    for (const w of busy.slice(0, -1)) w.finishBuild()
    const last = busy.at(-1)!
    const req = last.open()[0]
    const planned = req.type === "build" ? req.expect! : []
    last.finishBuild(planned.slice(1).map(({ role, key }, i) => ({ key, name: `o${i}`, mesh: tetra(), role })))
    const err = await rejection(exp)
    expect(err.failure).toMatchObject({ stage: "manifest", kind: "export" })
    expect(workers.some((w) => w.posted.some((m) => m.message.type === "encode"))).toBe(false)
  })

  it("an error in one set entry: the whole set fails naming the entry, nothing is encoded", async () => {
    const { client, workers, exporter } = setup()
    let s = emptySet()
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 3 } }, { name: "Gaveta A" }))
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 2, vaseMode: true } }, { name: "Vaso B" }))
    const exp = client.exportSet(s, "3mf", DEFAULT_BED_AREA)
    await tick()
    exporter().finishBuild()
    const extra = workers[2]
    extra.failOpen("Não foi possível gerar “Caixa — corpo (modo vaso)”: o sólido ficou vazio.", { stage: "solid", role: "body", retryable: false })
    const err = await rejection(exp)
    expect(err.failure).toMatchObject({ kind: "set", entry: "Vaso B", stage: "solid", role: "body", retryable: false })
    expect(errorText(err)).toMatch(/^“Vaso B”: Não foi possível gerar/)
    expect(workers.some((w) => w.posted.some((m) => m.message.type === "encodeSet"))).toBe(false)
  })

  it("the encoder's own failure (an empty file reply) rejects: no file is handed over", async () => {
    const { client, exporter } = setup()
    const exp = client.exportFile(bin, "3mf", DEFAULT_BED_AREA)
    await tick()
    exporter().finishBuild()
    await tick()
    const enc = exporter().open().find((r) => r.type === "encode")!
    exporter().reply({ id: enc.id, type: "file", file: { data: new Uint8Array(), filename: "x.3mf", mime: "model/3mf" } })
    await expect(exp).rejects.toMatchObject({ failure: { stage: "transport" } })
  })
})

describe("a part over the computation budget", () => {
  it("rejects as a non-retryable input failure before any job is planned or posted, preview and export", async () => {
    const { client, workers } = setup()
    // Warm-ups the constructor posts.
    const before = workers.flatMap((w) => w.posted).length
    const huge: PartSpec = { kind: "bin", params: { ...DEFAULT_BIN, cellsX: 300, vaseMode: true } }
    const preview = await rejection(client.build(huge, "preview", 7))
    expect(preview.failure).toMatchObject({ stage: "input", rule: "worker.input.structure", retryable: false, revision: 7 })
    expect(errorText(preview)).toMatch(/excede a capacidade de cálculo/)
    const exported = await rejection(client.exportFile(huge, "3mf", { bedWidth: 260, bedDepth: 260 }))
    expect(exported.failure).toMatchObject({ stage: "input", retryable: false })
    await tick()
    expect(workers.flatMap((w) => w.posted).slice(before).map((m) => m.message.type).filter((t) => t !== "warm")).toEqual([])
    client.dispose()
  })
})
