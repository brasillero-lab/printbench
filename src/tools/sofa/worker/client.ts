import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { JobTiming } from "@/shared/timing/trace"
import { message, type Message } from "@/shared/message"
import { WorkerPool, type WorkerFactory, type WorkerLike } from "@/shared/worker/pool"
import { MessageError } from "@/shared/errors"
import type { PieceMeshes, PiecesJob } from "../core/previewPieces"
import type { BuildStats, ExportTarget, PreviewTarget, WorkerMessage, WorkerRequest } from "./protocol"

export type { WorkerFactory, WorkerLike }

const sofaWorker: WorkerFactory = () =>
  new Worker(new URL("./sofa.worker.ts", import.meta.url), { type: "module" })

const failed = () => new MessageError(message("sofa.errors.engineStopped"))
const disposed = () => new MessageError(message("sofa.errors.disposed"))
const aborted = () => new DOMException("Exportação cancelada.", "AbortError")

export interface PreviewResult {
  id: number
  mesh: MeshData
  stats: BuildStats
  warning?: Message
  /** Page clock, with the worker's own timing. */
  timing: JobTiming
}

export interface PiecesResult {
  meshes: PieceMeshes
  ms: number
  timing: JobTiming
}

interface LaneItem {
  job: PiecesJob
  resolve: (r: PiecesResult | null) => void
  reject: (e: Error) => void
}

interface Lane {
  busy: boolean
  queued: LaneItem | null
}

interface QueuedPreview {
  id: number
  target: PreviewTarget
  resolve: (r: PreviewResult | null) => void
  reject: (e: Error) => void
}

/** Previews are latest-wins (one in flight, an older waiting one resolves to null unsent); exports run on the kept export worker so cancelling terminates it. */
export class SofaClient {
  private readonly workers: WorkerPool<WorkerRequest, WorkerMessage, ExportProgress>
  private previewBusy = false
  private queued: QueuedPreview | null = null

  constructor(options: { createWorker?: WorkerFactory } = {}) {
    this.workers = new WorkerPool<WorkerRequest, WorkerMessage, ExportProgress>({
      workers: 1,
      createWorker: options.createWorker ?? sofaWorker,
      protocol: {
        parseProgress: (m) => (m.type === "progress" ? m.progress : undefined),
        parseError: (m) =>
          m.type !== "error"
            ? null
            : !m.message
              ? failed()
              : typeof m.message === "string"
                ? new Error(m.message)
                : new MessageError(m.message),
        transportError: failed,
        abortError: aborted,
        disposedError: disposed,
        warmRequest: (id) => ({ id, type: "warm" }),
      },
    })
  }

  /** Null if superseded while queued. */
  preview(target: PreviewTarget): Promise<PreviewResult | null> {
    if (this.workers.disposed) return Promise.reject(disposed())
    const id = this.workers.allocId()
    return new Promise((resolve, reject) => {
      if (this.previewBusy) {
        this.queued?.resolve(null)
        this.queued = { id, target, resolve, reject }
        return
      }
      void this.runPreview({ id, target, resolve, reject })
    })
  }

  private async runPreview(item: QueuedPreview): Promise<void> {
    this.previewBusy = true
    let current: QueuedPreview | null = item
    try {
      while (current) {
        const job = current
        current = null
        try {
          const [handle] = this.workers.poolOf(1)
          const started = performance.now()
          const reply = await handle.call({ id: job.id, type: "preview", target: job.target })
          if (reply.type !== "previewed") throw failed()
          const receivedAt = performance.now()
          job.resolve({
            id: job.id,
            mesh: reply.mesh,
            stats: { ...reply.stats, ms: receivedAt - started },
            ...(reply.warning ? { warning: reply.warning } : {}),
            timing: { postedAt: started, receivedAt, ...(reply.timing ? { worker: reply.timing } : {}) },
          })
        } catch (err) {
          job.reject(err instanceof Error ? err : failed())
        }
        if (this.queued && !this.workers.disposed) {
          current = this.queued
          this.queued = null
        }
      }
    } finally {
      this.previewBusy = false
    }
  }

  /** The flap's bar templates run on slots 0–2 at once. Latest wins per slot, so a dragged slider never queues a backlog of shapes. */
  pieces(job: PiecesJob, slot: number): Promise<PiecesResult | null> {
    if (this.workers.disposed) return Promise.reject(disposed())
    const lane = (this.lanes[slot] ??= { busy: false, queued: null })
    return new Promise((resolve, reject) => {
      const item = { job, resolve, reject }
      if (lane.busy) {
        lane.queued?.resolve(null)
        lane.queued = item
        return
      }
      void this.runLane(slot, item)
    })
  }

  private readonly lanes: Lane[] = []

  private async runLane(slot: number, first: LaneItem): Promise<void> {
    const lane = this.lanes[slot]
    lane.busy = true
    let current: LaneItem | null = first
    try {
      while (current) {
        const item: LaneItem = current
        current = null
        try {
          const handle = this.workers.poolOf(slot + 1)[slot]
          const postedAt = performance.now()
          const reply = await handle.call({ id: this.workers.allocId(), type: "pieces", job: item.job })
          if (reply.type !== "pieces") throw failed()
          const timing: JobTiming = { postedAt, receivedAt: performance.now(), ...(reply.timing ? { worker: reply.timing } : {}) }
          item.resolve({ meshes: reply.meshes, ms: reply.ms, timing })
        } catch (err) {
          item.reject(err instanceof Error ? err : failed())
        }
        if (lane.queued && !this.workers.disposed) {
          current = lane.queued
          lane.queued = null
        }
      }
    } finally {
      lane.busy = false
    }
  }

  exportFile(
    target: ExportTarget,
    options: { signal?: AbortSignal; onProgress?: (p: ExportProgress) => void } = {}
  ): Promise<{ file: EncodedFile; triangles: number; warning?: Message }> {
    return this.workers.withExportWorkers(async (_workers, exporter) => {
      const id = this.workers.allocId()
      const reply = await exporter.call({ id, type: "export", target }, [], options.onProgress)
      if (reply.type !== "exported") throw failed()
      return {
        file: reply.file,
        triangles: reply.triangles,
        ...(reply.warning ? { warning: reply.warning } : {}),
      }
    }, options.signal)
  }

  cancelQueuedPreview(): void {
    this.queued?.resolve(null)
    this.queued = null
  }

  resetPreviewPool(): void {
    this.dropQueued()
    this.workers.resetPool()
  }

  dispose(): void {
    this.dropQueued()
    this.workers.dispose()
  }

  /** A running one rejects as its worker stops. */
  private dropQueued(): void {
    this.queued?.resolve(null)
    this.queued = null
    for (const lane of this.lanes) {
      lane?.queued?.resolve(null)
      if (lane) lane.queued = null
    }
  }
}
