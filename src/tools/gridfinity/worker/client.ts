import type { JobTiming } from "@/shared/timing/trace"
import { WorkerPool, type WorkerFactory, type WorkerHandle, type WorkerLike } from "@/shared/worker/pool"
import type { PartSet } from "@/tools/gridfinity/core/project/set"
import { CLIP_COUPON_TITLE } from "@/tools/gridfinity/core/clipCoupon"
import type { BedArea } from "@/shared/bed/bedArea"
import { formatNumber } from "@/shared/format"
import { message } from "@/shared/message"
import type { MessageList } from "@/tools/gridfinity/core/errors"
import { MessageError } from "@/shared/errors"
import { placedExtent, type EncodedFile, type ExportFormat } from "./encode"
import { gatherParts, objectManifest, planJobs } from "./jobs"
import { BuildError, WORKER_FAILED, entryMessages, failureOf, toFailure, transportFailure } from "./failure"
import { gatherSet, planSetExport, setEncodeInput, type SetEncodeInput, type SetExportFormat } from "./sets"
import type {
  BuildJob,
  BuildSuccess,
  ExportNaming,
  ExportProgress,
  Failure,
  NamedMeshData,
  OperationKind,
  PartSpec,
  Quality,
  Revision,
  WorkerMessage,
  WorkerRequest,
} from "./protocol"

type Success = BuildSuccess

export const CLIP_COUPON_NAMING: ExportNaming = { base: "kit-calibracao-clipe", title: CLIP_COUPON_TITLE }

// Its message is a key: an AbortError is never shown.
const aborted = () => new DOMException("gridfinity.worker.cancelled", "AbortError")

export { WORKER_FAILED }
/** The message of the error a disposed client rejects with. */
export const CLIENT_DISPOSED = "gridfinity.worker.disposed"
const disposed = () => new MessageError(message(CLIENT_DISPOSED))

/** One list; `distinct` drops a list equal to an earlier one (shares of a split plate repeat their warnings). */
function joinWarnings(lists: (MessageList | undefined)[], distinct = false): MessageList {
  const seen = new Set<string>()
  return lists.flatMap((l) => {
    if (!l?.length) return []
    const id = JSON.stringify(l)
    if (distinct && seen.has(id)) return []
    seen.add(id)
    return l
  })
}

export type { WorkerFactory, WorkerLike }

const geometryWorker: WorkerFactory = () => new Worker(new URL("./geometry.worker.ts", import.meta.url), { type: "module" })

type GeometryHandle = WorkerHandle<WorkerRequest, WorkerMessage, [number, number]>

function buildOn(
  handle: GeometryHandle,
  id: number,
  job: BuildJob,
  onProgress?: (done: number, total: number) => void,
  revision?: Revision
): Promise<BuildSuccess> {
  const postedAt = performance.now()
  return handle
    .call(
      { type: "build", id, ...job, ...(revision !== undefined ? { revision } : {}) },
      [],
      onProgress ? ([done, total]) => onProgress(done, total) : undefined
    )
    .then((m) => {
      if (m.type !== "built" || !Array.isArray(m.parts) || !m.stats) throw new BuildError(transportFailure(id))
      const job: JobTiming = { postedAt, receivedAt: performance.now(), ...(m.timing ? { worker: m.timing } : {}) }
      return { id, ok: true, parts: m.parts, stats: m.stats, ...(m.warning ? { warning: m.warning } : {}), jobs: [job] }
    })
}

async function encodeOn(
  handle: GeometryHandle,
  id: number,
  part: PartSpec,
  parts: NamedMeshData[],
  format: ExportFormat,
  bed: [number, number],
  naming?: ExportNaming,
  expected?: string[]
): Promise<{ file: EncodedFile; warning?: MessageList }> {
  const transfer = [...new Set(parts.flatMap((p) => [p.mesh.positions.buffer, p.mesh.indices.buffer]))]
  const m = await handle.call({ type: "encode", id, part, parts, format, bed, ...(naming ? { naming } : {}), ...(expected ? { expected } : {}) }, transfer)
  if (m.type !== "file" || !(m.file?.data instanceof Uint8Array) || !m.file.data.length) throw new BuildError(transportFailure(id))
  return { file: m.file, ...(m.warning ? { warning: m.warning } : {}) }
}

