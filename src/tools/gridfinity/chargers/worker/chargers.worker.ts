/// <reference lib="webworker" />
import { errorMessage } from "@/shared/errors"
import { loadKernel } from "@/shared/geometry/kernel"
import { message } from "@/shared/message"
import { workerClock } from "@/shared/timing/trace"
import { createHolderCellCache } from "../core/holder"
import { buildExampleDelta, encode, preview, type ExampleDelta } from "./build"
import type { Request, Response } from "./protocol"

declare const self: DedicatedWorkerGlobalScope
const url = new URL("manifold-3d/manifold.wasm", import.meta.url).href
const cellCache = createHolderCellCache()

function exampleBuffers(delta?: ExampleDelta): Transferable[] {
  if (!delta) return []
  const out: Transferable[] = []
  if (delta.body) out.push(delta.body.positions.buffer, delta.body.indices.buffer)
  if (delta.port) out.push(delta.port.positions.buffer, delta.port.indices.buffer)
  for (const plug of Object.values(delta.plugs)) {
    if (!plug) continue
    out.push(plug.metal.positions.buffer, plug.metal.indices.buffer)
    if (plug.collar)
      out.push(plug.collar.positions.buffer, plug.collar.indices.buffer)
  }
  return out
}

self.onmessage = async ({ data: req }: MessageEvent<Request>) => {
  const clock = workerClock()
  const post = (response: Response, transfer: Transferable[] = []) =>
    self.postMessage(response, transfer)
  const { id } = req
  try {
    const wasm = await loadKernel(url)
    if (req.type === "warm") return post({ id, type: "ready" })
    if (req.type === "export") {
      const result = encode(wasm, req.grid, req.bed, req.format, (progress) =>
        post({ id, type: "progress", progress })
      )
      return post({ id, type: "export", result }, [result.file.data.buffer])
    }
    const mesh = preview(wasm, req.grid, req.region, cellCache)
    const needBody = !!req.exampleBody
    const needTypes = req.exampleTypes ?? []
    const examples =
      needBody || needTypes.length
        ? buildExampleDelta(wasm, needTypes, needBody)
        : undefined
    post({ id, type: "preview", mesh, examples, clock: clock() }, [
      mesh.positions.buffer,
      mesh.indices.buffer,
      ...exampleBuffers(examples),
    ])
  } catch (e) {
    post({ id, type: "error", message: errorMessage(e, message("chargers.errors.worker")) })
  }
}
