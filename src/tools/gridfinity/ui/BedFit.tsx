import { useTranslations } from "next-intl"
import { useDiagnostics } from "./diagnosticsContext"
import { Button } from "@/components/ui/button"
import { diagnosticText, useMessageText } from "./messageText"

/** `zip`: the export menu offers one 3MF per bed for this part. */
export function BedFitNotice({ zip, onExportPlain, disabled, exporting }: { zip: boolean; onExportPlain: () => void; disabled: boolean; exporting: boolean }) {
  const t = useTranslations("gridfinity.ui.bedFit")
  const common = useTranslations("shared.editor")
  const ui = useDiagnostics()
  const text = useMessageText()
  const a = ui.analysis
  const ds = a ? a.diagnostics.filter((d) => d.rule === "project.bed") : []
  if (!ds.length) return null
  return (
    <div
      className="flex max-h-36 flex-col gap-1.5 overflow-y-auto rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs leading-snug text-warning"
      role="note"
      aria-label={common("bedFit")}
    >
      {ds.map((d) => {
        const repairs = (d.repairs ?? []).map((id) => a!.repairs.find((r) => r.id === id)).filter((r) => !!r)
        return (
          <div key={`${d.rule}#${d.instance}`} className="flex flex-col gap-1.5">
            <span>
              {text(diagnosticText(d))}
              {zip && ` ${t("zipUnavailable")}`}
            </span>
            <span className="flex flex-wrap gap-1.5">
              {repairs.map((r, index) => (
                <Button
                  key={r.id}
                  size="xs"
                  variant={index === 0 ? "secondary" : "outline"}
                  className={
                    index === 0
                      ? "border border-border/80 font-medium text-foreground shadow-2xs"
                      : "bg-background text-foreground"
                  }
                  onClick={() => ui.applyRepair(r)}
                >
                  {text(r.label)}
                </Button>
              ))}
              {zip && (
                <Button size="xs" variant="outline" className="bg-background text-foreground" disabled={disabled} busy={exporting} onClick={onExportPlain}>
                  {t("exportPlain")}
                </Button>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}