async function encodeSetOn(handle: GeometryHandle, id: number, input: SetEncodeInput): Promise<{ file: EncodedFile; warning?: MessageList }> {
  // Copies share meshes: each buffer is transferred once.
  const transfer = [...new Set(input.sources.flatMap((s) => s.objects.flatMap((p) => [p.mesh.positions.buffer, p.mesh.indices.buffer])))]
  const m = await handle.call({ type: "encodeSet", id, input }, transfer)
  if (m.type !== "file" || !(m.file?.data instanceof Uint8Array) || !m.file.data.length) throw new BuildError(transportFailure(id))
  return { file: m.file, ...(m.warning ? { warning: m.warning } : {}) }
}

interface Waiter {
  resolve: (r: Success | null) => void
  reject: (e: Error) => void
}

/** Previews are throttled to one in flight: only the newest waiting request is sent, older ones resolve to null; the in-flight one still lands, so a drag shows intermediate results. Exports run on their own workers, which also encode, so cancelling terminates them. */
export class GeometryClient {
  private readonly workers: WorkerPool<WorkerRequest, WorkerMessage, [number, number]>
  private previewBusy = false
  private queued: { id: number; part: PartSpec; revision?: Revision; waiter: Waiter } | null = null

  constructor(options: { workers?: number; createWorker?: WorkerFactory } = {}) {
    this.workers = new WorkerPool<WorkerRequest, WorkerMessage, [number, number]>({
      workers: options.workers,
      createWorker: options.createWorker ?? geometryWorker,
      protocol: {
        parseProgress: (m) => (m.type === "progress" ? [m.done, m.total] : undefined),
        parseError: (m, id) => {
          if (m.type !== "error") return null
          const failure: Failure =
            m.failure && Array.isArray(m.failure.messages) ? { ...m.failure, operation: id } : transportFailure(id)
          return new BuildError(failure)
        },
        transportError: (id) => new BuildError(transportFailure(id)),
        abortError: aborted,
        disposedError: disposed,
        warmRequest: (id) => ({ type: "warm", id }),
      },
    })
  }

  private async run(
    id: number,
    part: PartSpec,
    quality: Quality,
    workers: (n: number) => GeometryHandle[],
    onProgress?: (done: number, total: number) => void,
    tag: { kind: OperationKind; revision?: Revision } = { kind: quality }
  ): Promise<Success> {
    const started = performance.now()
    try {
      const { jobs, slots } = planJobs(part, quality, this.workers.size)
      const handles = workers(jobs.length)
      const progress = jobs.map(() => ({ done: 0, total: 0 }))
      const results = await Promise.all(
        jobs.map((job, k) =>
          buildOn(
            handles[k],
            this.workers.allocId(),
            job,
            (done, total) => {
              progress[k] = { done, total }
              onProgress?.(
                progress.reduce((n, x) => n + x.done, 0),
                progress.reduce((n, x) => n + x.total, 0)
              )
            },
            tag.revision
          )
        )
      )
      const parts = gatherParts(
        part,
        quality,
        slots,
        results.map((r) => r.parts),
        jobs
      )
      const warning = joinWarnings(results.map((r) => r.warning), true)
      return {
        id,
        ...(tag.revision !== undefined ? { revision: tag.revision } : {}),
        ok: true,
        parts,
        ...(warning.length ? { warning } : {}),
        jobs: results.flatMap((r) => r.jobs ?? []),
        stats: {
          triangles: results.reduce((n, r) => n + r.stats.triangles, 0),
          volume: results.reduce((n, r) => n + r.stats.volume, 0),
          ms: performance.now() - started,
          ...(results.some((r) => r.stats.plate)
            ? {
                plate: {
                  volume: results.reduce((n, r) => n + (r.stats.plate?.volume ?? 0), 0),
                  saved: results.reduce((n, r) => n + (r.stats.plate?.saved ?? 0), 0),
                },
              }
            : {}),
        },
      }
    } catch (e) {
      throw tagged(e, id, tag)
    }
  }

  private sendQueued() {
    if (!this.queued || this.workers.disposed) return
    const { id, part, revision, waiter } = this.queued
    this.queued = null
    this.previewBusy = true
    this.run(id, part, "preview", (n) => this.workers.poolOf(n), undefined, { kind: "preview", revision })
      .then(waiter.resolve, waiter.reject)
      .finally(() => {
        this.previewBusy = false
        this.sendQueued()
      })
  }

