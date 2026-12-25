import type { Format } from "./build"
import type { BedArea } from "@/shared/bed/bedArea"
import type { ExportProgress } from "@/shared/export"
import { message } from "@/shared/message"
import { PreviewQueue } from "@/shared/worker/previewQueue"
import { WorkerPool } from "@/shared/worker/pool"
import { MessageError } from "@/shared/errors"
import type { Sign } from "../core/params"
import type { Request, Reply } from "./protocol"

const failed = () => new MessageError(message("shared.kernel.stopped"))

export class SignClient {
  private pool = new WorkerPool<Request, Reply, ExportProgress>({
    workers: 1,
    createWorker: () =>
      new Worker(new URL("./sign.worker.ts", import.meta.url), {
        type: "module",
      }),
    protocol: {
      warmRequest: (id) => ({ id, type: "warm" }),
      parseProgress: (r) => (r.type === "progress" ? r.progress : undefined),
      parseError: (r) =>
        r.type !== "error"
          ? null
          : typeof r.message === "string"
            ? new Error(r.message)
            : new MessageError(r.message),
      transportError: failed,
    },
  })

  private previews = new PreviewQueue()

  preview(params: Sign, bed: BedArea) {
    return this.previews.run(async () => {
      const handle = this.pool.poolOf(1)[0]
      const postedAt = performance.now()
      const reply = await handle.call({
        id: this.pool.allocId(),
        type: "preview",
        params,
        bed,
      })
      if (reply.type !== "preview") throw failed()
      return {
        preview: reply.preview,
        timing: {
          postedAt,
          receivedAt: performance.now(),
          worker: reply.timing,
        },
      }
    })
  }

  exportFile(
    params: Sign,
    bed: BedArea,
    format: Format,
    signal: AbortSignal,
    onProgress: (p: ExportProgress) => void
  ) {
    return this.pool.withExportWorkers(async (_, handle) => {
      const reply = await handle.call(
        { id: this.pool.allocId(), type: "export", params, bed, format },
        [],
        onProgress
      )
      if (reply.type !== "export") throw failed()
      return { file: reply.file }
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
