import type { AssemblyMeshes } from "./build"
import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { Pull } from "../core/params"

export type Request =
  | { id: number; type: "warm" }
  | { id: number; type: "preview"; params: Pull; withAssembly: boolean }
  | { id: number; type: "export"; params: Pull; bed: BedArea }

export type Reply =
  | { id: number; type: "ready" }
  | {
      id: number
      type: "preview"
      mesh: MeshData
      assembly?: AssemblyMeshes
      timing: WorkerClock
    }
  | { id: number; type: "progress"; progress: ExportProgress }
  | { id: number; type: "export"; file: EncodedFile }
  // A string is a foreign error's own text (kernel or shared code), shown as is.
  | { id: number; type: "error"; message: Message | string }
