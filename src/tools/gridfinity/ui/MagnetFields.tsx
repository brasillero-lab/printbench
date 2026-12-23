import { useTranslations } from "next-intl"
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

const STYLES: readonly MagnetStyle[] = ["round", "ribs", "refined", "captive"]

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
  const t = useTranslations("gridfinity.ui.magnet")
  const f = useTranslations("gridfinity.fields.baseplate")
  const interference = (MAGNET_DIAMETER - value.magnetRibDiameter) / 2
  return (
    <>
      {styles.length > 1 && (
        <Segmented
          label={f("magnetStyle")}
          field={part ? `${part}.magnetStyle` : undefined}
          value={value.magnetStyle}
          defaultValue={defaults?.magnetStyle}
          options={STYLES.filter((s) => styles.includes(s)).map((s) => ({ value: s, label: t(`style.${s}`) }))}
          onChange={(v) => onChange({ magnetStyle: v })}
        />
      )}
      {styles.length > 1 && value.magnetStyle === "ribs" && (
        <>
          <NumberField
            label={f("magnetRibDiameter")}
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
            label={f("magnetRibCount")}
            field={part ? `${part}.magnetRibCount` : undefined}
            value={value.magnetRibCount}
            defaultValue={defaults?.magnetRibCount}
            min={3}
            max={16}
            step={1}
            onChange={(v) => onChange({ magnetRibCount: v })}
          />
          <p className="text-xs text-muted-foreground">
            {t("ribNote", { interference: num(interference, 3) })}
          </p>
        </>
      )}
      {chamferAllowed && (
        <SwitchField
          label={t("chamferSwitch", { size: num(DEFAULT_HOLE_CHAMFER) })}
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
          label={t("chamfer")}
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
