import { useTranslations } from "next-intl"
import type { Message } from "@/shared/message"

/** Translates a `Message` from a core or worker in the current language; a plain string (foreign error text) shows as is. */
export function useMessage() {
  const t = useTranslations()
  // The key is checked where the message is built; the union of every key is too wide for typed values here.
  return (m: Message | string) => (typeof m === "string" ? m : t(m.key, m.values as never))
}
