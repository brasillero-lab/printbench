import type { Metadata } from "next"
import type { ReactNode } from "react"

import "@/index.css"
import { ThemeProvider } from "@/components/theme-provider"
import { THEME_STORAGE_KEY } from "@/components/theme-key"

// Sets the theme class before the first paint, avoiding a light flash until ThemeProvider's effect.
const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.add(d?"dark":"light")}catch(e){}`

export const metadata: Metadata = {
  title: "printbench",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The class on <html> is set by THEME_SCRIPT before React hydrates.
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  )
}