  build(part: PartSpec, quality: Quality = "preview", revision?: Revision): Promise<Success | null> {
    const id = this.workers.allocId()
    if (this.workers.disposed) return Promise.reject(disposed())
    if (quality === "export") return this.workers.withExportWorkers((workers) => this.run(id, part, "export", workers, undefined, { kind: "export", revision }))
    return new Promise((resolve, reject) => {
      if (this.queued) this.queued.waiter.resolve(null)
      this.queued = { id, part, revision, waiter: { resolve, reject } }
      if (!this.previewBusy) this.sendQueued()
    })
  }

  /** Fresh preview workers, so a retry runs on a new kernel; a preview in flight rejects with an AbortError. */
  resetPreviewWorkers(): void {
    this.workers.resetPool()
  }

  exportFile(
    part: PartSpec,
    format: ExportFormat,
    bedArea: BedArea,
    options: { onProgress?: (p: ExportProgress) => void; signal?: AbortSignal; revision?: Revision } = {}
  ): Promise<{ file: EncodedFile; warning?: MessageList; stats: BuildSuccess["stats"] }> {
    const { onProgress, signal } = options
    const bed: [number, number] = [bedArea.bedWidth, bedArea.bedDepth]
    const id = this.workers.allocId()
    return this.workers.withExportWorkers(async (workers, exporter) => {
      const built = await this.run(id, part, "export", workers, (done, total) => onProgress?.({ phase: "build", done, total }), { kind: "export", revision: options.revision })
      onProgress?.({ phase: "encode" })
      const expected = objectManifest({ part, quality: "export" }).map((e) => e.key)
      const encoded = await encodeOn(exporter, this.workers.allocId(), part, built.parts, format, bed, undefined, expected).catch((e) => {
        throw tagged(e, id, { kind: "export", revision: options.revision })
      })
      const warning = joinWarnings([built.warning, encoded.warning])
      return { file: encoded.file, stats: built.stats, ...(warning.length ? { warning } : {}) }
    }, signal)
  }

  exportClipCoupon(
    part: PartSpec,
    options: { onProgress?: (p: ExportProgress) => void; signal?: AbortSignal; revision?: Revision } = {}
  ): Promise<{ file: EncodedFile; warning?: MessageList; stats: BuildSuccess["stats"] }> {
    const { onProgress, signal } = options
    if (part.kind !== "baseplate") return Promise.reject(new MessageError(message("gridfinity.worker.couponNeedsBaseplate")))
    const bed: [number, number] = [part.params.bedWidth, part.params.bedDepth]
    const id = this.workers.allocId()
    return this.workers.withExportWorkers(async (_, exporter) => {
      try {
        const job: BuildJob = { part, quality: "export", variant: "clipCoupon" }
        const expect = objectManifest(job)
        const built = await buildOn(exporter, this.workers.allocId(), { ...job, expect }, (done, total) => onProgress?.({ phase: "build", done, total }))
        const parts = gatherParts(part, "export", [], [built.parts], [{ ...job, expect }])
        onProgress?.({ phase: "encode" })
        const beds = new Set(parts.map((p) => p.bed?.bed ?? 0)).size
        // A kit object larger than the bed can't go in "Um 3MF por mesa": the single 3MF, with the warning.
        const tooBig = parts.filter((p) => {
          const e = placedExtent(p.mesh, p.bed?.transform ?? p.transform)
          return e.x1 - e.x0 > bed[0] + 1e-3 || e.y1 - e.y0 > bed[1] + 1e-3
        })
        const zip = beds > 1 && !tooBig.length
        const encoded = await encodeOn(exporter, this.workers.allocId(), part, parts, zip ? "beds" : "3mf", bed, CLIP_COUPON_NAMING, expect.map((e) => e.key))
        const warning = [
          ...(built.warning ?? []),
          ...(encoded.warning ?? []),
          ...(zip ? [message("gridfinity.worker.coupon.perBed", { count: String(beds) })] : []),
          ...(tooBig.length ? [message("gridfinity.worker.coupon.tooBig", { w: formatNumber(bed[0]), d: formatNumber(bed[1]) })] : []),
        ]
        return { file: encoded.file, stats: built.stats, ...(warning.length ? { warning } : {}) }
      } catch (e) {
        throw tagged(e, id, { kind: "coupon", revision: options.revision })
      }
    }, signal)
  }

