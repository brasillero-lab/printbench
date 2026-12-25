import { useTranslations } from "next-intl"
import { Group, Segmented, SwitchField, num } from "./controls"
import { AdvancedGroup, FieldAnchor, FieldMessages } from "./Diagnostics"
import { useDiagnostics, useFieldAnchor } from "./diagnosticsContext"
import { NumberField } from "./NumberField"
import { FieldReset } from "@/shared/ui/FieldReset"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { BaseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, baseplateMountHoles, joinMethodOf, withBedArea, type BaseplateParams, type JoinMethod } from "@/tools/gridfinity/core/baseplate"
import type { BedArea } from "@/shared/bed/bedArea"
import { butterflyGeometry, joinFitText } from "@/tools/gridfinity/core/joints"
import { kitMisfits, misfitMessage } from "@/tools/gridfinity/core/project/bedFit"
import { fieldKey } from "@/tools/gridfinity/core/project/diagnostics"
import { useMessageText } from "./messageText"
import type { MountCells, MountStyle } from "@/tools/gridfinity/core/mount"

const JOIN_METHODS: readonly JoinMethod[] = ["auto", "butterfly", "clip", "pins", "screws", "none"]

const JOIN_FIELDS = new Set([
  "baseplate.joinMethod",
  "baseplate.joinMax",
  "baseplate.butterflyLength",
  "baseplate.butterflyWidth",
  "baseplate.butterflyNeck",
  "baseplate.butterflyThickness",
  "baseplate.butterflyAngle",
  "baseplate.butterflyTolerance",
  "baseplate.clipSize",
  "baseplate.clipClearance",
  "baseplate.clipAperto",
  "baseplate.pinDepth",
  "baseplate.pinHole",
  "baseplate.screwsPerCell",
  "baseplate.screwHole",
  "baseplate.minWall",
])

