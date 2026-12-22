import type { EncodedFile, ExportProgress } from "@/shared/export"
import type { Affine, MeshData } from "@/shared/geometry/stl"
import type { Box3, PlateSelection } from "@/tools/gridfinity/core/assembly"
import type { PartSpec } from "@/tools/gridfinity/core/project/part"
import type { ExportFormat } from "./encode"
import type { SetEncodeInput } from "./sets"
import type { JobTiming, WorkerClock } from "@/shared/timing/trace"
import type { MessageList } from "@/tools/gridfinity/core/errors"

export type Quality = "preview" | "export"

export type ObjectRole = "body" | "foot" | "plate" | "screw" | "lid" | "piece" | "connector" | "hardware" | "drawer"

/** `key` is unique in the part ("body", "plate:2", "band:0-3", "clip:A"…); copies sharing a mesh keep distinct keys. */
export interface ObjectEntry {
  role: ObjectRole
  key: string
}

/** Grows with every edit, undo/redo, bed area change or part switch; replies echo it so stale ones can be told apart. */
export type Revision = number

export type FailureStage =
  | "input"
  /** Loaded on demand (the bottom text's font). */
  | "resource"
  | "build"
  | "solid"
  | "mesh"
  /** A required geometric check (the vase's single contour). */
  | "oracle"
  /** Roles and cardinality against the plan. */
  | "manifest"
  | "encode"
  | "transport"

export type OperationKind = "preview" | "export" | "coupon" | "set"

/** `retryable`: transient (transport, resources, an unexpected exception), not a postcondition the same parameters fail again. */
export interface Failure {
  operation: number
  kind?: OperationKind
  revision?: Revision
  stage: FailureStage
  /** `<domain>.<check>`, e.g. "worker.solid.status". */
  rule?: string
  /** e.g. "z=12,3" */
  instance?: string
  role?: ObjectRole
  object?: string
  entry?: string
  /** Sentences shown joined by a space. */
  messages: MessageList
  retryable: boolean
}

export type { PartKind, PartSpec } from "@/tools/gridfinity/core/project/part"

export interface BuildJob {
  part: PartSpec
  quality: Quality
  select?: PlateSelection
  variant?: "clipCoupon"
  /** Planned before building; the worker computes it when absent. */
  expect?: ObjectEntry[]
}

export interface BuildRequest extends BuildJob {
  id: number
  revision?: Revision
}

export interface NamedMeshData {
  /** ObjectEntry.key; checked at aggregation and at encode. */
  key?: string
  name: string
  mesh: MeshData
  /** Export placement; previews show parts assembled (no transform). */
  transform?: Affine
  /** Absent: "body". */
  role?: ObjectRole
  /** Alternating, so seams show. */
  tone?: number
  /** Preview offset from the source mesh when reusing a shared copy. */
  offset?: [number, number, number]
  explode?: [number, number, number]
  bed?: { bed: number; transform: Affine }
  /** Selection export: the solid's bounds, for laying out the gathered parts. */
  box?: Box3
}

export interface BuildStats {
  triangles: number
  volume: number
  ms: number
  /** mm³: the pieces alone and what the lightweight option removed. */
  plate?: { volume: number; saved: number }
}

export interface BuildSuccess {
  id: number
  revision?: Revision
  ok: true
  parts: NamedMeshData[]
  /** Cleanup could only produce degenerate triangles. */
  warning?: MessageList
  stats: BuildStats
  timing?: WorkerClock
  /** Set by the client: every worker job of the build (a split plate is built in shares). */
  jobs?: JobTiming[]
}

export type BuildResponse = BuildSuccess | { id: number; ok: false; failure: Failure }

export interface EncodeRequest {
  id: number
  part: PartSpec
  parts: NamedMeshData[]
  format: ExportFormat
  /** mm, the bed area's: batches of a multi-object bin. */
  bed: [number, number]
  naming?: ExportNaming
  /** In order: the encoder writes exactly these objects. */
  expected?: string[]
}

export interface ExportNaming {
  base: string
  title: string
}

export type WorkerRequest =
  | ({ type: "build" } & BuildRequest)
  | ({ type: "encode" } & EncodeRequest)
  | { type: "encodeSet"; id: number; input: SetEncodeInput }
  | { type: "warm"; id: number }

export type WorkerMessage =
  | ({ type: "built" } & BuildSuccess)
  | { id: number; type: "progress"; done: number; total: number }
  /** Multi-object exports with objects larger than the bed. */
  | { id: number; type: "file"; file: EncodedFile; warning?: MessageList }
  | { id: number; type: "ready" }
  | { id: number; type: "error"; failure: Failure }

export type { ExportProgress }
