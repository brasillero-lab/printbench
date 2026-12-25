import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { Message } from "@/shared/message"
import type { WorkerClock } from "@/shared/timing/trace"
import type { Keychain } from "../core/params"
import type { Format, KeychainPreview } from "./build"

export type Request =
  | { id: number; type: "warm" }
  | { id: number; type: "preview"; params: Keychain }
  | { id: number; type: "export"; params: Keychain; bed: BedArea; format: Format }

export type Reply =
  | { id: number; type: "ready" }
  | { id: number; type: "preview"; preview: KeychainPreview; timing: WorkerClock }
  | { id: number; type: "progress"; progress: ExportProgress }
  | { id: number; type: "export"; file: EncodedFile }
  // A string is a foreign error's own text (the kernel's), shown as is.
  | { id: number; type: "error"; message: Message | string }
