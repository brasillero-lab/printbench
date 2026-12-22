import type { Metadata } from "next"
import type { ReactNode } from "react"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"

import "@/index.css"
import { ThemeProvider } from "@/components/theme-provider"
import { THEME_STORAGE_KEY } from "@/components/theme-key"
import { routing } from "@/i18n/routing"
import { SHELL_NAMESPACES, pickMessages } from "@/i18n/messages"

// Sets the theme class before the first paint, avoiding a light flash until ThemeProvider's effect.
const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.add(d?"dark":"light")}catch(e){}`

export const metadata: Metadata = {
  title: "printbench",
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }))
}

export const dynamicParams = false

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale()
  const messages = await getMessages()
  return (
    // The class on <html> is set by THEME_SCRIPT before React hydrates.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <NextIntlClientProvider messages={pickMessages(messages, SHELL_NAMESPACES)}>
          <ThemeProvider>{children}</ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
