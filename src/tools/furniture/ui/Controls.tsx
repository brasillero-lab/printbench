import { useTranslations } from "next-intl"
import { formatMm, formatNumber } from "@/shared/format"
import type { Message } from "@/shared/message"
import { useMessage } from "@/shared/ui/useMessage"
import { ScrewDialog } from "./ScrewDialog"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import {
  defaults,
  drillInfo,
  insertWallNote,
  ranges,
  type Pull,
  type Issues,
  type Measure,
} from "../core/params"
import { screws, boreKey } from "../core/fasteners"

export function Controls({
  history,
  issues,
}: {
  history: History<Pull>
  issues: Issues
}) {
  const t = useTranslations("furniture.controls")
  const msg = useMessage()
  const { value: p, set } = history
  const { thread, insert, boreDepth } = drillInfo(p)
  const wallNote = insertWallNote(p)
  const field = (key: Measure, label: string, hint?: string) => {
    const error = issues[key]
    const [min, max, step] = ranges[key]
    return (
      <MeasureField
        key={key}
        id={key}
        label={label}
        hint={hint}
        min={min}
        max={max}
        step={step}
        unit={key === "angle" ? "°" : "mm"}
        disabled={key === "fillet" && p.chamfer === 0}
        value={p[key]}
        defaultValue={defaults[key]}
        error={error && msg(error)}
        onChange={(value) => set((prev) => ({ ...prev, [key]: value }), key)}
      />
    )
  }
  return (
    <>
      <ParameterGroup title={t("groups.measures")} icon="size">
        {field("spacing", t("spacing.label"), t("spacing.hint"))}
        {field("height", t("height.label"), t("height.hint"))}
        {field("depth", t("depth.label"), t("depth.hint"))}
        {field("thickness", t("thickness.label"), t("thickness.hint"))}
      </ParameterGroup>
      <ParameterGroup title={t("groups.profile")} icon="advanced">
        {field("taper", t("taper.label"), t("taper.hint"))}
        {field("angle", t("angle.label"), t("angle.hint"))}
        {field("radius", t("radius.label"))}
      </ParameterGroup>
      <ParameterGroup title={t("groups.edges")} icon="layers">
        {field("chamfer", t("chamfer.label"), t("chamfer.hint"))}
        {field(
          "fillet",
          t("fillet.label"),
          p.chamfer === 0 ? t("fillet.disabledHint") : t("fillet.hint")
        )}
      </ParameterGroup>
      <ParameterGroup title={t("groups.mounting")} icon="mount">
        <ScrewDialog
          p={p}
          errors={[issues.boreDepth, issues[boreKey(p)]].filter(
            (m): m is Message => !!m
          )}
          apply={(next) => set(() => next)}
        />
        <p className="text-xs text-muted-foreground">
          {!thread && <>{t("fastening.custom")} </>}
          {insert && boreDepth >= insert.length
            ? t("fastening.insert", {
                diameter: formatNumber(insert.diameter),
                length: formatMm(insert.length),
                free: formatMm(boreDepth - insert.length, 4),
              })
            : insert
              ? t("fastening.checkSocket")
              : screws[p.directThread].auto
                ? t("fastening.checkPilot")
                : t("fastening.tapPilot")}
        </p>
        {wallNote && (
          <p role="note" className="text-xs text-warning">
            {msg(wallNote)}
          </p>
        )}
      </ParameterGroup>
    </>
  )
}
