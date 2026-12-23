import type { MessageKeys, Messages, NestedKeyOf } from "next-intl"

/** Any full message path, e.g. `sofa.validation.thickness`. */
export type MessageKey = MessageKeys<Messages, NestedKeyOf<Messages>>
// Numbers are formatted before they go in (pt-BR for now), so values print as given.
export type MessageValues = Readonly<Record<string, string | number>>

/** Copy produced outside React (cores, workers): translated where it is shown. Plain data, so it crosses postMessage. */
export interface Message {
  key: MessageKey
  values?: MessageValues
}

/** A whole-catalog translator, cast to this before a call: checking a call against every key's arguments took tsc minutes. */
export type MessageTranslator = (key: MessageKey, values?: MessageValues) => string

export function message(key: MessageKey, values?: MessageValues): Message {
  return values ? { key, values } : { key }
}
