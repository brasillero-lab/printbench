import { MessageError } from "@/shared/errors"
import { message, type Message } from "@/shared/message"

/** A worker or client failure as messages, so the editor shows it in the current language. */
export class WorkerFailure extends Error {
  override name = "WorkerFailure"
  readonly messages: readonly Message[]
  constructor(messages: readonly Message[]) {
    super(messages.map((m) => m.key).join(" "))
    this.messages = messages
  }
}

/** Our failures keep their messages; another error's text passes through as it is. */
export function failureMessages(err: unknown): Message[] {
  if (err instanceof WorkerFailure) return [...err.messages]
  if (err instanceof MessageError) return [err.detail]
  if (err instanceof Error && err.message) return [message("opengrid.errors.detail", { detail: err.message })]
  return [message("opengrid.errors.unexpected")]
}
