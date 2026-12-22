import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { Region } from "../core/board"
import type { BoardParams, OpenGridPart } from "../core/params"
import type { ChamferSite } from "../core/split"

export type PreviewTarget = OpenGridPart

/** One placed copy of a preview mesh; previews show the layout the export prints (or the assembled wall for split boards). */
export interface PreviewItem {
  /** Index into the preview's meshes. */
  mesh: number
  /** Footprint centre, mm. */
  at: [number, number]
}

export type OpenGridExportFormat = "3mf" | "beds"

/** `bed` as [width, depth] mm: a layout that only fits turned is exported turned. */
export interface ExportTarget {
  part: OpenGridPart
  bed: [number, number]
  format?: OpenGridExportFormat
}

/** One mesh of a preview: a board strip, one sub-board of a split board, or a distinct piece of any other part. */
export type PreviewJob =
  | { type: "preview"; target: BoardParams; region: Region }
  | { type: "subBoard"; board: BoardParams; chamfers: readonly ChamferSite[] }
  | { type: "piece"; target: OpenGridPart; piece: number }

export type WorkerRequest = { id: number; type: "warm" } | ({ id: number } & PreviewJob) | { id: number; type: "export"; target: ExportTarget }

export type WorkerMessage =
  | { id: number; type: "ready" }
  | { id: number; type: "progress"; progress: ExportProgress }
  | { id: number; type: "previewed"; mesh: MeshData; warning?: Message; timing?: WorkerClock }
  | { id: number; type: "exported"; file: EncodedFile; triangles: number; warning?: Message }
  | { id: number; type: "error"; messages: Message[] }
