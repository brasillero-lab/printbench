import { createTranslator, NextIntlClientProvider, type Locale, type Messages } from "next-intl"
import type { ReactNode } from "react"
import en from "../../messages/en"
import ptBR from "../../messages/pt-BR"
import type { Message, MessageTranslator } from "@/shared/message"
import type { Namespace } from "./messages"

export const catalogs: Record<Locale, Messages> = { "pt-BR": ptBR, en: en as Messages }

/** A translator like `useTranslations(namespace)`, for tests that check rendered copy. */
export function translator<N extends Namespace>(namespace: N, locale: Locale = "pt-BR") {
  return createTranslator({ locale, messages: catalogs[locale], namespace })
}

export function IntlProvider({ children, locale = "pt-BR" }: { children: ReactNode; locale?: Locale }) {
  return (
    <NextIntlClientProvider locale={locale} messages={catalogs[locale]}>
      {children}
    </NextIntlClientProvider>
  )
}

/** The text a `Message` shows, pt-BR unless told otherwise. */
export function messageText(m: Message, locale: Locale = "pt-BR"): string {
  const t = createTranslator({ locale, messages: catalogs[locale] }) as unknown as MessageTranslator
  return t(m.key, m.values)
}
