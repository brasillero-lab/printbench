import type { BedArea } from "@/shared/bed/bedArea"
import type { ExportProgress } from "@/shared/export"
import { message } from "@/shared/message"
import { PreviewQueue } from "@/shared/worker/previewQueue"
import { WorkerPool } from "@/shared/worker/pool"
import { MessageError } from "../core/messageError"
import type { Pull } from "../core/params"
import type { Request, Reply } from "./protocol"

const failed = () => new MessageError(message("furniture.errors.engineStopped"))

export class PullClient {
  private pool = new WorkerPool<Request, Reply, ExportProgress>({
    workers: 1,
    createWorker: () =>
      new Worker(new URL("./pull.worker.ts", import.meta.url), {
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

  preview(params: Pull, withAssembly: boolean) {
    return this.previews.run(async () => {
      const handle = this.pool.poolOf(1)[0]
      const postedAt = performance.now()
      const reply = await handle.call({
        id: this.pool.allocId(),
        type: "preview",
        withAssembly,
        params,
      })
      if (reply.type !== "preview") throw failed()
      return {
        mesh: reply.mesh,
        assembly: reply.assembly,
        timing: { postedAt, receivedAt: performance.now(), worker: reply.timing },
      }
    })
  }

  exportFile(
    params: Pull,
    bed: BedArea,
    signal: AbortSignal,
    onProgress: (p: ExportProgress) => void
  ) {
    return this.pool.withExportWorkers(async (_, handle) => {
      const reply = await handle.call(
        { id: this.pool.allocId(), type: "export", params, bed },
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
