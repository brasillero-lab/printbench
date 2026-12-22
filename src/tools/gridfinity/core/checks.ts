import type { Message } from "@/shared/message"

/** Rules switch on the stable id, never on the message. */
export interface Check<F extends string = string> {
  id: string
  fields: readonly F[]
  message: Message
}

export const messagesOf = (checks: readonly Check[]): Message[] => checks.map((c) => c.message)

export const check = <F extends string>(id: string, fields: readonly F[], message: Message): Check<F> => ({ id, fields, message })
