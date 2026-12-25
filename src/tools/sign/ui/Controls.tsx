import { useTranslations } from "next-intl"

import { formatMm } from "@/shared/format"
import { FontField } from "@/shared/lettering/FontField"
import { textLines } from "@/shared/lettering/layout"
import { TextLinesField } from "@/shared/lettering/TextLinesField"
import { TEXT_ALIGNS } from "@/shared/text/layout"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { useMessage } from "@/shared/ui/useMessage"
import {
  defaults,
  edges,
  joins,
  mounts,
  plates,
  ranges,
  SCREWS,
  screwSizes,
  shapes,
  tails,
  type Issues,
  type Measure,
  type Sign,
} from "../core/params"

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
  const msg = useMessage()
  const { value: p, set } = history
  const patch = (next: Partial<Sign>) => set((prev) => ({ ...prev, ...next }))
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
  const joined = p.shape === "letters" && p.join === "joined"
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
        <FontField label={t("font")} value={p.font} defaultValue={defaults.font} onChange={(font) => patch({ font })} />
        {field("size", t("size"), t("sizeHint"), "mm", warnings.thin)}
        {!joined && field("spacing", t("spacing"), undefined, "%")}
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
              options={plates.map((value) => ({ value, label: t(value) }))}
              defaultValue={defaults.plate}
              onChange={(plate) => patch({ plate })}
            />
            {field("margin", t("margin"))}
            {field("plateDepth", t("plateDepth"))}
            {p.plate === "rect" && field("radius", t("radius"), t("radiusHint"))}
          </>
        )}
        {p.shape === "stand" && (
          <>
            {field("baseHeight", t("baseHeight"))}
            {field("baseDepth", t("baseDepth"))}
            {field("baseMargin", t("baseMargin"))}
            {field("radius", t("radius"), t("radiusHint"))}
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
      <ParameterGroup title={t("letters")} icon="layers">
        {p.shape === "plate" ? field("relief", t("relief")) : field("depth", t("depth"))}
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
