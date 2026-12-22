/// <reference lib="webworker" />

import { loadKernel } from "@/shared/geometry/kernel"
import { message } from "@/shared/message"
import { MessageError } from "@/tools/gridfinity/core/errors"
import { workerClock } from "@/shared/timing/trace"
import { buildPart, createBuildCaches, prepareBuild } from "./build"
import { toFailure } from "./failure"
import { checkRequestStructure } from "./gate"
import { encodePartExport, encodeSetExport } from "./sets"
import type { WorkerMessage, WorkerRequest } from "./protocol"

declare const self: DedicatedWorkerGlobalScope

// The bundler emits the WASM as an asset and rewrites this to its URL.
const wasmUrl = new URL("manifold-3d/manifold.wasm", import.meta.url).href

/** Previews reuse a per-worker cache; exports run on fresh workers and encode there, so the main thread only receives bytes. */
const caches = createBuildCaches()

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  // The editor's edit-to-screen timer places these on its clock.
  const clock = workerClock()
  const post = (m: WorkerMessage, transfer: Transferable[] = []) => self.postMessage(m, transfer)
  // Typed failures carry their own stage.
  let stage: "encode" | "resource" | "build" = req.type === "encode" || req.type === "encodeSet" ? "encode" : "build"
  try {
    // Structure first: before any resource is loaded or memory allocated.
    if (!req || typeof req !== "object") throw new MessageError([message("gridfinity.worker.unreadableRequest")])
    checkRequestStructure(req)
    if (req.type === "encode") {
      const { file, warning } = encodePartExport(req.part, req.parts, req.format, req.bed, req.naming, req.expected)
      post({ id: req.id, type: "file", file, ...(warning ? { warning } : {}) }, [file.data.buffer])
      return
    }
    if (req.type === "encodeSet") {
      const { file, warning } = encodeSetExport(req.input)
      post({ id: req.id, type: "file", file, ...(warning ? { warning } : {}) }, [file.data.buffer])
      return
    }
    stage = "resource"
    const wasm = await loadKernel(wasmUrl)
    if (req.type === "warm") {
      post({ id: req.id, type: "ready" })
      return
    }
    const progress = req.quality === "export" ? (done: number, total: number) => post({ id: req.id, type: "progress", done, total }) : undefined
    await prepareBuild(req)
    stage = "build"
    const built = buildPart(wasm, req, caches, progress)
    post(
      { id: req.id, type: "built", ...built, ...(req.revision !== undefined ? { revision: req.revision } : {}), timing: clock() },
      // Copies share meshes: each buffer is transferred once.
      [...new Set(built.parts.flatMap((p) => [p.mesh.positions.buffer, p.mesh.indices.buffer]))]
    )
  } catch (err) {
    const failure = toFailure(err, { operation: req.id, stage })
    const revision = req.type === "build" ? req.revision : undefined
    post({ id: req.id, type: "error", failure: { ...failure, ...(revision !== undefined ? { revision } : {}) } })
  }
}
