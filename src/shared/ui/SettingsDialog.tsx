import { hasLocale, useTranslations } from "next-intl"
import { useRef } from "react"

import { LOCALE_NAMES, useLocaleSwitch } from "@/components/LocaleSwitch"
import { useTheme, type Theme } from "@/components/theme-provider"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { routing } from "@/i18n/routing"
import { BedAreaControl } from "@/shared/bed/BedAreaControl"
import { type BedArea } from "@/shared/bed/bedArea"
import type { DimensionStyle } from "@/shared/preferences/preferences"
import { useWorkbenchPreferences } from "@/shared/preferences/usePreferences"

export const BED_PRESETS: readonly { label: string; area: BedArea }[] = [
  { label: "180 × 180", area: { bedWidth: 180, bedDepth: 180 } },
  { label: "220 × 220", area: { bedWidth: 220, bedDepth: 220 } },
  { label: "256 × 256", area: { bedWidth: 256, bedDepth: 256 } },
  { label: "260 × 260", area: { bedWidth: 260, bedDepth: 260 } },
  { label: "300 × 300", area: { bedWidth: 300, bedDepth: 300 } },
]

const DIMENSION_STYLES: readonly DimensionStyle[] = ["line", "floating"]

const THEMES: readonly Theme[] = ["light", "dark", "system"]

const SEGMENT_CLASS =
  "h-control rounded-sm text-(length:--text-control)/4.5 font-medium text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-xs"

export interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  focusBed?: boolean
  bedArea: BedArea
  onBedChange: (area: BedArea) => void
}

export function SettingsDialog({ open, onOpenChange, focusBed = false, bedArea, onBedChange }: SettingsDialogProps) {
  const t = useTranslations("shared.settings")
  const { preferences, setDimensionStyle } = useWorkbenchPreferences()
  const { theme, setTheme } = useTheme()
  const bedSectionRef = useRef<HTMLDivElement>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-5 p-5 sm:max-w-md"
        onOpenAutoFocus={(event) => {
          if (!focusBed) return
          const input = bedSectionRef.current?.querySelector<HTMLInputElement>('input[data-bed-axis="x"]')
          if (!input) return
          event.preventDefault()
          input.focus()
          input.select()
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <section ref={bedSectionRef} aria-labelledby="settings-bed-title" className="flex flex-col gap-2.5">
            <div>
              <h3 id="settings-bed-title" className="text-sm font-semibold text-foreground">
                {t("bed.title")}
              </h3>
              <p className="text-xs text-muted-foreground">{t("bed.description")}</p>
            </div>
            <BedAreaControl bedArea={bedArea} onChange={onBedChange} />
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("bed.presets")}>
              {BED_PRESETS.map((preset) => {
                const active = preset.area.bedWidth === bedArea.bedWidth && preset.area.bedDepth === bedArea.bedDepth
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onBedChange(preset.area)}
                    className={
                      active
                        ? "inline-flex h-7 items-center rounded-sm border border-primary/40 bg-selection px-2 text-xs font-semibold text-selection-foreground tabular-nums transition-colors"
                        : "inline-flex h-7 items-center rounded-sm border border-border bg-muted/50 px-2 text-xs font-medium text-foreground tabular-nums transition-colors hover:border-primary/40 hover:bg-muted"
                    }
                  >
                    {preset.label} mm
                  </button>
                )
              })}
            </div>
          </section>

          <section aria-labelledby="settings-3d-title" className="flex flex-col gap-2.5 border-t pt-4">
            <div>
              <h3 id="settings-3d-title" className="text-sm font-semibold text-foreground">
                {t("dimensions.title")}
              </h3>
              <p className="text-xs text-muted-foreground">{t("dimensions.description")}</p>
            </div>
            <ToggleGroup
              type="single"
              value={preferences.dimensionStyle}
              onValueChange={(value) => {
                if (value === "line" || value === "floating") setDimensionStyle(value)
              }}
              aria-labelledby="settings-3d-title"
              className="grid w-full grid-cols-2 gap-2"
            >
              {DIMENSION_STYLES.map((style) => (
                <ToggleGroupItem
                  key={style}
                  value={style}
                  className="flex h-auto flex-col items-start justify-start gap-0.5 rounded-md border border-border bg-muted/35 p-2.5 text-left whitespace-normal transition-colors hover:border-primary/40 hover:bg-muted/70 data-[state=on]:border-primary data-[state=on]:bg-selection/70 data-[state=on]:text-selection-foreground"
                >
                  <span className="text-(length:--text-control)/4.5 font-semibold">{t(`dimensions.${style}`)}</span>
                  <span className="text-(length:--text-caption)/4 font-normal text-muted-foreground">{t(`dimensions.${style}Hint`)}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </section>

          <section aria-labelledby="settings-theme-title" className="flex flex-col gap-2.5 border-t pt-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 id="settings-theme-title" className="text-sm font-semibold text-foreground">
                {t("theme.title")}
              </h3>
              <span className="text-(length:--text-caption)/4 text-muted-foreground">{t("theme.shortcut")}</span>
            </div>
            <ToggleGroup
              type="single"
              value={theme}
              onValueChange={(value) => {
                if (value === "light" || value === "dark" || value === "system") setTheme(value)
              }}
              aria-labelledby="settings-theme-title"
              className="grid w-full grid-cols-3 gap-1 rounded-md bg-muted p-1"
            >
              {THEMES.map((value) => (
                <ToggleGroupItem key={value} value={value} className={SEGMENT_CLASS}>
                  {t(`theme.${value}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </section>

          <LanguageSettings />
        </div>
      </DialogContent>
    </Dialog>
  )
}

// Inside the dialog's content, so the router is read only while the dialog is open.
export function LanguageSettings() {
  const t = useTranslations("shared.settings.language")
  const { locale, setLocale, pending } = useLocaleSwitch()
  return (
    <section aria-labelledby="settings-language-title" className="flex flex-col gap-2.5 border-t pt-4">
      <h3 id="settings-language-title" className="text-sm font-semibold text-foreground">
        {t("title")}
      </h3>
      <ToggleGroup
        type="single"
        value={locale}
        onValueChange={(value) => {
          if (hasLocale(routing.locales, value)) setLocale(value)
        }}
        aria-labelledby="settings-language-title"
        aria-busy={pending}
        className="grid w-full grid-cols-2 gap-1 rounded-md bg-muted p-1"
      >
        {routing.locales.map((id) => (
          <ToggleGroupItem key={id} value={id} lang={id} className={SEGMENT_CLASS}>
            {LOCALE_NAMES[id]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </section>
  )
}
