"use client"

import { Moon02Icon, Sun02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"

export function Brand({ compact = false, iconOnly = false, href = "/" }: { compact?: boolean; iconOnly?: boolean; href?: string }) {
  return (
    <Link
      href={href}
      aria-label="printbench · Todas as ferramentas"
      title="printbench™ · Início"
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
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Button
      variant="ghost"
      size={compact ? "icon" : "icon-lg"}
      aria-label="Alternar tema"
      aria-keyshortcuts="D"
      title="Alternar tema (D)"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <HugeiconsIcon icon={Sun02Icon} className={compact ? "hidden size-4.5 dark:block" : "hidden size-5 dark:block"} />
      <HugeiconsIcon icon={Moon02Icon} className={compact ? "size-4.5 dark:hidden" : "size-5 dark:hidden"} />
    </Button>
  )
}

export function SkipLink({ href, children }: { href: string; children: string }) {
  return <a href={href} className="sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:not-sr-only focus:rounded-md focus:bg-card focus:p-3">{children}</a>
}

export function HubHeader() {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3 md:px-8">
        <Brand />
        <ThemeSwitch />
      </div>
    </header>
  )
}

export function HubError({ missing = false }: { missing?: boolean }) {
  return (
    <>
      <HubHeader />
      <main className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-5 py-12 md:px-8">
        <h1 className="text-2xl font-semibold tracking-tight">
          {missing ? "Página não encontrada" : "Não foi possível abrir a página"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {missing ? "Este endereço não existe no printbench." : "Se estiver sem conexão, reconecte-se e tente carregar a página novamente."}
        </p>
        <div className="flex flex-wrap gap-2">
          {!missing && <Button onClick={() => window.location.reload()}>Recarregar página</Button>}
          <Button asChild variant={missing ? "default" : "outline"}><Link href="/">Voltar às ferramentas</Link></Button>
        </div>
      </main>
    </>
  )
}
