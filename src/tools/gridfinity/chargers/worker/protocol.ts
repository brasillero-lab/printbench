import type { BedArea } from "@/shared/bed/bedArea"
import type { ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { Grid, PlugType } from "../core/grid"
import type { HolderRegion } from "../core/holder"
import type { ExampleDelta, Format, encode } from "./build"

export type Request = { id: number } & (
  | { type: "warm" }
  | {
      type: "preview"
      grid: Grid
      region?: HolderRegion
      exampleTypes?: PlugType[]
      exampleBody?: boolean
    }
  | { type: "export"; grid: Grid; bed: BedArea; format: Format }
)
export type Response = { id: number } & (
  | { type: "ready" }
  | {
      type: "preview"
      mesh: MeshData
      examples?: ExampleDelta
      clock: WorkerClock
    }
  | { type: "export"; result: ReturnType<typeof encode> }
  | { type: "progress"; progress: ExportProgress }
  // A string is foreign error text, shown as it came.
  | { type: "error"; message: Message | string }
)
