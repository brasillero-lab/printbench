import { useTranslations } from "next-intl"
import type { Message } from "@/shared/message"

/** Translates a `Message` from a core or worker in the current language. */
export function useMessage() {
  const t = useTranslations()
  // The key is checked where the message is built; the union of every key is too wide for typed values here.
  return (m: Message) => t(m.key, m.values as never)
}
