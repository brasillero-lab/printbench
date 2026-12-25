/// <reference lib="webworker" />
import type { ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { errorMessage } from "@/shared/errors"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { loadKernel } from "@/shared/geometry/kernel"
import { message, type Message, type MessageKey } from "@/shared/message"
import { loadFont } from "@/shared/text/fonts"
import { workerClock } from "@/shared/timing/trace"
import type { LetteringFormat } from "./files"
import type { TextSettings } from "./layout"
import type { LetteringPreview, Reply, Request } from "./protocol"

declare const self: DedicatedWorkerGlobalScope
const url = new URL("manifold-3d/manifold.wasm", import.meta.url).href

/** Answers a tool's `LetteringClient` from its worker. */
export function serve<P extends TextSettings, V extends LetteringPreview>(tool: {
  preview: (wasm: ManifoldToplevel, params: P, bed: BedArea) => V
  buildExport: (wasm: ManifoldToplevel, params: P, bed: BedArea, format: LetteringFormat, progress: (p: ExportProgress) => void) => { file: EncodedFile; notes?: Message[] }
  /** Shown when the build fails without a message of its own. */
  failure: MessageKey
}) {
  self.onmessage = async ({ data }: MessageEvent<Request<P>>) => {
    const clock = workerClock()
    const { id } = data
    const post = (reply: Reply<V>, transfers: Transferable[] = []) => self.postMessage(reply, transfers)
    try {
      const wasm = await loadKernel(url)
      if (data.type === "warm") return post({ id, type: "ready" })
      await loadFont(data.params.font)
      if (data.type === "preview") {
        const preview = tool.preview(wasm, data.params, data.bed)
        const meshes = [preview.letters, preview.body].filter((m) => m !== undefined)
        return post({ id, type: "preview", preview, timing: clock() }, meshes.flatMap((m) => [m.positions.buffer, m.indices.buffer]))
      }
      const { file, notes } = tool.buildExport(wasm, data.params, data.bed, data.format, (progress) => post({ id, type: "progress", progress }))
      post({ id, type: "export", file, notes }, [file.data.buffer])
    } catch (error) {
      post({ id, type: "error", message: errorMessage(error, message(tool.failure)) })
    }
  }
}
