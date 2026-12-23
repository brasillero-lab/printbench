/** Pure TypeScript, so Node tests and the benchmark use it as the worker does. */
import { ValidationError } from "@/shared/errors"
import { IntegrityError } from "@/shared/geometry/mesh"
import { message, type Message, type MessageKey } from "@/shared/message"
import { DecodeError, errorMessages, type MessageList } from "@/tools/gridfinity/core/errors"
import type { Failure, FailureStage, ObjectRole } from "./protocol"

/** Error.message holds the message keys; the text is `failure.messages`. */
export class BuildError extends Error {
  readonly failure: Failure
  constructor(failure: Failure) {
    super(failure.messages.map((m) => m.key).join(" "))
    this.name = "BuildError"
    this.failure = failure
  }
}

/** Script failed to load, crash, or unreadable message. */
export const WORKER_FAILED: MessageList = [message("gridfinity.worker.failed")]

/** Text from outside the tool (the kernel, the browser, shared checks), shown as it came. */
export const rawMessage = (text: string): Message => message("gridfinity.worker.raw", { text })

/** Causes this tool raises inside a geometry or file check. */
export type WorkerCause = "bedPlacement" | "copySource" | "objectSize" | "filePlacement" | "fileDeforms" | "fileMirrors" | "meshOpen" | "meshVolume" | "noObjects"

/** A plain error whose text is a known cause; `message` is the cause id. */
export function causeError(cause: WorkerCause): Error {
  return Object.assign(new Error(cause), { workerCause: cause })
}

/** The same as an IntegrityError, so the failure keeps its rule. */
export function causeIntegrityError(rule: string, cause: WorkerCause): IntegrityError {
  return Object.assign(new IntegrityError(rule, cause), { workerCause: cause })
}

const causeOf = (e: unknown): WorkerCause | undefined => (e as { workerCause?: WorkerCause } | null)?.workerCause

/** The cause alone, without a final period for raw text (as the error had it). */
export function causeMessages(e: unknown): MessageList {
  const cause = causeOf(e)
  if (cause) return [message(`gridfinity.worker.cause.${cause}`)]
  return errorMessages(e) ?? [rawMessage(e instanceof Error ? e.message : String(e))]
}

/** e.g. “Caixa 1×1×3 — corpo (modo vaso)” */
export interface ObjectRef {
  role: ObjectRole
  name: string
}

const SHARED_INTEGRITY = "shared.integrity."

/** “Não foi possível gerar “<name>”: <cause>.” */
export function objectMessage(object: ObjectRef, e: unknown): MessageList {
  const cause = causeOf(e)
  if (cause) return [message(`gridfinity.worker.object.${cause}`, { name: object.name })]
  // The shared checks word their cause as a bare clause, so each one has its whole sentence here.
  if (e instanceof IntegrityError && e.detail.key.startsWith(SHARED_INTEGRITY)) {
    const key = `gridfinity.worker.object.integrity.${e.detail.key.slice(SHARED_INTEGRITY.length)}` as MessageKey
    return [message(key, { ...e.detail.values, name: object.name })]
  }
  const list = errorMessages(e)
  if (list) return [message("gridfinity.worker.objectPrefix", { name: object.name }), ...list]
  const text = e instanceof Error ? e.message : String(e)
  return [message("gridfinity.worker.object.raw", { name: object.name, cause: text.replace(/\.$/, "") })]
}

/** The same parameters fail again, so no retry. */
const DETERMINISTIC: ReadonlySet<FailureStage> = new Set(["input", "solid", "mesh", "oracle"])

/** An IntegrityError becomes the stage's postcondition failure, a BuildError keeps its own; anything else may be transient. */
export function toFailure(e: unknown, at: { operation: number; stage: FailureStage; object?: ObjectRef }): Failure {
  if (e instanceof BuildError) return { ...e.failure, operation: at.operation }
  // Refused parameters: the same request fails again.
  if (e instanceof ValidationError || e instanceof DecodeError) {
    return { operation: at.operation, stage: "input", rule: e instanceof DecodeError ? "worker.input.structure" : "worker.input.params", messages: causeMessages(e), retryable: false }
  }
  const { operation, stage, object } = at
  const messages = object ? objectMessage(object, e) : causeMessages(e)
  const where = object ? { role: object.role, object: object.name } : {}
  if (e instanceof IntegrityError) {
    return { operation, stage, rule: e.rule, ...(e.instance ? { instance: e.instance } : {}), ...where, messages, retryable: !DETERMINISTIC.has(stage) }
  }
  return { operation, stage, ...where, messages, retryable: !DETERMINISTIC.has(stage) }
}

export function transportFailure(operation: number): Failure {
  return { operation, stage: "transport", rule: "worker.transport", messages: WORKER_FAILED, retryable: true }
}

/** An AbortError stays one. */
export function failureOf(e: unknown, operation = 0): Failure {
  if (e instanceof BuildError) return e.failure
  return { operation, stage: "build", messages: causeMessages(e), retryable: true }
}

/** “<entry>”: <failure>, for a set's entry. */
export function entryMessages(entry: string, messages: MessageList): MessageList {
  return [message("gridfinity.worker.entry", { name: entry }), ...messages]
}
