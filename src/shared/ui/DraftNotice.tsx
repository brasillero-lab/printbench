import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"

export function DraftNotice({ onResume, onDiscard }: { onResume: () => void; onDiscard: () => void }) {
  const t = useTranslations("shared.draft")
  function choose(action: () => void) {
    action()
    document.getElementById("parametros")?.focus({ preventScroll: true })
  }
  return (
    <div
      role="region"
      aria-label={t("label")}
      data-slot="draft-notice"
      className="absolute inset-x-2 top-2 z-20 mx-auto flex w-fit max-w-[calc(100%-1rem)] flex-col gap-2 rounded-lg border bg-card p-3 shadow-md md:top-auto md:right-auto md:bottom-16 md:left-3 md:mx-0"
    >
      <p className="text-control font-semibold">{t("question")}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" onClick={() => choose(onResume)}>
          {t("resume")}
        </Button>
        <Button size="sm" variant="outline" title={t("discardTitle")} onClick={() => choose(onDiscard)}>
          {t("discard")}
        </Button>
      </div>
    </div>
  )
}
