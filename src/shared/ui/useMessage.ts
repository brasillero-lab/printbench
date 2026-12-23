import { useTranslations } from "next-intl"
import type { Message, MessageTranslator } from "@/shared/message"

/** Translates a `Message` from a core or worker in the current language; a plain string (foreign error text) shows as is. */
export function useMessage() {
  const t = useTranslations() as unknown as MessageTranslator
  return (m: Message | string) => (typeof m === "string" ? m : t(m.key, m.values))
}
