"use client"

import { Moon02Icon, Sun02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import Link from "next/link"
import type { MouseEvent } from "react"

import { LocaleSwitch } from "@/components/LocaleSwitch"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"

export function Brand({ compact = false, iconOnly = false, href = "/" }: { compact?: boolean; iconOnly?: boolean; href?: string }) {
  const t = useTranslations("app.brand")
  return (
    <Link
      href={href}
      aria-label={t("label")}
      title={t("title")}
      className={
        iconOnly
          ? "inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted"
          : "flex shrink-0 items-center gap-2 rounded-md text-lg font-semibold tracking-tight"
      }
    >
      <svg aria-hidden="true" viewBox="0 0 32 32" className={iconOnly ? "size-6 fill-primary" : "size-8 fill-primary"}>
        <path d="M16 1 31 9 16 17 1 9ZM1 13l15 8 15-8v5l-15 8-15-8Z" />
        <path opacity=".6" d="m1 22 15 8 15-8v3l-15 7-15-7Z" />
      </svg>
      {!iconOnly && (
        <span className={compact ? "hidden lg:inline" : undefined}>
          printbench
          <sup className="ml-0.5 align-super text-[0.55em] leading-none font-medium opacity-70" aria-hidden="true">™</sup>
        </span>
      )}
    </Link>
  )
}

export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("app.theme")
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Button
      variant="ghost"
      size={compact ? "icon" : "icon-lg"}
      aria-label={t("toggle")}
      aria-keyshortcuts="D"
      title={t("toggleTitle")}
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <HugeiconsIcon icon={Sun02Icon} className={compact ? "hidden size-4.5 dark:block" : "hidden size-5 dark:block"} />
      <HugeiconsIcon icon={Moon02Icon} className={compact ? "size-4.5 dark:hidden" : "size-5 dark:hidden"} />
    </Button>
  )
}

export function SkipLink({ href, children }: { href: `#${string}`; children: string }) {
  // Following the address would add a step to the history, and going back to it from another page doesn't open the editor.
  const skip = (e: MouseEvent) => {
    const target = document.getElementById(href.slice(1))
    if (!target || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    target.focus()
    target.scrollIntoView({ block: "nearest" })
  }
  return <a href={href} onClick={skip} className="sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:not-sr-only focus:rounded-md focus:bg-card focus:p-3">{children}</a>
}

export function HubHeader() {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3 md:px-8">
        <Brand />
        <div className="flex items-center gap-1">
          <LocaleSwitch />
          <ThemeSwitch />
        </div>
      </div>
    </header>
  )
}

export function HubError({ missing = false }: { missing?: boolean }) {
  const t = useTranslations("app.error")
  return (
    <>
      <HubHeader />
      <main className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-5 py-12 md:px-8">
        <h1 className="text-2xl font-semibold tracking-tight">
          {missing ? t("missingTitle") : t("failedTitle")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {missing ? t("missingBody") : t("failedBody")}
        </p>
        <div className="flex flex-wrap gap-2">
          {!missing && <Button onClick={() => window.location.reload()}>{t("reload")}</Button>}
          <Button asChild variant={missing ? "default" : "outline"}><Link href="/">{t("back")}</Link></Button>
        </div>
      </main>
    </>
  )
}
