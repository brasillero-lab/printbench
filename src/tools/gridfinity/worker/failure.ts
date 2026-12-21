/** Pure TypeScript, so Node tests and the benchmark use it as the worker does. */
import { ValidationError } from "@/shared/errors"
import { IntegrityError } from "@/shared/geometry/mesh"
import { DecodeError } from "@/tools/gridfinity/core/project/schema"
import type { Failure, FailureStage, ObjectRole } from "./protocol"

/** message = failure.message */
export class BuildError extends Error {
  readonly failure: Failure
  constructor(failure: Failure) {
    super(failure.message)
    this.name = "BuildError"
    this.failure = failure
  }
}

/** Script failed to load, crash, or unreadable message. */
export const WORKER_FAILED = "O motor de geometria parou de responder. Tente de novo; se continuar, recarregue a página."

export const ROLE_LABELS: Readonly<Record<ObjectRole, string>> = {
  body: "corpo",
  foot: "pé",
  plate: "divisória removível",
  screw: "thumbscrew",
  lid: "tampa deslizante",
  piece: "peça",
  connector: "conector",
  hardware: "ferragem",
  drawer: "gaveta",
}

/** e.g. “Caixa 1×1×3 — corpo (modo vaso)” */
export interface ObjectRef {
  role: ObjectRole
  name: string
}

/** `cause` without a final period. */
export function objectMessage(object: ObjectRef, cause: string): string {
  return `Não foi possível gerar “${object.name}”: ${cause.replace(/\.$/, "")}.`
}

/** The same parameters fail again, so no retry. */
const DETERMINISTIC: ReadonlySet<FailureStage> = new Set(["input", "solid", "mesh", "oracle"])

/** An IntegrityError becomes the stage's postcondition failure, a BuildError keeps its own; anything else may be transient. */
export function toFailure(e: unknown, at: { operation: number; stage: FailureStage; object?: ObjectRef }): Failure {
  if (e instanceof BuildError) return { ...e.failure, operation: at.operation }
  // Refused parameters: the same request fails again.
  if (e instanceof ValidationError || e instanceof DecodeError) {
    return { operation: at.operation, stage: "input", rule: e instanceof DecodeError ? "worker.input.structure" : "worker.input.params", message: e.message, retryable: false }
  }
  const { operation, stage, object } = at
  const cause = e instanceof Error ? e.message : String(e)
  const where = object ? { role: object.role, object: object.name } : {}
  if (e instanceof IntegrityError) {
    return { operation, stage, rule: e.rule, ...(e.instance ? { instance: e.instance } : {}), ...where, message: object ? objectMessage(object, cause) : cause, retryable: !DETERMINISTIC.has(stage) }
  }
  return { operation, stage, ...where, message: object ? objectMessage(object, cause) : cause, retryable: !DETERMINISTIC.has(stage) }
}

export function transportFailure(operation: number): Failure {
  return { operation, stage: "transport", rule: "worker.transport", message: WORKER_FAILED, retryable: true }
}

/** An AbortError stays one. */
export function failureOf(e: unknown, operation = 0): Failure {
  if (e instanceof BuildError) return e.failure
  return { operation, stage: "build", message: e instanceof Error ? e.message : String(e), retryable: true }
}
