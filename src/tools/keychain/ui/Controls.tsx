import { useState } from "react"
import { useTranslations } from "next-intl"

import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { formatCount } from "@/shared/format"
import { textLines } from "@/shared/lettering/layout"
import { LettersGroup, TextGroup, useSettings } from "@/shared/lettering/controls"
import { plates } from "@/shared/lettering/params"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { items, nameOf } from "../core/list"
import { batches, defaults, ranges, sides, type Issues, type Keychain, type Measure } from "../core/params"

export function Controls({
  history,
  issues,
  warnings = {},
  shown = 0,
  line,
  onLine,
}: {
  history: History<Keychain>
  issues: Issues
  /** What the built keychain had to give up, shown beside the field behind it. */
  warnings?: { chamfer?: string; thin?: string; position?: string }
  /** The keychain of the list on screen, from 0. */
  shown?: number
  /** The line of the text that the person is on. */
  line?: number
  /** Moves to another line. */
  onLine?: (line: number) => void
}) {
  const t = useTranslations("keychain.controls")
  const common = useTranslations("lettering.controls")
  const { p, patch, field } = useSettings<Measure, Keychain>(history, issues, { defaults, ranges })
  const each = p.batch === "each"
  const list = items(p)
  // Said aloud only for the arrows. While typing, it would repeat every letter.
  const [stepped, setStepped] = useState(false)
  const step = (by: number) => {
    setStepped(true)
    onLine?.(list[(shown + by + list.length) % list.length].line)
  }
  return (
    <>
      <TextGroup
        label={t(each ? "listField" : "textField")}
        history={history}
        issue={issues.text}
        font={defaults.font}
        align={defaults.align}
        field={field}
        thin={warnings.thin}
        hint={each ? t("listHint") : undefined}
        rows={each ? Array.from({ length: Math.max(0, ...list.map(({ part }) => textLines(part.text).length)) }, () => "") : undefined}
        line={each ? line : undefined}
        shownLine={each ? list[shown]?.line : undefined}
        onLine={(next) => {
          setStepped(false)
          onLine?.(next)
        }}
        before={
          <ChoiceField
            label={t("batch")}
            value={p.batch}
            options={batches.map((value) => ({ value, label: t(value === "one" ? "batchOne" : "batchEach") }))}
            defaultValue={defaults.batch}
            onChange={(batch) => patch({ batch })}
          />
        }
      >
        {each && list.length > 1 && (
          <div role="group" aria-label={t("shownLabel")} className="flex items-center text-xs">
            <span aria-live={stepped ? "polite" : "off"} className="min-w-0 flex-1 truncate">
              {t("shown", { index: formatCount(shown + 1), count: formatCount(list.length), name: nameOf(list[shown].part) })}
            </span>
            <Button variant="ghost" size="icon-sm" aria-label={t("previous")} title={t("previous")} onClick={() => step(-1)}>
              <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={t("next")} title={t("next")} onClick={() => step(1)}>
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} />
            </Button>
          </div>
        )}
      </TextGroup>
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
