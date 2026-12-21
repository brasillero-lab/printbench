import { Segmented, SwitchField, num } from "./controls"
import { NumberField } from "./NumberField"
import { DEFAULT_HOLE_CHAMFER } from "@/tools/gridfinity/core/conventions"
import type { MagnetStyle } from "@/tools/gridfinity/core/magnets"

export interface MagnetVariant {
  magnetStyle: MagnetStyle
  magnetChamfer: number
  magnetRibDiameter: number
  magnetRibCount: number
}

const STYLE_OPTIONS: { value: MagnetStyle; label: string }[] = [
  { value: "round", label: "Redondo" },
  { value: "ribs", label: "Nervuras" },
  { value: "refined", label: "Lateral" },
  { value: "captive", label: "Cativo" },
]

/** The Ø6 × 2 magnet the spec hole is for. */
const MAGNET_DIAMETER = 6

export function MagnetFields<T extends MagnetVariant>({
  value,
  styles,
  chamferAllowed,
  part,
  defaults,
  onChange,
}: {
  value: T
  styles: readonly MagnetStyle[]
  chamferAllowed: boolean
  part?: "bin" | "baseplate"
  /** What each field's ↺ restores. */
  defaults?: MagnetVariant
  onChange: (patch: Partial<MagnetVariant>) => void
}) {
  const interference = (MAGNET_DIAMETER - value.magnetRibDiameter) / 2
  return (
    <>
      {styles.length > 1 && (
        <Segmented
          label="Tipo de furo do ímã"
          field={part ? `${part}.magnetStyle` : undefined}
          value={value.magnetStyle}
          defaultValue={defaults?.magnetStyle}
          options={STYLE_OPTIONS.filter((o) => styles.includes(o.value))}
          onChange={(v) => onChange({ magnetStyle: v })}
        />
      )}
      {styles.length > 1 && value.magnetStyle === "ribs" && (
        <>
          <NumberField
            label="Ø nas pontas das nervuras"
            unit="mm"
            field={part ? `${part}.magnetRibDiameter` : undefined}
            value={value.magnetRibDiameter}
            defaultValue={defaults?.magnetRibDiameter}
            min={5.5}
            max={6.4}
            step={0.02}
            onChange={(v) => onChange({ magnetRibDiameter: v })}
          />
          <NumberField
            label="Nervuras"
            field={part ? `${part}.magnetRibCount` : undefined}
            value={value.magnetRibCount}
            defaultValue={defaults?.magnetRibCount}
            min={3}
            max={16}
            step={1}
            onChange={(v) => onChange({ magnetRibCount: v })}
          />
          <p className="text-xs text-muted-foreground">
            Fora da spec (furo Ø6,5): nervuras de esmagamento (Ø5,9 ×
            8). Aperto num ímã Ø6: {num(interference, 3)} mm no raio. Ajuste
            para o seu material depois de imprimir um teste.
          </p>
        </>
      )}
      {chamferAllowed && (
        <SwitchField
          label={`Chanfro de entrada (${num(DEFAULT_HOLE_CHAMFER)} mm, 45°)`}
          field={part && !(value.magnetChamfer > 0) ? `${part}.magnetChamfer` : undefined}
          checked={value.magnetChamfer > 0}
          defaultValue={defaults && defaults.magnetChamfer > 0}
          onChange={(v) =>
            onChange({ magnetChamfer: v ? DEFAULT_HOLE_CHAMFER : 0 })
          }
        />
      )}
      {chamferAllowed && value.magnetChamfer > 0 && (
        <NumberField
          label="Chanfro (a mais no raio)"
          unit="mm"
          field={part ? `${part}.magnetChamfer` : undefined}
          value={value.magnetChamfer}
          defaultValue={defaults && (defaults.magnetChamfer > 0 ? defaults.magnetChamfer : DEFAULT_HOLE_CHAMFER)}
          min={0.1}
          max={1.5}
          step={0.05}
          onChange={(v) => onChange({ magnetChamfer: v })}
        />
      )}
    </>
  )
}
