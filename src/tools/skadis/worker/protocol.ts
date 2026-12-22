import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { MeshData } from "@/shared/geometry/stl"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { Accessory, FitSettings, TestSeries } from "../core/params"

export type ExportFormat = "3mf" | "stl"

/** Bed width and depth, mm. */
export type Bed = [number, number]

export type SetSeries = Exclude<TestSeries, "single">

export type PreviewTarget =
  /** Installed, with the board patch behind it when `board`. */
  | { kind: "part"; acc: Accessory; board: boolean }
  /** The test pieces laid on the bed as they export. */
  | { kind: "testSet"; fit: FitSettings; series: SetSeries; bed: Bed }

/** One mesh of a preview, each on its own worker. */
export type PreviewJob =
  /** Installed, centred in XY, bottom on z = 0. */
  | { type: "part"; acc: Accessory }
  /** The board patch behind the part, in the part's preview frame. */
  | { type: "board"; acc: Accessory }
  /** One test piece in print orientation, centred on the origin. */
  | { type: "piece"; fit: FitSettings }

export type ExportTarget =
  | { kind: "part"; acc: Accessory; format: ExportFormat; bed: Bed }
  | { kind: "testSet"; fit: FitSettings; series: SetSeries; bed: Bed }

export type WorkerRequest =
  /** `font`: also load the label font, so a first test piece doesn't wait for it. */
  | { id: number; type: "warm"; font?: boolean }
  | ({ id: number } & PreviewJob)
  | { id: number; type: "export"; target: ExportTarget }

export type WorkerMessage =
  | { id: number; type: "ready" }
  | { id: number; type: "progress"; progress: ExportProgress }
  | { id: number; type: "previewed"; mesh: MeshData; warning?: Message; timing?: WorkerClock }
  | { id: number; type: "exported"; file: EncodedFile; triangles: number; warning?: Message }
  | { id: number; type: "error"; messages: Message[] }