  /** Each distinct part is built once, heaviest jobs first; copies are instances of the same meshes. Progress counts the distinct objects built. */
  exportSet(
    set: PartSet,
    format: SetExportFormat,
    bedArea: BedArea,
    options: { onProgress?: (p: ExportProgress) => void; signal?: AbortSignal; revision?: Revision } = {}
  ): Promise<{ file: EncodedFile; warning?: MessageList; stats: BuildSuccess["stats"] }> {
    const { onProgress, signal } = options
    const id = this.workers.allocId()
    const fail = (messages: MessageList): never => {
      throw new BuildError({ operation: id, kind: "set", stage: "input", rule: "project.set", messages, retryable: false })
    }
    return this.runSet(set, format, bedArea, id, fail, onProgress, signal).catch((e: unknown) => {
      throw tagged(e, id, { kind: "set", revision: options.revision })
    })
  }

  private runSet(
    set: PartSet,
    format: SetExportFormat,
    bedArea: BedArea,
    id: number,
    fail: (messages: MessageList) => never,
    onProgress?: (p: ExportProgress) => void,
    signal?: AbortSignal
  ): Promise<{ file: EncodedFile; warning?: MessageList; stats: BuildSuccess["stats"] }> {
    return this.workers.withExportWorkers(async (workers, exporter) => {
      const started = performance.now()
      if (!set.entries.length) fail([message("gridfinity.worker.set.empty")])
      const plan = planSetExport(set, bedArea, this.workers.size)
      if (plan.errors.length) fail(plan.errors)
      const handles = workers(Math.min(this.workers.size, plan.jobs.length))
      const results: NamedMeshData[][] = []
      const done = plan.jobs.map(() => 0)
      const report = () => onProgress?.({ phase: "build", done: done.reduce((a, b) => a + b, 0), total: plan.objects })
      let next = 0
      let failed = false
      let triangles = 0
      let volume = 0
      let warning: MessageList | undefined
      report()
      // Each worker takes the next job when free; after a failure none does.
      await Promise.all(
        handles.map(async (h) => {
          while (!failed && next < plan.jobs.length) {
            const k = next++
            const { source, share } = plan.jobs[k]
            try {
              const r = await buildOn(h, this.workers.allocId(), plan.distinct[source].jobs[share], (d) => {
                done[k] = d
                report()
              })
              results[k] = r.parts
              triangles += r.stats.triangles
              volume += r.stats.volume
              warning ??= r.warning
            } catch (e) {
              failed = true
              if ((e as Error).name === "AbortError") throw e
              const label = plan.distinct[source].label
              const f = failureOf(e, id)
              throw new BuildError({ ...f, operation: id, kind: "set", entry: label, messages: entryMessages(label, f.messages) })
            }
          }
        })
      )
      const built = (() => {
        try {
          return gatherSet(plan, results)
        } catch (e) {
          throw tagged(e, id, { kind: "set" })
        }
      })()
      onProgress?.({ phase: "encode" })
      const out = await encodeSetOn(exporter, this.workers.allocId(), setEncodeInput(plan, bedArea, built, format)).catch((e) => {
        throw tagged(e, id, { kind: "set" })
      })
      const warn = joinWarnings([warning, out.warning])
      return { file: out.file, ...(warn.length ? { warning: warn } : {}), stats: { triangles, volume, ms: performance.now() - started } }
    }, signal)
  }

  dispose() {
    const queued = this.queued
    this.queued = null
    queued?.waiter.reject(disposed())
    this.workers.dispose()
  }
}

function tagged(e: unknown, id: number, tag: { kind: OperationKind; revision?: Revision }): unknown {
  if ((e as Error)?.name === "AbortError" || (e as Error)?.message === CLIENT_DISPOSED) return e
  // A refusal raised on this side (gate or budget) stays an "input" failure; anything else is a retryable build failure.
  const f: Failure = toFailure(e, { operation: id, stage: "build" })
  return new BuildError({ ...f, operation: id, kind: f.kind ?? tag.kind, ...(tag.revision !== undefined ? { revision: tag.revision } : {}) })
}

let shared: GeometryClient | undefined

/** Page-lifetime workers: tying them to an effect would terminate them mid-request under StrictMode's double mount. */
export function getGeometryClient(): GeometryClient {
  shared ??= new GeometryClient()
  return shared
}
