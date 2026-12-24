/// <reference lib="webworker" />
import { loadKernel } from "@/shared/geometry/kernel"
import { message } from "@/shared/message"
import { loadFont } from "@/shared/text/fonts"
import { workerClock } from "@/shared/timing/trace"
import { errorMessage } from "@/shared/errors"
import { buildExport, preview } from "./build"
import type { Request, Reply } from "./protocol"

declare const self: DedicatedWorkerGlobalScope
const url = new URL("manifold-3d/manifold.wasm", import.meta.url).href

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const clock = workerClock()
  const { id } = data
  const post = (reply: Reply, transfers: Transferable[] = []) =>
    self.postMessage(reply, transfers)
  try {
    const wasm = await loadKernel(url)
    if (data.type === "warm") return post({ id, type: "ready" })
    await loadFont(data.params.font)
    if (data.type === "preview") {
      const result = preview(wasm, data.params, data.bed)
      const meshes = [result.letters, result.body].filter((m) => m !== undefined)
      return post(
        { id, type: "preview", preview: result, timing: clock() },
        meshes.flatMap((m) => [m.positions.buffer, m.indices.buffer])
      )
    }
    const { file } = buildExport(
      wasm,
      data.params,
      data.bed,
      data.format,
      (progress) => post({ id, type: "progress", progress })
    )
    post({ id, type: "export", file }, [file.data.buffer])
  } catch (error) {
    post({
      id,
      type: "error",
      message: errorMessage(error, message("sign.errors.build")),
    })
  }
}
