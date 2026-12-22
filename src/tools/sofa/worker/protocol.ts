import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { ChainParams, TrayParams } from "../core/params"
import type { PieceMeshes, PiecesJob } from "../core/previewPieces"

export type ExportFormat = "3mf" | "stl"

export type PreviewTarget =
  | { kind: "tray"; params: TrayParams }
  | { kind: "chain"; params: ChainParams }

export type ExportTarget =
  | { kind: "tray"; params: TrayParams; format: ExportFormat }
  | { kind: "chain"; params: ChainParams; format: ExportFormat }
  | { kind: "set"; tray: TrayParams; chain: ChainParams; bed: [number, number] }

export type WorkerRequest =
  | { id: number; type: "warm" }
  | { id: number; type: "preview"; target: PreviewTarget }
  | { id: number; type: "pieces"; job: PiecesJob }
  | { id: number; type: "export"; target: ExportTarget }

export interface BuildStats {
  triangles: number
  volume: number
  ms: number
}

export type WorkerMessage =
  | { id: number; type: "ready" }
  | { id: number; type: "progress"; progress: ExportProgress }
  | { id: number; type: "previewed"; mesh: MeshData; stats: BuildStats; warning?: Message; timing?: WorkerClock }
  | { id: number; type: "pieces"; meshes: PieceMeshes; ms: number; timing?: WorkerClock }
  | { id: number; type: "exported"; file: EncodedFile; triangles: number; warning?: Message }
  // A string is a foreign error's own text (kernel or shared code), shown as is.
  | { id: number; type: "error"; message: Message | string }
