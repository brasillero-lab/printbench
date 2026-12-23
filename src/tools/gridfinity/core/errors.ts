import { MessageError, ValidationError } from "@/shared/errors"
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

/** Refused input; `messages` is the text, `message` keys and values for logs. */
export class DecodeError extends Error {
  override name = "DecodeError"
  readonly messages: MessageList
  constructor(messages: MessageList) {
    super(messages.map((m) => (m.values ? `${m.key} ${JSON.stringify(m.values)}` : m.key)).join(" "))
    this.messages = messages
  }
}

/** Over the computation budget: not an older format. */
export class BudgetError extends DecodeError {
  override name = "BudgetError"
}

/** The messages an error carries (a `MessageError`'s one `Message`, an `IntegrityError` included), or none for a foreign error. */
export function errorMessages(e: unknown): MessageList | null {
  if (e instanceof PartValidationError || e instanceof DecodeError) return e.messages
  if (e instanceof MessageError) return [e.detail]
  return null
}
