import { useTranslations } from "next-intl"
import { formatMm } from "@/shared/format"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { useMessage } from "@/shared/ui/useMessage"
import {
  defaults,
  dimensions,
  fills,
  mounts,
  profiles,
  ranges,
  type Holder,
  type Issues,
  type Measure,
} from "../core/params"

export function Controls({
  history,
  issues,
}: {
  history: History<Holder>
  issues: Issues
}) {
  const t = useTranslations("cables.controls")
  const msg = useMessage()
  const { value: p, set } = history
  const open = p.profile === "open"
  const screws = p.mount === "screws"
  const valid = !Object.keys(issues).length
  function field(key: Measure, hint?: string) {
    const [min, max, step] = ranges[key]
    const error = issues[key]
    return (
      <MeasureField
        id={key}
        label={t(key)}
        value={p[key]}
        min={min}
        max={max}
        step={step}
        unit={key === "count" ? undefined : "mm"}
        hint={hint}
        defaultValue={defaults[key]}
        error={error && msg(error)}
        onChange={(value) => set((prev) => ({ ...prev, [key]: value }), key)}
      />
    )
  }
  return (
    <>
      <ParameterGroup title={t("channels")} icon="connect">
        <ChoiceField
          label={t("profile")}
          value={p.profile}
          options={profiles.map((value) => ({ value, label: t(value) }))}
          defaultValue={defaults.profile}
          onChange={(profile) => set((prev) => ({ ...prev, profile }))}
        />
        {field("count")}
        {field("diameter", t("measure"))}
        {open ? (
          <p className="text-xs text-muted-foreground">{t("openHint")}</p>
        ) : (
          field("opening", t("entryHint"))
        )}
      </ParameterGroup>
      <ParameterGroup title={t("body")} icon="size">
        <ChoiceField
          label={t("fill")}
          value={p.fill}
          options={fills.map((value) => ({ value, label: t(value) }))}
          defaultValue={defaults.fill}
          onChange={(fill) => set((prev) => ({ ...prev, fill }))}
        />
        {p.fill === "hollow" && field("wall")}
        {field("web", t("webHint"))}
        {field("extension", t("extensionHint"))}
        {field("height", t("heightHint"))}
      </ParameterGroup>
      <ParameterGroup title={t("mount")} icon="mount">
        <ChoiceField
          label={t("method")}
          value={p.mount}
          options={mounts.map((value) => ({ value, label: t(value) }))}
          defaultValue={defaults.mount}
          onChange={(mount) => set((prev) => ({ ...prev, mount }))}
        />
        {screws && field("bore", t("boreHint"))}
        <p className="text-xs text-muted-foreground">
          {screws
            ? valid &&
              t("spacing", { spacing: formatMm(dimensions(p).spacing) })
            : t("tapeHint")}
        </p>
      </ParameterGroup>
    </>
  )
}
