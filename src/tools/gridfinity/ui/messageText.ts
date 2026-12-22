import { useMessage } from "@/shared/ui/useMessage"
import type { Message } from "@/shared/message"
import type { Diagnostic } from "@/tools/gridfinity/core/project/diagnostics"

/** One message, a list of sentences joined by a space, or text the UI already holds. */
export type ShownText = string | Message | readonly Message[]
export type Translate = (m: ShownText) => string

/** Translates core messages and message lists in the current language. */
export function useMessageText(): Translate {
  const msg = useMessage()
  return (m) => (typeof m === "string" ? m : isList(m) ? m.map(msg).join(" ") : msg(m))
}

function isList(m: Message | readonly Message[]): m is readonly Message[] {
  return Array.isArray(m)
}

/** A diagnostic's head sentence followed by its details. */
export function diagnosticText(d: Pick<Diagnostic, "message" | "details">): readonly Message[] {
  return d.details?.length ? [d.message, ...d.details] : [d.message]
}

/** Same key and values: messages built twice compare equal. */
export function sameMessage(a: Message, b: Message): boolean {
  if (a.key !== b.key) return false
  const av = a.values ?? {}
  const bv = b.values ?? {}
  const keys = Object.keys(av)
  return keys.length === Object.keys(bv).length && keys.every((k) => av[k] === bv[k])
}
