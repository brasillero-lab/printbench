import type { BedArea } from "@/shared/bed/bedArea"
import { MessageError } from "@/shared/errors"
import type { ExportProgress } from "@/shared/export"
import { message } from "@/shared/message"
import { WorkerPool, type WorkerFactory } from "@/shared/worker/pool"
import { PreviewQueue } from "@/shared/worker/previewQueue"
import type { LetteringFormat } from "./files"
import type { LetteringPreview, Reply, Request } from "./protocol"

const failed = () => new MessageError(message("shared.kernel.stopped"))

export class LetteringClient<P, V extends LetteringPreview> {
  private pool: WorkerPool<Request<P>, Reply<V>, ExportProgress>
  private previews = new PreviewQueue()

  constructor(createWorker: WorkerFactory) {
    this.pool = new WorkerPool<Request<P>, Reply<V>, ExportProgress>({
      workers: 1,
      createWorker,
      protocol: {
        warmRequest: (id) => ({ id, type: "warm" }),
        parseProgress: (r) => (r.type === "progress" ? r.progress : undefined),
        parseError: (r) => (r.type !== "error" ? null : typeof r.message === "string" ? new Error(r.message) : new MessageError(r.message)),
        transportError: failed,
      },
    })
  }

  preview(params: P, bed: BedArea) {
    return this.previews.run(async () => {
      const handle = this.pool.poolOf(1)[0]
      const postedAt = performance.now()
      const reply = await handle.call({ id: this.pool.allocId(), type: "preview", params, bed })
      if (reply.type !== "preview") throw failed()
      return { preview: reply.preview, timing: { postedAt, receivedAt: performance.now(), worker: reply.timing } }
    })
  }

  exportFile(params: P, bed: BedArea, format: LetteringFormat, signal: AbortSignal, onProgress: (p: ExportProgress) => void) {
    return this.pool.withExportWorkers(async (_, handle) => {
      const reply = await handle.call({ id: this.pool.allocId(), type: "export", params, bed, format }, [], onProgress)
      if (reply.type !== "export") throw failed()
      return { file: reply.file, notes: reply.notes }
    }, signal)
  }

  reset() {
    this.previews.clear()
    this.pool.resetPool()
  }
  dispose() {
    this.previews.clear()
    this.pool.dispose()
  }
}