function JoinMethodSelect({ value, fallback, onChange }: { value: JoinMethod; fallback: JoinMethod; onChange: (v: JoinMethod) => void }) {
  const t = useTranslations("gridfinity.ui.split")
  const f = useTranslations("gridfinity.fields.baseplate")
  const c = useTranslations("gridfinity.ui.common")
  const { id, invalid, describedBy } = useFieldAnchor("baseplate.joinMethod")
  return (
    <>
      <div className="flex items-center gap-1">
      <NativeSelect
        id={id}
        size="sm"
        className="w-full"
        aria-label={f("joinMethod")}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value as JoinMethod)}
      >
        {JOIN_METHODS.map((m) => (
          <NativeSelectOption key={m} value={m}>
            {t(`join.${m}`)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <FieldReset
        label={f("joinMethod")}
        to={c("quoted", { label: t(`join.${fallback}`) })}
        modified={value !== fallback}
        focusId={id}
        onReset={() => onChange(fallback)}
      />
      </div>
      <FieldMessages field="baseplate.joinMethod" />
    </>
  )
}

function fitFields(method: Exclude<JoinMethod, "auto">): string[] {
  const own = method === "butterfly" ? ["butterflyTolerance"] : method === "clip" ? ["clipClearance", "clipAperto"] : method === "pins" ? ["pinHole"] : method === "screws" ? ["screwHole"] : []
  return [...own, "minWall"].map((f) => `baseplate.${f}`)
}

export function SplitPanel({
  params,
  summary,
  set,
  bedArea,
  onExportClipKit,
  clipKitReady = true,
  exporting = false,
}: {
  params: BaseplateParams
  summary: BaseplateSummary | null
  set: (patch: Partial<BaseplateParams>) => void
  bedArea: BedArea
  onExportClipKit?: () => void
  clipKitReady?: boolean
  exporting?: boolean
}) {
  const t = useTranslations("gridfinity.ui.split")
  const f = useTranslations("gridfinity.fields.baseplate")
  const { analysis } = useDiagnostics()
  const text = useMessageText()
  const d = DEFAULT_BASEPLATE
  const plan = summary?.plan
  const pieces = plan?.pieces.length ?? 1
  const split = pieces > 1
  const hasJoinDiagnostic = !!analysis?.diagnostics.some(
    (d) => d.severity !== "info" && d.fields.some((f) => JOIN_FIELDS.has(fieldKey(f)))
  )
  const showJoinControls = split || hasJoinDiagnostic
  const method = joinMethodOf(params)
  const fit = method !== "none" ? joinFitText(params, method) : null
  const chooseMethod = (v: JoinMethod) => set({ joinMethod: v })
  const geo = method === "butterfly" ? butterflyGeometry(params) : null
  let kitMisfit: string | null = null
  if (method === "clip" && onExportClipKit) {
    try {
      const [f] = kitMisfits(withBedArea(params, bedArea))
      kitMisfit = f ? text(misfitMessage(f, bedArea)) : null
    } catch {
      kitMisfit = null
    }
  }
  let holes: number
  try {
    holes = params.mountStyle !== "none" ? baseplateMountHoles(withBedArea(params, bedArea)).length : 0
  } catch {
    holes = 0
  }

  const manualCount = params.splitMode === "manual" ? params.cutsX.length + params.cutsY.length : 0

  return (
    <>
      <Group id="sec-base-divisao" title={t("title")} icon="cut">
        <SwitchField
          label={f("splitMode")}
          field="baseplate.splitMode"
          checked={params.splitMode === "auto"}
          defaultValue={d.splitMode === "auto"}
          onChange={(on) => set(on ? { splitMode: "auto", cutsX: [], cutsY: [] } : { splitMode: "off", cutsX: [], cutsY: [] })}
        />
        {params.splitMode === "auto" && (
          <Segmented
            label={t("distribution")}
            field="baseplate.splitPrefer"
            value={params.splitPrefer}
            defaultValue={d.splitPrefer}
            options={[
              { value: "equal", label: t("equal") },
              { value: "full", label: t("full") },
            ]}
            onChange={(v) => set({ splitPrefer: v })}
          />
        )}
        {manualCount > 0 && (
          <FieldAnchor field="baseplate.cutsX" className="gap-1">
            <FieldAnchor field="baseplate.cutsY" className="gap-1">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>{t("manualCuts", { count: String(manualCount) })}</span>
                <Button size="xs" variant="outline" className="text-foreground" onClick={() => set({ splitMode: "off", cutsX: [], cutsY: [] })}>
                  {t("clearCuts")}
                </Button>
              </div>
            </FieldAnchor>
          </FieldAnchor>
        )}
        {params.splitMode === "auto" && plan && !split && plan.pieces.length === 1 && plan.pieces[0].fits && (
          <p className="text-xs leading-snug text-muted-foreground">{t("fits")}</p>
        )}
        {plan && split && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {t("pieces", {
              count: String(pieces),
              width: num(Math.max(...plan.pieces.map((p) => p.x1 - p.x0))),
              depth: num(Math.max(...plan.pieces.map((p) => p.y1 - p.y0))),
            })}
          </p>
        )}
      </Group>

      <Group id="sec-base-conexao" title={t("connection")} icon="connect">
        {!showJoinControls ? (
          <p className="text-xs text-muted-foreground">{t("onlySplit")}</p>
        ) : (
          <>
        <JoinMethodSelect value={params.joinMethod} fallback={d.joinMethod} onChange={chooseMethod} />
        {params.joinMethod === "auto" && (
          <p className="text-xs text-muted-foreground">
            {method === "clip" ? t("autoClips") : t("autoButterflies")}
          </p>
        )}
        {method !== "none" && (
          <NumberField
            label={f("joinMax")}
            field="baseplate.joinMax"
            hint={t("joinMaxHint")}
            value={params.joinMax}
            defaultValue={d.joinMax}
            min={0}
            max={10}
            onChange={(v) => set({ joinMax: v })}
          />
        )}
        {method === "butterfly" && geo && (
          <>
            <NumberField label={t("length")} unit="mm" field="baseplate.butterflyLength" value={params.butterflyLength} defaultValue={d.butterflyLength} min={8} max={32} step={0.5} onChange={(v) => set({ butterflyLength: v })} />
            <NumberField label={f("butterflyWidth")} unit="mm" field="baseplate.butterflyWidth" value={params.butterflyWidth} defaultValue={d.butterflyWidth} min={3} max={12} step={0.1} onChange={(v) => set({ butterflyWidth: v })} />
            <NumberField label={t("neck")} unit="mm" field="baseplate.butterflyNeck" value={params.butterflyNeck} defaultValue={d.butterflyNeck} min={1.5} max={10} step={0.1} onChange={(v) => set({ butterflyNeck: v })} />
            <NumberField label={t("thickness")} unit="mm" field="baseplate.butterflyThickness" value={params.butterflyThickness} defaultValue={d.butterflyThickness} min={1} max={5} step={0.1} onChange={(v) => set({ butterflyThickness: v })} />
            <NumberField label={f("butterflyAngle")} unit="°" field="baseplate.butterflyAngle" value={params.butterflyAngle} defaultValue={d.butterflyAngle} min={30} max={90} step={5} onChange={(v) => set({ butterflyAngle: v })} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("neckNote", { area: num(geo.neckArea, 1) })}
            </p>
          </>
        )}
        {method === "clip" && <NumberField label={f("clipSize")} unit="mm" field="baseplate.clipSize" value={params.clipSize} defaultValue={d.clipSize} min={6} max={16} step={0.5} onChange={(v) => set({ clipSize: v })} />}
        {method === "pins" && <NumberField label={t("pinDepth")} unit="mm" field="baseplate.pinDepth" value={params.pinDepth} defaultValue={d.pinDepth} min={3} max={15} step={0.5} onChange={(v) => set({ pinDepth: v })} />}
        {method === "screws" && (params.style === "frame" || params.lightweight) && (
          <NumberField label={f("screwsPerCell")} field="baseplate.screwsPerCell" value={params.screwsPerCell} defaultValue={d.screwsPerCell} min={1} max={3} onChange={(v) => set({ screwsPerCell: v })} />
        )}
        {fit && (
          <p className="text-xs text-muted-foreground">
            {t("fitLabel")} {text(fit.message)} <span className="opacity-75">({text(fit.source)})</span>
          </p>
        )}
        {method !== "none" && (
          <AdvancedGroup title={t("fitGroup")} icon="size" fields={fitFields(method)} compare={[params, d]}>
              {method === "butterfly" && (
                <NumberField
                  label={t("tolerance")}
                  unit="mm"
                  field="baseplate.butterflyTolerance"
                  value={params.butterflyTolerance}
                  defaultValue={d.butterflyTolerance}
                  min={0}
                  max={0.6}
                  step={0.01}
                  onChange={(v) => set({ butterflyTolerance: v })}
                />
              )}
              {method === "clip" && (
                <>
                  <NumberField
                    label={f("clipClearance")}
                    unit="mm"
                    field="baseplate.clipClearance"
                    hint={t("clipClearanceHint")}
                    value={params.clipClearance}
                    defaultValue={d.clipClearance}
                    min={0}
                    max={0.2}
                    step={0.01}
                    onChange={(v) => set({ clipClearance: v })}
                  />
                  <NumberField
                    label={t("interference")}
                    unit="mm"
                    field="baseplate.clipAperto"
                    hint={t("interferenceHint")}
                    value={params.clipAperto}
                    defaultValue={d.clipAperto}
                    min={0}
                    max={0.42}
                    step={0.01}
                    onChange={(v) => set({ clipAperto: v })}
                  />
                  <p className="text-xs text-muted-foreground">
                    {t("clipNote")}
                  </p>
                </>
              )}
              {method === "pins" && (
                <NumberField
                  label={t("hole")}
                  unit="mm"
                  field="baseplate.pinHole"
                  value={params.pinHole}
                  defaultValue={d.pinHole}
                  min={1.8}
                  max={2.4}
                  step={0.05}
                  onChange={(v) => set({ pinHole: v })}
                />
              )}
              {method === "screws" && (
                <NumberField
                  label={t("hole")}
                  unit="mm"
                  field="baseplate.screwHole"
                  value={params.screwHole}
                  defaultValue={d.screwHole}
                  min={3.1}
                  max={3.8}
                  step={0.05}
                  onChange={(v) => set({ screwHole: v })}
                />
              )}
              <NumberField
                label={f("minWall")}
                unit="mm"
                field="baseplate.minWall"
                value={params.minWall}
                defaultValue={d.minWall}
                min={0.45}
                max={2}
                step={0.05}
                onChange={(v) => set({ minWall: v })}
              />
              <p className="text-xs text-muted-foreground">
                {method === "clip" ? t("minWallNote") : t("toleranceNote")}
              </p>
          </AdvancedGroup>
        )}
        {split && summary && method !== "none" && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {method === "butterfly" || method === "clip"
              ? t(`printed.${method}`, { count: summary.printed, formatted: String(summary.printed) })
              : summary.hardware && text(summary.hardware)}
          </p>
        )}
        {method === "butterfly" && (
          <p className="text-xs text-muted-foreground">
            {params.style === "frame" ? t("butterflyFrameNote") : t("butterflyNote")}
          </p>
        )}
        {method === "clip" && (
          <>
            <p className="text-xs text-muted-foreground">
              {t("clipPrintNote")}
            </p>
            {onExportClipKit && (
              <Button size="sm" variant="outline" onClick={onExportClipKit} disabled={!clipKitReady} busy={exporting}>
                {t("clipKit")}
              </Button>
            )}
            {kitMisfit && <p className="text-xs text-warning">{kitMisfit} {t("kitSingle")}</p>}
          </>
        )}
        {!split && <p className="text-xs text-muted-foreground">{t("onlySplit")}</p>}
          </>
        )}
      </Group>

      <Group id="sec-base-fixacao" title={t("mountTitle")} icon="mount">
        <Segmented<MountStyle>
          label={f("mountStyle")}
          field="baseplate.mountStyle"
          value={params.mountStyle}
          defaultValue={d.mountStyle}
          options={[
            { value: "none", label: t("mount.none") },
            { value: "countersink", label: t("mount.countersink") },
            { value: "counterbore", label: t("mount.counterbore") },
          ]}
          onChange={(v) => set({ mountStyle: v })}
        />
        {params.mountStyle !== "none" && (
          <>
            {params.style === "weighted" || params.mountCells !== "none" ? (
              <Segmented<MountCells>
                label={f("mountCells")}
                field="baseplate.mountCells"
                value={params.mountCells}
                defaultValue={d.mountCells}
                options={[
                  { value: "none", label: t("cells.none") },
                  { value: "corners", label: t("cells.corners") },
                  { value: "all", label: t("cells.all") },
                ]}
                onChange={(v) => set({ mountCells: v })}
              />
            ) : (
              <p className="text-xs text-muted-foreground">{t("paddingOnly")}</p>
            )}
            <SwitchField label={t("paddingHoles")} field="baseplate.mountPadding" checked={params.mountPadding} defaultValue={d.mountPadding} onChange={(v) => set({ mountPadding: v })} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {t(params.style === "weighted" && params.mountCells !== "none" ? "holesNoPocket" : "holes", { count: holes, formatted: String(holes) })}
            </p>
          </>
        )}
      </Group>
    </>
  )
}
