import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { JobTiming } from "@/shared/timing/trace"
import { WorkerPool, type WorkerFactory } from "@/shared/worker/pool"
import { previewItems, previewJobs } from "./jobs"
import type { ExportTarget, PreviewItem, PreviewTarget, WorkerMessage, WorkerRequest } from "./protocol"

const openGridWorker: WorkerFactory = () => new Worker(new URL("./opengrid.worker.ts", import.meta.url), { type: "module" })

const WORKER_FAILED = "O motor de geometria foi interrompido. Tente novamente."
const DISPOSED = "Cliente de geometria encerrado."

/** One mesh per job (a board's strips, or a part's distinct pieces), placed by `items`. */
export interface PreviewResult {
  meshes: MeshData[]
  items: PreviewItem[]
  /** Over every placed item. */
  triangles: number
  warning?: string
  /** One per job, page clock, with the worker's own timing. */
  timings: JobTiming[]
}

interface Queued {
  target: PreviewTarget
  bed?: [number, number]
  resolve: (r: PreviewResult | null) => void
  reject: (e: Error) => void
}

/** Previews are latest-wins: one in flight (its regions on parallel workers), a newer request replaces the waiting one (which resolves to null unsent). */
export class OpenGridClient {
  private readonly workers: WorkerPool<WorkerRequest, WorkerMessage, ExportProgress>
  private busy = false
  private queued: Queued | null = null

  constructor(options: { createWorker?: WorkerFactory; workers?: number } = {}) {
    this.workers = new WorkerPool<WorkerRequest, WorkerMessage, ExportProgress>({
      ...(options.workers ? { workers: options.workers } : {}),
      createWorker: options.createWorker ?? openGridWorker,
      protocol: {
        parseProgress: (m) => (m.type === "progress" ? m.progress : undefined),
        parseError: (m) => (m.type === "error" ? new Error(m.message || WORKER_FAILED) : null),
        transportError: () => new Error(WORKER_FAILED),
        abortError: () => new DOMException("Exportação cancelada.", "AbortError"),
        disposedError: () => new Error(DISPOSED),
        warmRequest: (id) => ({ id, type: "warm" }),
      },
    })
  }

  preview(target: PreviewTarget, bed?: [number, number]): Promise<PreviewResult | null> {
    if (this.workers.disposed) return Promise.reject(new Error(DISPOSED))
    return new Promise((resolve, reject) => {
      const item = { target, bed, resolve, reject }
      if (this.busy) {
        this.queued?.resolve(null)
        this.queued = item
        return
      }
      void this.run(item)
    })
  }

  private async run(first: Queued): Promise<void> {
    this.busy = true
    let current: Queued | null = first
    try {
      while (current) {
        const job: Queued = current
        current = null
        try {
          const target = job.target
          const jobs = previewJobs(target, this.workers.size, job.bed)
          const handles = this.workers.poolOf(Math.min(jobs.length, this.workers.size))
          const replies: { mesh: MeshData; warning?: string; timing: JobTiming }[] = new Array(jobs.length)
          let next = 0
          await Promise.all(
            handles.map(async (handle) => {
              while (next < jobs.length) {
                const k = next++
                const postedAt = performance.now()
                const reply = await handle.call({ id: this.workers.allocId(), ...jobs[k] })
                if (reply.type !== "previewed") throw new Error(WORKER_FAILED)
                const timing: JobTiming = { postedAt, receivedAt: performance.now(), ...(reply.timing ? { worker: reply.timing } : {}) }
                replies[k] = { mesh: reply.mesh, warning: reply.warning, timing }
              }
            })
          )
          const warning = replies.find((r) => r.warning)?.warning
          const items = previewItems(target, replies.length, job.bed)
          job.resolve({
            meshes: replies.map((r) => r.mesh),
            items,
            triangles: items.reduce((n, item) => n + replies[item.mesh].mesh.indices.length / 3, 0),
            ...(warning ? { warning } : {}),
            timings: replies.map((r) => r.timing),
          })
        } catch (err) {
          job.reject(err instanceof Error ? err : new Error(WORKER_FAILED))
        }
        if (this.queued && !this.workers.disposed) {
          current = this.queued
          this.queued = null
        }
      }
    } finally {
      this.busy = false
    }
  }

  exportFile(
    target: ExportTarget,
    options: { signal?: AbortSignal; onProgress?: (p: ExportProgress) => void } = {}
  ): Promise<{ file: EncodedFile; triangles: number; warning?: string }> {
    return this.workers.withExportWorkers(async (_workers, exporter) => {
      const reply = await exporter.call({ id: this.workers.allocId(), type: "export", target }, [], options.onProgress)
      if (reply.type !== "exported") throw new Error(WORKER_FAILED)
      return { file: reply.file, triangles: reply.triangles, ...(reply.warning ? { warning: reply.warning } : {}) }
    }, options.signal)
  }

  /** Restarts the preview worker; a request in flight rejects. */
  resetPreview(): void {
    this.queued?.resolve(null)
    this.queued = null
    this.workers.resetPool()
  }

  dispose(): void {
    this.queued?.resolve(null)
    this.queued = null
    this.workers.dispose()
  }
}
