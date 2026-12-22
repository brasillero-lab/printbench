import shared from "../../messages/pt-BR/shared.json"
import type { Message } from "@/shared/message"

// The worker maps it to a non-retryable "input" failure: the same parameters fail again.
export class ValidationError extends Error {
  override name = "ValidationError"
  readonly errors: readonly string[]
  constructor(errors: readonly string[]) {
    super(errors.join(" "))
    this.errors = errors
  }
}

/**
 * The pt-BR source text of a `shared.*` message, with its `{name}` arguments filled in. Only for `Error.message`
 * and for tool pipelines that still carry strings; the UI translates the `Message` itself.
 */
export function sourceText(m: Message): string {
  const [namespace, ...path] = m.key.split(".")
  let node: unknown = namespace === "shared" ? shared : undefined
  for (const part of path) node = (node as Record<string, unknown> | undefined)?.[part]
  if (typeof node !== "string") return m.key
  return node.replace(/\{(\w+)\}/g, (all, name: string) => (m.values && name in m.values ? String(m.values[name]) : all))
}

/** An error whose text is a `Message` (`detail`), translated where it is shown; `message` holds the pt-BR text. */
export class MessageError extends Error {
  readonly detail: Message
  constructor(detail: Message) {
    super(sourceText(detail))
    this.name = "MessageError"
    this.detail = detail
  }
}

/** What a failure shows: its `Message`, a foreign error's own text, or the fallback. */
export function errorMessage(error: unknown, fallback: Message): Message | string {
  if (error instanceof MessageError) return error.detail
  if (error instanceof Error) return error.message
  return fallback
}
