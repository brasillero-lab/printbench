import { useTranslations } from "next-intl"

import { formatNumber as num } from "@/shared/format"
import { recessDepth, recessSpan } from "@/tools/gridfinity/core/bin"
import { RECESS_RIM } from "@/tools/gridfinity/core/conventions"

/** The copy sits in `shared`, because the charger editor doesn't load Gridfinity's catalog. */
export function useFootOptions() {
  const t = useTranslations("shared.feet")
  return [
    { value: "solid", label: t("solid") },
    { value: "recessed", label: t("recessed") },
  ] as const
}

export function RecessNote({ footDivision }: { footDivision: number }) {
  const t = useTranslations("shared.feet")
  const span = recessSpan({ footDivision })
  if (span <= 0) return null
  return (
    <p className="text-xs text-muted-foreground">
      {t("recessNote", { depth: num(recessDepth({ footDivision })), rim: num(RECESS_RIM), span: num(span) })}
    </p>
  )
}
