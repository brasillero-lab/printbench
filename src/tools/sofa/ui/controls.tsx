import { useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"

import { ParameterDisclosure } from "@/shared/ui/ParameterDisclosure"
export { ChoiceField as Segmented } from "@/shared/ui/ChoiceField"

/** Opens by itself when one of its fields has an error, so a refused value is never hidden. */
export function Advanced({ flagged, modified = false, children }: { flagged: boolean; modified?: boolean; children: ReactNode }) {
  const t = useTranslations("sofa.editor")
  // Opening for an error latches: fixing the value must not snap the group shut under the user's hand.
  const [open, setOpen] = useState(flagged)
  const [wasFlagged, setWasFlagged] = useState(flagged)
  if (flagged !== wasFlagged) {
    setWasFlagged(flagged)
    if (flagged) setOpen(true)
  }
  const shown = open || flagged
  return (
    <ParameterDisclosure title={t("advanced")} icon="advanced" open={shown} onOpenChange={setOpen} section modified={modified} flagged={flagged}>
      {children}
    </ParameterDisclosure>
  )
}
