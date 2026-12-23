import { messageText } from "@/i18n/testing"
import type { Message } from "@/shared/message"
import { MessageError } from "@/shared/errors"

/** pt-BR text of an optional `Message`, for literal expectations. */
export const text = (m: Message | null | undefined) => (m ? messageText(m) : m)

export const texts = (issues: Record<string, Message | undefined>) =>
  Object.fromEntries(Object.entries(issues).map(([k, m]) => [k, text(m)]))

/** The pt-BR text a call throws, or "" if it returns. */
export function thrown(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    return e instanceof MessageError ? messageText(e.detail) : String(e)
  }
  return ""
}
