/// <reference lib="webworker" />
import { loadKernel } from "@/shared/geometry/kernel"
import { message } from "@/shared/message"
import { workerClock } from "@/shared/timing/trace"
import { errorMessage } from "../core/messageError"
import { buildExport, preview, createAssemblyPreview } from "./build"
import type { Request, Reply } from "./protocol"

declare const self: DedicatedWorkerGlobalScope
const url = new URL("manifold-3d/manifold.wasm", import.meta.url).href

const previewAssembly=createAssemblyPreview()

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const clock = workerClock()
  const { id } = data
  const post = (reply: Reply, transfers: Transferable[] = []) =>
    self.postMessage(reply, transfers)
  try {
    const wasm = await loadKernel(url)
    if (data.type === "warm") return post({ id, type: "ready" })
    if (data.type === "preview") {
      const mesh = preview(wasm, data.params)
      const assembly = data.withAssembly
        ? previewAssembly(wasm, data.params)
        : undefined
      // Transferring the cached screw would detach its arrays before the next edit.
      const buffers = [mesh, assembly?.panel,assembly?.insert].flatMap((m) =>
        m ? [m.positions.buffer, m.indices.buffer] : []
      )
      return post(
        { id, type: "preview", mesh, assembly, timing: clock() },
        buffers
      )
    }
    const { file } = buildExport(wasm, data.params, data.bed, (progress) =>
      post({ id, type: "progress", progress })
    )
    post({ id, type: "export", file }, [file.data.buffer])
  } catch (error) {
    post({ id, type: "error", message: errorMessage(error, message("furniture.errors.build")) })
  }
}
