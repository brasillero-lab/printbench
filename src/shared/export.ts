export interface EncodedFile {
  data: Uint8Array
  filename: string
  mime: string
}

export type ExportProgress = { phase: "build"; done: number; total: number } | { phase: "encode" }
