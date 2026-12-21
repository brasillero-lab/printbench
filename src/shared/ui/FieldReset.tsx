import { createContext, useContext } from "react"
import { Rotate01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { formatNumber } from "@/shared/format"

/** The editor's `History.isolate`: a field restored to its default is its own undo step. */
export const FieldResetContext = createContext<(apply: () => void) => void>((apply) => apply())

export function measureText(value: number, unit?: string): string {
  const n = formatNumber(value, 4)
  return !unit ? n : unit === "°" ? `${n}°` : `${n} ${unit}`
}

export const switchText = (on: boolean) => (on ? "ligado" : "desligado")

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
  label: string
  /** The default as the user reads it: "120 mm", "Trilho", "ligado". */
  to: string
  modified: boolean
  onReset: () => void
  focusId?: string
}) {
  const isolate = useContext(FieldResetContext)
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
            aria-label={`Restaurar ${label} para ${to}`}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => {
              isolate(onReset)
              if (focusId) document.getElementById(focusId)?.focus()
            }}
          >
            <HugeiconsIcon icon={Rotate01Icon} strokeWidth={2} className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Restaurar para {to}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** Beside a collapsed group's title: something inside it differs from the default. */
export function ModifiedMark() {
  return (
    <span className="inline-flex items-center" title="Há valores alterados aqui">
      <span aria-hidden className="size-1.5 rounded-full bg-primary" />
      <span className="sr-only">(valores alterados)</span>
    </span>
  )
}
