import { useTranslations } from "next-intl"

import { FontField } from "@/shared/lettering/FontField"
import { textLines } from "@/shared/lettering/layout"
import { TextLinesField } from "@/shared/lettering/TextLinesField"
import { TEXT_ALIGNS } from "@/shared/text/layout"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { useMessage } from "@/shared/ui/useMessage"
import { defaults, edges, plates, ranges, sides, type Issues, type Keychain, type Measure } from "../core/params"

export function Controls({
  history,
  issues,
  warnings = {},
}: {
  history: History<Keychain>
  issues: Issues
  /** What the built keychain had to give up, shown beside the field behind it. */
  warnings?: { chamfer?: string; thin?: string; position?: string }
}) {
  const t = useTranslations("keychain.controls")
  const msg = useMessage()
  const { value: p, set } = history
  const patch = (next: Partial<Keychain>) => set((prev) => ({ ...prev, ...next }))
  function field(key: Measure, label: string, hint?: string, unit = "mm", note?: string | null) {
    const [min, max, step] = ranges[key]
    const error = issues[key]
    return (
      <MeasureField
        id={key}
        label={label}
        value={p[key]}
        min={min}
        max={max}
        step={step}
        unit={unit}
        hint={hint}
        note={note}
        defaultValue={defaults[key]}
        error={error && msg(error)}
        onChange={(value) => set((prev) => ({ ...prev, [key]: value }), key)}
      />
    )
  }
  return (
    <>
      <ParameterGroup title={t("text")} icon="text">
        <TextLinesField
          id="text"
          label={t("textField")}
          hint={t("textHint")}
          value={p.text}
          error={issues.text && msg(issues.text)}
          onChange={(text) => set((prev) => ({ ...prev, text }), "text")}
        />
        <FontField label={t("font")} value={p.font} defaultValue={defaults.font} onChange={(font) => patch({ font })} />
        {field("size", t("size"), t("sizeHint"), "mm", warnings.thin)}
        {field("spacing", t("spacing"), undefined, "%")}
        {textLines(p.text).length > 1 && (
          <>
            {field("leading", t("leading"), undefined, "%")}
            <ChoiceField
              label={t("align")}
              value={p.align}
              options={TEXT_ALIGNS.map((value) => ({ value, label: t(value) }))}
              defaultValue={defaults.align}
              onChange={(align) => patch({ align })}
            />
          </>
        )}
      </ParameterGroup>
      <ParameterGroup title={t("ring")} icon="connect">
        <ChoiceField
          label={t("side")}
          value={p.side}
          options={sides.map((value) => ({
            value,
            label: t(value === "left" ? "sideLeft" : value === "top" ? "sideTop" : "sideRight"),
          }))}
          defaultValue={defaults.side}
          // The same share of another side can be the opposite corner.
          onChange={(side) => patch({ side, position: defaults.position })}
        />
        {field("position", t("position"), t(p.side === "top" ? "positionTop" : "positionLeft"), "%", warnings.position)}
        {field("hole", t("hole"), t("holeHint"))}
        {field("wall", t("wall"))}
      </ParameterGroup>
      <ParameterGroup title={t("plateGroup")} icon="part">
        <ChoiceField
          label={t("plate")}
          value={p.plate}
          options={plates.map((value) => ({ value, label: t(value) }))}
          defaultValue={defaults.plate}
          onChange={(plate) => patch({ plate })}
        />
        {field("margin", t("margin"))}
        {p.plate === "rect" && field("radius", t("radius"), t("radiusHint"))}
        {field("plateDepth", t("plateDepth"))}
        {field("bevel", t("bevel"), t("bevelHint"))}
      </ParameterGroup>
      <ParameterGroup title={t("letters")} icon="layers">
        {field("relief", t("relief"))}
        <ChoiceField
          label={t("edge")}
          value={p.edge}
          options={edges.map((value) => ({ value, label: t(value) }))}
          defaultValue={defaults.edge}
          hint={p.edge === "balloon" ? t("balloonHint") : undefined}
          onChange={(edge) => patch({ edge })}
        />
        {p.edge === "chamfer" && field("chamfer", t("chamferWidth"), undefined, "mm", warnings.chamfer ?? null)}
        {field("thicken", t("thicken"), t("thickenHint"))}
      </ParameterGroup>
    </>
  )
}
