import { Note01Icon } from "@hugeicons/core-free-icons"
import { useMessageText } from "./messageText"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import { useState } from "react"

import { Group, Segmented, SwitchField, num } from "./controls"
import { AdvancedGroup, AvailabilityNote } from "./Diagnostics"
import { NumberField } from "./NumberField"
import { useFootOptions, RecessNote } from "./RecessNote"
import { Button } from "@/components/ui/button"
import { ParameterDisclosure } from "@/shared/ui/ParameterDisclosure"
import { DEFAULT_LID, MAX_LID_TRUNCATION, hasWholeCell, lidEnvelope, lidSummary, type LidParams } from "@/tools/gridfinity/core/lid"
import { FOOT_HEIGHT } from "@/tools/gridfinity/core/spec"

export function LidPanel({
  params,
  onChange,
}: {
  params: LidParams
  onChange: (update: (p: LidParams) => LidParams, mergeKey?: string) => void
}) {
  const [notesOpen, setNotesOpen] = useState(false)
  const tm = useMessageText()
  const t = useTranslations("gridfinity.ui.lid")
  const c = useTranslations("gridfinity.ui.common")
  const f = useTranslations("gridfinity.fields.lid")
  const footOptions = useFootOptions()
  const d = DEFAULT_LID
  // The key merges rapid changes to the same fields into one undo step.
  const set = (patch: Partial<LidParams>) => onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const k = params.footDivision
  const snapCells = (v: number) => Math.max(1, Math.round(v * k)) / k
  const env = lidEnvelope(params)
  const receiver = params.top === "receiver"

  return (
    <>
      <Group id="sec-lid-dimensoes" title={c("dimensions")} icon="size">
        <Segmented
          label={f("footDivision")}
          field="lid.footDivision"
          value={String(k)}
          defaultValue={String(d.footDivision)}
          options={[
            { value: "1", label: c("wholeFoot") },
            { value: "2", label: "½" },
            { value: "3", label: "⅓" },
            { value: "4", label: "¼" },
          ]}
          onChange={(v) => {
            const next = Number(v)
            const fit = (c: number) => Math.max(1, Math.round(c * next)) / next
            onChange((p) => ({ ...p, footDivision: next, cellsX: fit(p.cellsX), cellsY: fit(p.cellsY) }), "footDivision")
          }}
        />
        <Segmented
          label={f("footStyle")}
          field="lid.footStyle"
          value={params.footStyle}
          defaultValue={d.footStyle}
          options={footOptions}
          onChange={(v) => set({ footStyle: v })}
        />
        {params.footStyle === "recessed" && <RecessNote footDivision={k} />}
        <NumberField
          label={f("cellsX")}
          unit="u"
          field="lid.cellsX"
          hint={`${num(env.x)} mm`}
          value={params.cellsX}
          defaultValue={d.cellsX}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsX: snapCells(v) })}
        />
        <NumberField
          label={f("cellsY")}
          unit="u"
          field="lid.cellsY"
          hint={`${num(env.y)} mm`}
          value={params.cellsY}
          defaultValue={d.cellsY}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsY: snapCells(v) })}
        />
        <p className="text-xs text-muted-foreground tabular-nums">
          {num(env.x)} × {num(env.y)} × {num(env.z)} mm
        </p>
      </Group>

      <Group id="sec-lid-topo" title={t("top")}>
        <Segmented
          label={f("top")}
          field="lid.top"
          value={params.top}
          defaultValue={d.top}
          options={[
            { value: "receiver", label: t("receiver") },
            { value: "flat", label: t("flat") },
          ]}
          onChange={(v) => set({ top: v })}
        />
        <NumberField
          label={receiver ? f("floorTop") : t("topHeight")}
          unit="mm"
          field="lid.floorTop"
          description={receiver ? t("receiverHint") : t("flatHint", { height: num(FOOT_HEIGHT) })}
          value={params.floorTop}
          defaultValue={d.floorTop}
          min={receiver ? 3 : 5.6}
          max={14}
          step={0.05}
          onChange={(v) => set({ floorTop: v })}
        />
        {receiver && (
          <>
            <SwitchField label={c("magnetHoles")} field="lid.magnets" checked={params.magnets} defaultValue={d.magnets} onChange={(v) => set({ magnets: v })} />
            {params.magnets && !hasWholeCell(params) && <AvailabilityNote field="lid.magnets" action={false} />}
            {params.magnets && hasWholeCell(params) && (
              <NumberField
                label={f("magnetDepth")}
                unit="mm"
                field="lid.magnetDepth"
                value={params.magnetDepth}
                defaultValue={d.magnetDepth}
                min={0.5}
                max={6}
                step={0.1}
                onChange={(v) => set({ magnetDepth: v })}
              />
            )}
            <AdvancedGroup title={c("advancedProfile")} icon="advanced" fields={["lid.profileStart", "lid.topTruncation"]} compare={[params, d]}>
              <NumberField
                label={f("profileStart")}
                unit="mm"
                field="lid.profileStart"
                value={params.profileStart}
                defaultValue={d.profileStart}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => set({ profileStart: v })}
              />
              <NumberField
                label={f("topTruncation")}
                unit="mm"
                field="lid.topTruncation"
                description={t("truncationHint")}
                value={params.topTruncation}
                defaultValue={d.topTruncation}
                min={0.1}
                max={MAX_LID_TRUNCATION}
                step={0.05}
                onChange={(v) => set({ topTruncation: v })}
              />
            </AdvancedGroup>
          </>
        )}
        {!receiver && params.magnets && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xs">{t("magnets")}</span>
            <AvailabilityNote field="lid.magnets" action={false} />
            <Button size="xs" variant="outline" onClick={() => set({ top: "receiver" })}>
              {t("backToReceiver")}
            </Button>
          </div>
        )}
        <ParameterDisclosure
          title={c("technicalNotes")}
          open={notesOpen}
          onOpenChange={setNotesOpen}
          icon={<HugeiconsIcon icon={Note01Icon} strokeWidth={2} className="size-3.5" />}
          contentClassName="gap-1.5"
        >
          {lidSummary(params).map((line) => (
            <p key={tm(line)} className="text-xs leading-snug text-muted-foreground">
              {tm(line)}
            </p>
          ))}
          <p className="text-xs leading-snug text-muted-foreground">
            {t("specNote")}
          </p>
        </ParameterDisclosure>
      </Group>
    </>
  )
}
