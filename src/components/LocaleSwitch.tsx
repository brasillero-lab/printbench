"use client"

import { TranslateIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { hasLocale, useLocale, useTranslations, type Locale } from "next-intl"
import { useTransition } from "react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { usePathname, useRouter } from "@/i18n/navigation"
import { routing } from "@/i18n/routing"

// Each language is listed by its own name, whatever the current language.
export const LOCALE_NAMES: Record<Locale, string> = { "pt-BR": "Português (Brasil)", en: "English" }

type LocaleRouter = Pick<ReturnType<typeof useRouter>, "replace" | "refresh">

/** Same address and query: the new language goes into the cookie, and the page stays mounted while it reloads its messages. */
export function switchLocale(router: LocaleRouter, pathname: string, search: string, next: Locale) {
  router.replace({ pathname, query: Object.fromEntries(new URLSearchParams(search)) }, { locale: next })
  router.refresh()
}

export function useLocaleSwitch() {
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const setLocale = (next: Locale) => {
    if (next === locale) return
    startTransition(() => switchLocale(router, pathname, window.location.search, next))
  }
  return { locale, setLocale, pending }
}

export function LocaleSwitch({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("app.language")
  const { locale, setLocale, pending } = useLocaleSwitch()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size={compact ? "icon" : "icon-lg"} aria-label={t("label")} title={t("label")} aria-busy={pending}>
          <HugeiconsIcon icon={TranslateIcon} className={compact ? "size-4.5" : "size-5"} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={locale} onValueChange={(value) => hasLocale(routing.locales, value) && setLocale(value)}>
          {routing.locales.map((id) => (
            <DropdownMenuRadioItem key={id} value={id} lang={id}>
              {LOCALE_NAMES[id]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
