import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { LetteringFormat } from "./files"

/** What the editor of every part made of text shows. Letters and body stay apart so each keeps its colour. */
export interface LetteringPreview {
  letters: MeshData
  body?: MeshData
  /** Bars added to tie loose pieces together. */
  links: number
  /** A stroke is narrower than two passes of a common nozzle. */
  thin: boolean
  /** mm: the chamfer in use, when the strokes are too narrow for the requested one. */
  chamfer?: number
}

export type Request<P> =
  | { id: number; type: "warm" }
  | { id: number; type: "preview"; params: P; bed: BedArea }
  | { id: number; type: "export"; params: P; bed: BedArea; format: LetteringFormat }

export type Reply<V> =
  | { id: number; type: "ready" }
  | { id: number; type: "preview"; preview: V; timing: WorkerClock }
  | { id: number; type: "progress"; progress: ExportProgress }
  | { id: number; type: "export"; file: EncodedFile; notes?: Message[] }
  // A string is a foreign error's own text (the kernel's), shown as is.
  | { id: number; type: "error"; message: Message | string }
