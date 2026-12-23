import type { BedArea } from "@/shared/bed/bedArea"
import { MessageError } from "@/shared/errors"
import type { ExportProgress } from "@/shared/export"
import { message } from "@/shared/message"
import type { JobTiming } from "@/shared/timing/trace"
import { PreviewQueue } from "@/shared/worker/previewQueue"
import { WorkerPool } from "@/shared/worker/pool"
import type { Grid, PlugType } from "../core/grid"
import { previewRegions } from "../core/holder"
import type { Examples, Format } from "./build"
import type { Request, Response } from "./protocol"

const failed = () => new MessageError(message("shared.kernel.stopped"))
export class ChargerClient {
  private pool = new WorkerPool<Request, Response, ExportProgress>({
    createWorker: () =>
      new Worker(new URL("./chargers.worker.ts", import.meta.url), {
        type: "module",
      }),
    protocol: {
      warmRequest: (id) => ({ id, type: "warm" }),
      parseProgress: (m) => (m.type === "progress" ? m.progress : undefined),
      parseError: (m) =>
        m.type !== "error" ? null : typeof m.message === "string" ? new Error(m.message) : new MessageError(m.message),
      transportError: failed,
    },
  })
  private previews = new PreviewQueue()
  // Example charger meshes are invariant across grid size, rotation and clearance.
  private exampleCache: Examples | null = null

  preview(grid: Grid, examples: boolean) {
    return this.previews.run(async () => {
      const regions = previewRegions(grid, this.pool.size)
      const handles = this.pool.poolOf(regions.length)
      const neededTypes: PlugType[] = []
      let needBody = false
      if (examples) {
        needBody = this.exampleCache === null
        const seen = new Set<PlugType>()
        for (const cell of grid.cells) {
          if (cell.off || cell.type === "none" || seen.has(cell.type)) continue
          seen.add(cell.type)
          if (!this.exampleCache?.plugs[cell.type]) neededTypes.push(cell.type)
        }
      }
      const replies = await Promise.all(
        regions.map(async (region, k) => {
          const id = this.pool.allocId()
          const postedAt = performance.now()
          const reply = await handles[k].call({
            id,
            type: "preview",
            grid,
            ...(regions.length > 1 ? { region } : {}),
            ...(k === 0 && needBody ? { exampleBody: true } : {}),
            ...(k === 0 && neededTypes.length
              ? { exampleTypes: neededTypes }
              : {}),
          })
          if (reply.type !== "preview") throw failed()
          const timing: JobTiming = {
            postedAt,
            receivedAt: performance.now(),
            worker: reply.clock,
          }
          return { reply, timing }
        })
      )
      if (examples) {
        const delta = replies[0].reply.examples
        if (delta) {
          const body = delta.body ?? this.exampleCache?.body
          const port = delta.port ?? this.exampleCache?.port
          if (body && port) {
            this.exampleCache = {
              body,
              port,
              plugs: { ...this.exampleCache?.plugs, ...delta.plugs },
            }
          }
        }
      }
      return {
        meshes: replies.map((r) => r.reply.mesh),
        examples: examples ? (this.exampleCache ?? undefined) : undefined,
        timings: replies.map((r) => r.timing),
      }
    })
  }

  export(
    grid: Grid,
    bed: BedArea,
    format: Format,
    opts: { signal: AbortSignal; onProgress: (p: ExportProgress) => void }
  ) {
    return this.pool.withExportWorkers(async (_, worker) => {
      const response = await worker.call(
        { type: "export", id: this.pool.allocId(), grid, bed, format },
        [],
        opts.onProgress
      )
      if (response.type !== "export") throw failed()
      return response.result
    }, opts.signal)
  }
  dispose() {
    this.previews.clear()
    this.pool.dispose()
    this.exampleCache = null
  }
}
