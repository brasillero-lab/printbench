import { NextIntlClientProvider, useLocale, useMessages } from "next-intl"
import type { ReactNode } from "react"

/** The page's language and copy, read outside drei's Html. */
export function useHtmlIntl() {
  return { locale: useLocale(), messages: useMessages() }
}

/** drei's Html renders its children in a separate React root, which the page's translations don't reach. */
export function HtmlIntl({ intl, children }: { intl: ReturnType<typeof useHtmlIntl>; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={intl.locale} messages={intl.messages}>
      {children}
    </NextIntlClientProvider>
  )
}
