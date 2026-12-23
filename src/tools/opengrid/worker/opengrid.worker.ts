/// <reference lib="webworker" />

import { loadKernel } from "@/shared/geometry/kernel"
import { workerClock } from "@/shared/timing/trace"
import { message } from "@/shared/message"
import { buildAndEncodeExport, buildJobMesh, loadLabelFont, needsFont } from "./build"
import { failureMessages, WorkerFailure } from "./failure"
import type { WorkerMessage, WorkerRequest } from "./protocol"

declare const self: DedicatedWorkerGlobalScope

// The bundler emits the WASM as an asset and rewrites this literal URL.
const wasmUrl = new URL("manifold-3d/manifold.wasm", import.meta.url).href

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  const clock = workerClock()
  const post = (m: WorkerMessage, transfer: Transferable[] = []) => self.postMessage(m, transfer)
  try {
    if (!req || typeof req !== "object") throw new WorkerFailure([message("opengrid.errors.unreadable")])
    const wasm = await loadKernel(wasmUrl)
    if (needsFont(req)) await loadLabelFont()
    if (req.type === "warm") {
      post({ id: req.id, type: "ready" })
      return
    }
    if (req.type === "preview" || req.type === "subBoard" || req.type === "piece") {
      const built = buildJobMesh(wasm, req)
      post(
        { id: req.id, type: "previewed", mesh: built.mesh, ...(built.warning ? { warning: built.warning } : {}), timing: clock() },
        [built.mesh.positions.buffer, built.mesh.indices.buffer]
      )
      return
    }
    const { file, triangles, warning } = buildAndEncodeExport(wasm, req.target, (progress) => post({ id: req.id, type: "progress", progress }))
    post({ id: req.id, type: "exported", file, triangles, ...(warning ? { warning } : {}) }, [file.data.buffer])
  } catch (err) {
    post({ id: req.id, type: "error", messages: failureMessages(err) })
  }
}
