import { formatNumber as num } from "@/shared/format"
import { recessDepth, recessSpan } from "@/tools/gridfinity/core/bin"
import { RECESS_RIM } from "@/tools/gridfinity/core/conventions"

export const FOOT_OPTIONS = [
  { value: "solid", label: "Maciço" },
  { value: "recessed", label: "Econômico" },
] as const

export function RecessNote({ footDivision }: { footDivision: number }) {
  const span = recessSpan({ footDivision })
  if (span <= 0) return null
  return (
    <p className="text-xs text-muted-foreground">
      Cada pé tem um rebaixo de {num(recessDepth({ footDivision }))} mm de profundidade e uma faixa fixa de {num(RECESS_RIM)} mm em contato com a mesa.{" "}
      As rampas de 45° deixam uma ponte de até {num(span)} mm.
    </p>
  )
}
