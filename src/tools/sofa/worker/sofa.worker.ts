/// <reference lib="webworker" />

import { loadKernel } from "@/shared/geometry/kernel"
import { message } from "@/shared/message"
import { workerClock } from "@/shared/timing/trace"
import { errorMessage, MessageError } from "../core/messageError"
import { buildAndEncodeExport, buildPartMesh, buildPiecesJob } from "./build"
import type { WorkerMessage, WorkerRequest } from "./protocol"

declare const self: DedicatedWorkerGlobalScope

// The bundler emits the WASM as an asset and rewrites this literal URL.
const wasmUrl = new URL("manifold-3d/manifold.wasm", import.meta.url).href

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  // The editor's edit-to-screen timer places these on its clock.
  const clock = workerClock()
  const post = (m: WorkerMessage, transfer: Transferable[] = []) => self.postMessage(m, transfer)
  try {
    if (!req || typeof req !== "object") throw new MessageError(message("sofa.errors.badRequest"))
    const wasm = await loadKernel(wasmUrl)
    if (req.type === "warm") {
      post({ id: req.id, type: "ready" })
      return
    }
    if (req.type === "pieces") {
      const started = performance.now()
      const meshes = buildPiecesJob(wasm, req.job)
      const transfer = Object.values(meshes).flatMap((p) =>
        p ? [p.mesh.positions.buffer, p.mesh.indices.buffer, p.lo.buffer, p.hi.buffer] : []
      )
      post({ id: req.id, type: "pieces", meshes, ms: performance.now() - started, timing: clock() }, transfer)
      return
    }
    if (req.type === "preview") {
      const built = buildPartMesh(wasm, req.target, "preview")
      post(
        { id: req.id, type: "previewed", mesh: built.mesh, stats: built.stats, ...(built.warning ? { warning: built.warning } : {}), timing: clock() },
        [built.mesh.positions.buffer, built.mesh.indices.buffer]
      )
      return
    }
    const { file, triangles, warning } = buildAndEncodeExport(wasm, req.target, (progress) =>
      post({ id: req.id, type: "progress", progress })
    )
    post(
      { id: req.id, type: "exported", file, triangles, ...(warning ? { warning } : {}) },
      [file.data.buffer]
    )
  } catch (err) {
    post({ id: req.id, type: "error", message: errorMessage(err, message("sofa.errors.unexpected")) })
  }
}
