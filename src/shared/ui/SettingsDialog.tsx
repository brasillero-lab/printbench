import { useRef } from "react"

import { useTheme, type Theme } from "@/components/theme-provider"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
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

const DIMENSION_STYLE_OPTIONS: readonly { value: DimensionStyle; label: string; hint: string }[] = [
  { value: "line", label: "Na linha (3D)", hint: "Valores assentados no meio das linhas de cota em 3D" },
  { value: "floating", label: "Flutuante", hint: "Cartões voltados para a tela ao lado da linha" },
]

const THEME_OPTIONS: readonly { value: Theme; label: string }[] = [
  { value: "light", label: "Claro" },
  { value: "dark", label: "Escuro" },
  { value: "system", label: "Sistema" },
]

export interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  focusBed?: boolean
  bedArea: BedArea
  onBedChange: (area: BedArea) => void
}

export function SettingsDialog({ open, onOpenChange, focusBed = false, bedArea, onBedChange }: SettingsDialogProps) {
  const { preferences, setDimensionStyle } = useWorkbenchPreferences()
  const { theme, setTheme } = useTheme()
  const bedSectionRef = useRef<HTMLDivElement>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-5 p-5 sm:max-w-md"
        onOpenAutoFocus={(event) => {
          if (!focusBed) return
          const input = bedSectionRef.current?.querySelector<HTMLInputElement>('input[aria-label="Mesa X (mm)"]')
          if (!input) return
          event.preventDefault()
          input.focus()
          input.select()
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">Configurações da bancada</DialogTitle>
          <DialogDescription>Preferências globais válidas em todas as ferramentas.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <section ref={bedSectionRef} aria-labelledby="settings-bed-title" className="flex flex-col gap-2.5">
            <div>
              <h3 id="settings-bed-title" className="text-sm font-semibold text-foreground">
                Área da mesa
              </h3>
              <p className="text-xs text-muted-foreground">
                Área útil usada para avisos de encaixe, divisão automática e empacotamento por mesa.
              </p>
            </div>
            <BedAreaControl bedArea={bedArea} onChange={onBedChange} />
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tamanhos comuns de mesa">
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
                Medidas no 3D
              </h3>
              <p className="text-xs text-muted-foreground">
                Como os valores numéricos aparecem quando “Medidas” está ligado.
              </p>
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
              {DIMENSION_STYLE_OPTIONS.map((opt) => (
                <ToggleGroupItem
                  key={opt.value}
                  value={opt.value}
                  className="flex h-auto flex-col items-start justify-start gap-0.5 rounded-md border border-border bg-muted/35 p-2.5 text-left whitespace-normal transition-colors hover:border-primary/40 hover:bg-muted/70 data-[state=on]:border-primary data-[state=on]:bg-selection/70 data-[state=on]:text-selection-foreground"
                >
                  <span className="text-(length:--text-control)/4.5 font-semibold">{opt.label}</span>
                  <span className="text-(length:--text-caption)/4 font-normal text-muted-foreground">{opt.hint}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </section>

          <section aria-labelledby="settings-theme-title" className="flex flex-col gap-2.5 border-t pt-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 id="settings-theme-title" className="text-sm font-semibold text-foreground">
                Tema
              </h3>
              <span className="text-(length:--text-caption)/4 text-muted-foreground">Atalho: D</span>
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
              {THEME_OPTIONS.map((opt) => (
                <ToggleGroupItem
                  key={opt.value}
                  value={opt.value}
                  className="h-control rounded-sm text-(length:--text-control)/4.5 font-medium text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-xs"
                >
                  {opt.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
