import { ValidationError } from "@/shared/errors"
import { IntegrityError } from "@/shared/geometry/mesh"
import type { Message } from "@/shared/message"

/** Sentences shown one after another, joined by a space. */
export type MessageList = readonly Message[]

/** Refused parameters as messages; still a ValidationError, so the worker maps it to an "input" failure. */
export class PartValidationError extends ValidationError {
  readonly messages: MessageList
  constructor(messages: MessageList) {
    super(messages.map((m) => m.key))
    this.messages = messages
  }
}

/** An error whose text is a list of messages; `message` holds only their keys. */
export class MessageError extends Error {
  readonly messages: MessageList
  constructor(messages: MessageList) {
    super(messages.map((m) => m.key).join(" "))
    this.name = "MessageError"
    this.messages = messages
  }
}

/** An IntegrityError (so the failure keeps its rule) whose text is a list of messages. */
export function messageIntegrityError(rule: string, messages: MessageList, instance?: string): IntegrityError {
  return Object.assign(new IntegrityError(rule, messages.map((m) => m.key).join(" "), instance), { messages })
}

/** The messages an error carries, or none for a plain error. */
export function errorMessages(e: unknown): MessageList | null {
  if (e instanceof PartValidationError || e instanceof MessageError) return e.messages
  const list = e instanceof IntegrityError ? (e as IntegrityError & { messages?: MessageList }).messages : undefined
  return Array.isArray(list) ? list : null
}
