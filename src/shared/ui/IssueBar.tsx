import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Alert02Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { formatCount } from "@/shared/format"

interface Props {
  messages: readonly string[]
  onFix?: (index: number) => void
  children: ReactNode
}

export function IssueBar({ messages, onFix, children }: Props) {
  const t = useTranslations("shared.issues")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const bar = useRef<HTMLDivElement>(null)
  const movedFocus = useRef(false)
  const title = t("count", { count: messages.length, formatted: formatCount(messages.length) })
  const selected = active < messages.length ? active : 0
  const current = messages[selected]

  useLayoutEffect(() => {
    const panel = bar.current?.closest("aside")
    if (!panel) return
    const sync = () => {
      const input = document.activeElement?.closest('[aria-invalid="true"]')
      if (!input || !panel.contains(input)) return
      const ids = input.getAttribute("aria-describedby")?.split(/\s+/) ?? []
      const descriptions = ids.map((id) => document.getElementById(id)?.textContent)
      const index = messages.findIndex((message) => descriptions.includes(message))
      if (index !== -1) setActive(index)
    }
    sync()
    panel.addEventListener("focusin", sync)
    return () => panel.removeEventListener("focusin", sync)
  }, [messages])

  return (
    <div ref={bar} data-slot="issue-bar" className="flex h-action shrink-0 items-center gap-1 rounded-lg border border-destructive/40 bg-destructive/5 pr-1.5 text-xs text-destructive">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-slot="issue-trigger"
            aria-label={t("trigger", { title })}
            aria-description={messages.join(" ")}
            title={current}
            className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left hover:bg-destructive/5 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <HugeiconsIcon aria-hidden icon={Alert02Icon} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <strong className="block font-semibold">{title}</strong>
              <span className="block truncate">{current}</span>
            </span>
            <HugeiconsIcon aria-hidden icon={ArrowUp01Icon} className="size-4 shrink-0" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t("panel")}
          side="top"
          align="start"
          collisionPadding={10}
          className="max-h-[min(55dvh,var(--radix-popover-content-available-height))] w-[min(21rem,calc(100vw-1.5rem))] gap-2 overflow-y-auto overscroll-contain p-3"
          onClick={(event) => {
            if (!(event.target instanceof Element && event.target.closest("button"))) return
            movedFocus.current = true
            setOpen(false)
          }}
          onCloseAutoFocus={(event) => {
            if (movedFocus.current) event.preventDefault()
            movedFocus.current = false
          }}
        >
          <strong className="text-control font-semibold">{t("blocked")}</strong>
          {children}
        </PopoverContent>
      </Popover>
      {onFix && <Button size="sm" variant="outline" className="shrink-0 text-destructive" onClick={() => onFix(selected)}>{t("fix")}</Button>}
    </div>
  )
}
