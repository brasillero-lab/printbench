import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import { message, type Message } from "@/shared/message"
import type { JobTiming } from "@/shared/timing/trace"
import { WorkerPool, type WorkerFactory } from "@/shared/worker/pool"
import { WorkerFailure } from "./failure"
import { previewJobs, type Offset } from "./jobs"
import type { ExportTarget, PreviewTarget, WorkerMessage, WorkerRequest } from "./protocol"

const skadisWorker: WorkerFactory = () => new Worker(new URL("./skadis.worker.ts", import.meta.url), { type: "module" })

const WORKER_FAILED = message("skadis.errors.workerFailed")
const workerFailed = () => new WorkerFailure([WORKER_FAILED])
const disposed = () => new WorkerFailure([message("skadis.errors.disposed")])

export interface PreviewResult {
  /** The part, or each test piece of a series at its spot on the bed. */
  meshes: { mesh: MeshData; offset: Offset }[]
  board?: MeshData
  /** Over `meshes`; the board patch is not part of the model. */
  triangles: number
  warning?: Message
  /** One per job, page clock, with the worker's own timing. */
  timings: JobTiming[]
}

interface Waiting {
  target: PreviewTarget
  resolve: (r: PreviewResult | null) => void
  reject: (e: Error) => void
}

/** One preview in flight, its jobs on parallel workers; a newer request replaces the waiting one, which resolves to null unsent. Exports run on the kept export worker, so cancelling terminates it. */
export class SkadisClient {
  private readonly workers: WorkerPool<WorkerRequest, WorkerMessage, ExportProgress>
  private busy = false
  private waiting: Waiting | null = null
  private warmed = false

  constructor(options: { createWorker?: WorkerFactory; workers?: number } = {}) {
    this.workers = new WorkerPool<WorkerRequest, WorkerMessage, ExportProgress>({
      ...(options.workers ? { workers: options.workers } : {}),
      createWorker: options.createWorker ?? skadisWorker,
      protocol: {
        parseProgress: (m) => (m.type === "progress" ? m.progress : undefined),
        parseError: (m) => (m.type === "error" ? new WorkerFailure(m.messages.length ? m.messages : [WORKER_FAILED]) : null),
        transportError: workerFailed,
        disposedError: disposed,
        warmRequest: (id) => ({ id, type: "warm" }),
      },
    })
  }

  /**
   * Starts every preview worker with its kernel and the label font after the first preview, so they don't load
   * while it builds: a series then needn't wait for workers to start, nor a first test piece for the font.
   */
  private warmPreviewWorkers(): void {
    if (this.warmed || this.workers.disposed) return
    this.warmed = true
    for (const handle of this.workers.poolOf(this.workers.size)) handle.call({ id: this.workers.allocId(), type: "warm", font: true }).catch(() => {})
  }

  preview(target: PreviewTarget): Promise<PreviewResult | null> {
    if (this.workers.disposed) return Promise.reject(disposed())
    return new Promise((resolve, reject) => {
      this.waiting?.resolve(null)
      this.waiting = { target, resolve, reject }
      if (!this.busy) void this.drain()
    })
  }

  private async drain(): Promise<void> {
    this.busy = true
    try {
      while (this.waiting && !this.workers.disposed) {
        const job = this.waiting
        this.waiting = null
        try {
          job.resolve(await this.run(job.target))
        } catch (err) {
          job.reject(err instanceof Error ? err : workerFailed())
        }
        this.warmPreviewWorkers()
      }
    } finally {
      this.busy = false
    }
  }

  private async run(target: PreviewTarget): Promise<PreviewResult> {
    const planned = previewJobs(target)
    const handles = this.workers.poolOf(Math.min(planned.length, this.workers.size))
    const replies: { mesh: MeshData; warning?: Message }[] = new Array(planned.length)
    // One timing per worker: jobs sharing a worker run back to back, so their span is one step of the trace.
    const timings = await Promise.all(
      handles.map(async (handle, h) => {
        const postedAt = performance.now()
        let worker: JobTiming["worker"]
        for (let k = h; k < planned.length; k += handles.length) {
          const reply = await handle.call({ id: this.workers.allocId(), ...planned[k].job })
          if (reply.type !== "previewed") throw workerFailed()
          replies[k] = { mesh: reply.mesh, ...(reply.warning ? { warning: reply.warning } : {}) }
          if (reply.timing) worker = worker ? { ...worker, end: reply.timing.end } : reply.timing
        }
        const timing: JobTiming = { postedAt, receivedAt: performance.now(), ...(worker ? { worker } : {}) }
        return timing
      })
    )
    const meshes = replies.flatMap((r, k) => (planned[k].job.type === "board" ? [] : [{ mesh: r.mesh, offset: planned[k].offset }]))
    const board = replies.find((_, k) => planned[k].job.type === "board")?.mesh
    const warning = replies.find((r) => r.warning)?.warning
    return {
      meshes,
      ...(board ? { board } : {}),
      triangles: meshes.reduce((n, m) => n + m.mesh.indices.length / 3, 0),
      ...(warning ? { warning } : {}),
      timings,
    }
  }

  exportFile(
    target: ExportTarget,
    options: { signal?: AbortSignal; onProgress?: (p: ExportProgress) => void } = {}
  ): Promise<{ file: EncodedFile; triangles: number; warning?: Message }> {
    return this.workers.withExportWorkers(async (_workers, exporter) => {
      const reply = await exporter.call({ id: this.workers.allocId(), type: "export", target }, [], options.onProgress)
      if (reply.type !== "exported") throw workerFailed()
      return { file: reply.file, triangles: reply.triangles, ...(reply.warning ? { warning: reply.warning } : {}) }
    }, options.signal)
  }

  /** Restarts the preview workers; a running preview rejects as its workers stop. */
  resetPreviewPool(): void {
    this.waiting?.resolve(null)
    this.waiting = null
    this.workers.resetPool()
  }

  dispose(): void {
    this.waiting?.resolve(null)
    this.waiting = null
    this.workers.dispose()
  }
}
