import { useTranslations } from "next-intl"

import { LettersGroup, TextGroup, useSettings } from "@/shared/lettering/controls"
import { plates } from "@/shared/lettering/params"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { defaults, ranges, sides, type Issues, type Keychain, type Measure } from "../core/params"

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
  const common = useTranslations("lettering.controls")
  const { p, patch, field } = useSettings<Measure, Keychain>(history, issues, { defaults, ranges })
  return (
    <>
      <TextGroup label={t("textField")} history={history} issue={issues.text} font={defaults.font} align={defaults.align} field={field} thin={warnings.thin} />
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
          options={plates.map((value) => ({ value, label: common(value) }))}
          defaultValue={defaults.plate}
          onChange={(plate) => patch({ plate })}
        />
        {field("margin", common("margin"))}
        {p.plate === "rect" && field("radius", common("radius"), common("radiusHint"))}
        {field("plateDepth", t("plateDepth"))}
        {field("bevel", t("bevel"), t("bevelHint"))}
      </ParameterGroup>
      <LettersGroup history={history} edge={defaults.edge} field={field} chamfer={warnings.chamfer}>
        {field("relief", common("relief"))}
      </LettersGroup>
    </>
  )
}
