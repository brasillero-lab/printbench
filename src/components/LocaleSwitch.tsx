"use client"

import { TranslateIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { hasLocale, useLocale, useTranslations, type Locale } from "next-intl"
import { useRouter } from "next/navigation"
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
import { LOCALE_COOKIE, routing } from "@/i18n/routing"

// Each language is listed by its own name, whatever the current language.
export const LOCALE_NAMES: Record<Locale, string> = { "pt-BR": "Português (Brasil)", en: "English" }

/**
 * The address stays as it is: the cookie carries the language, and the refresh drops the pages cached in the old one.
 * Navigating with a `locale` as well sent Next 16.5 into an endless prefetch loop.
 */
export function switchLocale(router: { refresh: () => void }, next: Locale) {
  document.cookie = `${LOCALE_COOKIE.name}=${next}; path=/; max-age=${LOCALE_COOKIE.maxAge}; samesite=lax`
  router.refresh()
}

export function useLocaleSwitch() {
  const locale = useLocale()
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const setLocale = (next: Locale) => {
    if (next === locale) return
    startTransition(() => switchLocale(router, next))
  }
  return { locale, setLocale, pending }
}

export function LocaleSwitch({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("app.language")
  const { locale, setLocale, pending } = useLocaleSwitch()
  return (
    <DropdownMenu modal={false}>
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
