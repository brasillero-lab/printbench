import { createContext, useContext } from "react"
import { Rotate01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { formatNumber } from "@/shared/format"

/** The editor's `History.isolate`: a field restored to its default is its own undo step. */
export const FieldResetContext = createContext<(apply: () => void) => void>((apply) => apply())

export function measureText(value: number, unit?: string): string {
  const n = formatNumber(value, 4)
  return !unit ? n : unit === "°" ? `${n}°` : `${n} ${unit}`
}

/** Floats from a slider or a unit conversion compare equal to the default within a millionth. */
export function differs(value: unknown, fallback: unknown): boolean {
  if (typeof value === "number" && typeof fallback === "number") return !(Math.abs(value - fallback) < 1e-6)
  return !Object.is(value, fallback)
}

/**
 * The ↺ beside a field with a default. The slot is always there, so the field never moves when it appears; it
 * shows only while the value differs. After the reset, focus goes to the field (`focusId`).
 */
export function FieldReset({
  label,
  to,
  modified,
  onReset,
  focusId,
}: {
  /** Absent on a field without a name of its own. */
  label?: string
  /** The default as the user reads it ("120 mm", "Trilho"); a switch passes its default state. */
  to: string | boolean
  modified: boolean
  onReset: () => void
  focusId?: string
}) {
  const t = useTranslations("shared.field")
  const isolate = useContext(FieldResetContext)
  const target = typeof to === "boolean" ? t(to ? "on" : "off") : to
  if (!modified) return <span aria-hidden data-slot="field-reset" className="size-6 shrink-0" />
  return (
    <TooltipProvider delayDuration={350}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            data-slot="field-reset"
            aria-label={t("reset", { label: label ?? t("option"), to: target })}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => {
              isolate(onReset)
              if (focusId) document.getElementById(focusId)?.focus()
            }}
          >
            <HugeiconsIcon icon={Rotate01Icon} strokeWidth={2} className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("resetTo", { to: target })}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** Beside a collapsed group's title: something inside it differs from the default. */
export function ModifiedMark() {
  const t = useTranslations("shared.field")
  return (
    <span data-slot="modified-mark" className="inline-flex items-center" title={t("modified")}>
      <span aria-hidden className="size-1.5 rounded-full bg-primary" />
      <span className="sr-only">{t("modifiedSr")}</span>
    </span>
  )
}
