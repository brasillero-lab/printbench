import { useTranslations } from "next-intl"

import { formatMm } from "@/shared/format"
import { LettersGroup, TextGroup, useSettings } from "@/shared/lettering/controls"
import { plates } from "@/shared/lettering/params"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { defaults, joins, mounts, ranges, SCREWS, screwSizes, shapes, tails, type Issues, type Measure, type Sign } from "../core/params"

const Hint = ({ children }: { children: string }) => <p className="text-xs text-muted-foreground">{children}</p>

const Warning = ({ text }: { text?: string }) =>
  text && (
    <p role="note" className="text-xs text-warning">
      {text}
    </p>
  )

export function Controls({
  history,
  issues,
  tailed,
  warnings = {},
}: {
  history: History<Sign>
  issues: Issues
  /** The text has parts below the line. It reads the font, so the editor works it out. */
  tailed: boolean
  /** What the built sign had to give up, shown beside the field behind it. */
  warnings?: { fused?: string; chamfer?: string; thin?: string }
}) {
  const t = useTranslations("sign.controls")
  const common = useTranslations("lettering.controls")
  const { p, patch, field } = useSettings<Measure, Sign>(history, issues, { defaults, ranges })
  const joined = p.shape === "letters" && p.join === "joined"
  return (
    <>
      <TextGroup
        label={t("textField")}
        history={history}
        issue={issues.text}
        font={defaults.font}
        align={defaults.align}
        field={field}
        spaced={!joined}
        thin={warnings.thin}
      >
        <ChoiceField
          label={t("shape")}
          value={p.shape}
          options={shapes.map((value) => ({
            value,
            label: t(value === "letters" ? "shapeLetters" : value === "plate" ? "shapePlate" : "shapeStand"),
          }))}
          defaultValue={defaults.shape}
          onChange={(shape) => patch({ shape })}
        />
      </TextGroup>
      <ParameterGroup title={t("format")} icon="part">
        {p.shape === "letters" && (
          <>
            <ChoiceField
              label={t("join")}
              value={p.join}
              options={joins.map((value) => ({ value, label: t(value) }))}
              defaultValue={defaults.join}
              hint={t(joined ? "joinedHint" : "looseHint")}
              onChange={(join) => patch({ join })}
            />
            <Warning text={warnings.fused} />
          </>
        )}
        {p.shape === "plate" && (
          <>
            <ChoiceField
              label={t("plate")}
              value={p.plate}
              options={plates.map((value) => ({ value, label: common(value) }))}
              defaultValue={defaults.plate}
              onChange={(plate) => patch({ plate })}
            />
            {field("margin", common("margin"))}
            {field("plateDepth", t("plateDepth"))}
            {p.plate === "rect" && field("radius", common("radius"), common("radiusHint"))}
          </>
        )}
        {p.shape === "stand" && (
          <>
            {field("baseHeight", t("baseHeight"))}
            {field("baseDepth", t("baseDepth"))}
            {field("baseMargin", t("baseMargin"))}
            {field("radius", common("radius"), common("radiusHint"))}
            {tailed && (
              <ChoiceField
                label={t("tails")}
                value={p.tails}
                options={tails.map((value) => ({ value, label: t(value) }))}
                defaultValue={defaults.tails}
                hint={t(p.tails === "show" ? "showHint" : "hideHint")}
                onChange={(tails) => patch({ tails })}
              />
            )}
          </>
        )}
        {(joined || p.shape === "stand") && field("link", t("link"), t("linkHint"))}
      </ParameterGroup>
      <LettersGroup history={history} edge={defaults.edge} field={field} chamfer={warnings.chamfer}>
        {p.shape === "plate" ? field("relief", common("relief")) : field("depth", t("depth"))}
      </LettersGroup>
      {p.shape !== "stand" && (
        <ParameterGroup title={t("mount")} icon="mount">
          {p.shape === "plate" && (
            <ChoiceField
              label={t("method")}
              value={p.mount}
              options={mounts.map((value) => ({ value, label: t(value) }))}
              defaultValue={defaults.mount}
              onChange={(mount) => patch({ mount })}
            />
          )}
          {p.shape === "plate" && p.mount === "screws" ? (
            <ChoiceField
              label={t("screw")}
              value={p.screw}
              options={screwSizes.map((value) => ({ value, label: formatMm(+value) }))}
              defaultValue={defaults.screw}
              hint={t("screwHint", { head: formatMm(SCREWS[p.screw].head) })}
              onChange={(screw) => patch({ screw })}
            />
          ) : (
            <Hint>{t("tapeHint")}</Hint>
          )}
        </ParameterGroup>
      )}
    </>
  )
}
