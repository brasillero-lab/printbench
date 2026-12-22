// Test helpers: the shown text of message lists and of thrown errors.
import type { Locale } from "next-intl"
import { messageText } from "@/i18n/testing"
import type { Message } from "@/shared/message"
import { errorMessages, type MessageList } from "./errors"

export const listText = (list: MessageList, locale?: Locale): string => list.map((m) => messageText(m, locale)).join(" ")

/** A message error's text, a worker failure's text, or else the plain message. */
export function errorText(e: unknown, locale?: Locale): string {
  const list = errorMessages(e) ?? (e as { failure?: { messages?: MessageList } } | null)?.failure?.messages
  return list ? listText(list, locale) : (e as Error).message
}

export function thrownText(f: () => unknown, locale?: Locale): string {
  try {
    f()
  } catch (e) {
    return errorText(e, locale)
  }
  throw new Error("expected a throw")
}

/** A UI translator for tests: plain text passes through, messages and lists are shown in `locale`. */
export const shownText = (m: string | Message | MessageList, locale?: Locale): string =>
  typeof m === "string" ? m : Array.isArray(m) ? listText(m as MessageList, locale) : messageText(m as Message, locale)
