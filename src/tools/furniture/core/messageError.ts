import type { Message } from "@/shared/message"

/** An error whose text is a `Message`, translated where it is shown. `message` holds the key for logs. */
export class MessageError extends Error {
  override name = "MessageError"
  readonly msg: Message
  constructor(msg: Message) {
    super(msg.key)
    this.msg = msg
  }
}

/** What a failure shows: its `Message`, a foreign error's own text, or the fallback. */
export function errorMessage(error: unknown, fallback: Message): Message | string {
  if (error instanceof MessageError) return error.msg
  if (error instanceof Error) return error.message
  return fallback
}
