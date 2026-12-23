import { useTranslations } from "next-intl"
import { Segmented } from "./controls"
import { NumberField } from "./NumberField"
import { DEFAULT_WALL_CUTOUT, type WallCutout } from "@/tools/gridfinity/core/cutouts"

export function CutoutFields({
  cutout,
  onChange,
  widthLabel,
  defaults = DEFAULT_WALL_CUTOUT,
}: {
  cutout: WallCutout
  onChange: (patch: Partial<WallCutout>) => void
  widthLabel?: string
  /** What each field's ↺ restores. */
  defaults?: WallCutout
}) {
  const t = useTranslations("gridfinity.ui.cutout")
  return (
    <>
      <Segmented
        label={t("widthIn")}
        value={cutout.widthUnit}
        defaultValue={defaults.widthUnit}
        options={[
          { value: "fraction", label: widthLabel ?? t("wallFraction") },
          { value: "mm", label: "mm" },
        ]}
        onChange={(v) => onChange({ widthUnit: v, width: v === "fraction" ? DEFAULT_WALL_CUTOUT.width : 20 })}
      />
      <NumberField
        label={t("width")}
        unit={cutout.widthUnit === "mm" ? "mm" : "×"}
        value={cutout.width}
        defaultValue={cutout.widthUnit === defaults.widthUnit ? defaults.width : cutout.widthUnit === "fraction" ? DEFAULT_WALL_CUTOUT.width : 20}
        min={cutout.widthUnit === "mm" ? 2 : 0.05}
        max={cutout.widthUnit === "mm" ? 120 : 1}
        step={cutout.widthUnit === "mm" ? 0.5 : 0.05}
        onChange={(v) => onChange({ width: v })}
      />
      <Segmented
        label={t("depthIn")}
        value={cutout.depthUnit}
        defaultValue={defaults.depthUnit}
        options={[
          { value: "fraction", label: t("depthFraction") },
          { value: "mm", label: t("depthMm") },
        ]}
        onChange={(v) => onChange({ depthUnit: v, depth: v === "fraction" ? DEFAULT_WALL_CUTOUT.depth : 10 })}
      />
      <NumberField
        label={t("depth")}
        unit={cutout.depthUnit === "mm" ? "mm" : "×"}
        value={cutout.depth}
        defaultValue={cutout.depthUnit === defaults.depthUnit ? defaults.depth : cutout.depthUnit === "fraction" ? DEFAULT_WALL_CUTOUT.depth : 10}
        min={cutout.depthUnit === "mm" ? 1 : 0.05}
        max={cutout.depthUnit === "mm" ? 100 : 1}
        step={cutout.depthUnit === "mm" ? 0.5 : 0.05}
        onChange={(v) => onChange({ depth: v })}
      />
      <NumberField label={t("radius")} unit="mm" value={cutout.radius} defaultValue={defaults.radius} min={0} max={15} step={0.5} onChange={(v) => onChange({ radius: v })} />
      <NumberField
        label={t("offset")}
        unit="mm"
        value={cutout.offset}
        defaultValue={defaults.offset}
        min={-100}
        max={100}
        step={0.5}
        onChange={(v) => onChange({ offset: v })}
      />
    </>
  )
}
