import { useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { formatMm, formatNumber } from "@/shared/format"
import type { Message } from "@/shared/message"
import { useMessage } from "@/shared/ui/useMessage"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { MeasureField } from "@/shared/ui/MeasureField"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { ActionTooltip } from "@/shared/ui/Workbench"
import {
  applyMount,
  assembly,
  boreKey,
  lengthKey,
  lengthRange,
  lengthText,
  screwName,
  screws,
  selectThread,
  series,
  threadOf,
  type Thread,
} from "../core/fasteners"
import {
  suggestedLength,
  drillInfo,
  insertWallNote,
  ranges,
  validate,
  type Pull,
} from "../core/params"
import { ScrewProfile, ScrewThumbnail } from "./ScrewProfile"

export function ScrewDialog({
  p,
  errors,
  apply,
}: {
  p: Pull
  errors: Message[]
  apply: (next: Pull) => void
}) {
  const t = useTranslations("furniture.screw")
  const msg = useMessage()
  const [open, setOpen] = useState(false)
  const errorIds =
    errors.map((_, i) => `screw-error-${i}`).join(" ") || undefined
  const spec = screws[threadOf(p)]
  const { boreDepth } = assembly(p)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div
        className="grid gap-2"
        aria-invalid={errors.length > 0 || undefined}
        aria-describedby={errorIds}
      >
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-semibold tabular-nums">{screwName(p)}</p>
          <p className="text-xs text-muted-foreground">
            {p.mounting === "insert"
              ? t("mounting.insert")
              : spec.auto
                ? t("type.auto")
                : t("mounting.direct")}
          </p>
        </div>
        <ScrewThumbnail
          thread={threadOf(p)}
          length={p[lengthKey(p)]}
          panel={p.panel}
          mounting={p.mounting}
        />
        <dl className="flex justify-between text-xs tabular-nums">
          <div>
            <dt className="text-muted-foreground">{t("panel")}</dt>
            <dd className="font-medium">
              {p.panel ? formatMm(p.panel) : t("noPanel")}
            </dd>
          </div>
          <div className="text-right">
            <dt className="text-muted-foreground">
              {p.mounting === "insert" ? t("socket") : t("pilot")}
            </dt>
            <dd className="font-medium">
              Ø {formatNumber(p[boreKey(p)], 3)} × {formatMm(boreDepth, 4)}
            </dd>
          </div>
        </dl>
        {errors.map(msg).map((text, i) => (
          <p
            key={text}
            id={`screw-error-${i}`}
            role="alert"
            className="sr-only"
          >
            {text}
          </p>
        ))}
        <ActionTooltip
          label={t("configure")}
          description={t("configureHint")}
          className="w-full"
        >
          <DialogTrigger asChild>
            <Button
              variant="outline"
              className="w-full"
              aria-invalid={errors.length > 0 || undefined}
              aria-describedby={errorIds}
            >
              {t("configure")}
            </Button>
          </DialogTrigger>
        </ActionTooltip>
      </div>
      {open && (
        <DialogContent
          overlayClassName="bg-black/60 supports-backdrop-filter:backdrop-blur-none motion-reduce:animate-none"
          className="flex max-h-[94dvh] flex-col gap-0 overflow-hidden p-0 motion-reduce:animate-none sm:max-w-[46rem]"
        >
          <Editor
            initial={p}
            apply={(next) => {
              if (next !== p) apply(next)
              setOpen(false)
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}

function Editor({
  initial,
  apply,
}: {
  initial: Pull
  apply: (p: Pull) => void
}) {
  const tr = useTranslations("furniture.screw")
  const msg = useMessage()
  const [p, set] = useState(initial)
  const [show, setShow] = useState(true)
  const [remembered, remember] = useState<Record<string, Pull>>({})
  const direct = p.mounting === "direct"
  const t = threadOf(p),
    spec = screws[t],
    imperial = !!spec.tpi
  const sizes = series(spec.auto, imperial)
  const len = lengthKey(p),
    bore = boreKey(p)
  const preset = selectThread(p, t)
  const { entry, gap, insert, boreDepth } = assembly(p)
  const { recommended } = drillInfo(p)
  const issues = validate(p)
  const range = lengthRange(imperial)
  const unit = imperial ? 1 / 16 : 1
  const minLen = range.min * unit,
    maxLen = range.max * unit
  const length = imperial ? +(p[len] / 25.4).toFixed(6) : p[len]
  const lengthError =
    length < minLen ||
    length > maxLen ||
    (imperial && !Number.isInteger(length * 16))
      ? imperial
        ? tr("lengthRangeInch")
        : tr("lengthRangeMm")
      : undefined
  const panelError =
    p.panel < 0 || p.panel > 40 ? tr("panelRange") : undefined
  const sizeIssue = issues.boreDepth || issues[bore] || issues.height
  const sizeError = sizeIssue && msg(sizeIssue)
  const geometryError =
    issues[bore] &&
    recommended &&
    p.thickness < recommended &&
    !Object.keys(validate({ ...p, thickness: recommended })).length
      ? tr("thickerArms", { thickness: formatMm(recommended) })
      : sizeError
  const error = lengthError || panelError || geometryError
  const wallIssue = error ? undefined : insertWallNote(p)
  const wallNote = wallIssue && msg(wallIssue)
  const oversized = p[bore] >= (insert?.diameter ?? spec.diameter)
  const suggestion =
    !lengthError && !panelError && (issues.boreDepth || issues[bore])
      ? suggestedLength(p)
      : undefined
  const validDrawing =
    !lengthError &&
    !panelError &&
    p[bore] >= ranges[bore][0] &&
    p[bore] <= ranges[bore][1]
  const guide = insert
    ? tr("guide.insert", {
        diameter: formatNumber(insert.diameter),
        length: formatMm(insert.length),
      })
    : spec.auto
      ? tr("guide.auto")
      : tr("guide.machine")
  function choose(thread: Thread) {
    if (thread !== t) set(selectThread(p, thread))
  }
  function switchSeries(auto: boolean, inch: boolean) {
    const group = (a: boolean, i: boolean) => [p.mounting, a, i].join("-")
    remember({ ...remembered, [group(spec.auto, imperial)]: p })
    const stored = remembered[group(auto, inch)]
    if (stored) {
      set({
        ...selectThread(p, threadOf(stored)),
        [len]: stored[len],
        [bore]: stored[bore],
      })
    } else {
      const next = selectThread(p, series(auto, inch)[sizes.indexOf(t)])
      if (inch !== imperial)
        next[len] = inch ? (direct ? 25.4 : 20.6375) : direct ? 25 : 20
      set(next)
    }
  }
  return (
    <FieldResetContext.Provider value={(fn) => fn()}>
      <DialogHeader className="px-5 pt-4 pr-10 pb-3">
        <DialogTitle className="text-base">{tr("configure")}</DialogTitle>
        <DialogDescription>{tr("description")}</DialogDescription>
      </DialogHeader>
      <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain px-3 pb-4 sm:px-5">
        <div className="rounded-lg border bg-card px-2 py-2.5 sm:px-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-base font-semibold tabular-nums">
                {screwName(p)}
              </p>
              <p className="text-xs text-pretty text-muted-foreground">
                {imperial
                  ? tr("specInch", {
                      diameter: formatMm(spec.diameter),
                      tpi: formatNumber(spec.tpi),
                      length: formatMm(p[len]).replace(" ", "\u00a0"),
                    })
                  : tr("specMetric", { pitch: formatMm(spec.pitch) })}
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 font-medium">
              <Switch
                checked={show}
                onCheckedChange={setShow}
                title={tr("assemblyHint")}
              />
              {tr("assembly")}
            </label>
          </div>
          {validDrawing ? (
            <ScrewProfile p={p} show={show} onChange={set} onThread={choose} />
          ) : (
            <div className="grid aspect-[680/314] place-items-center text-destructive">
              {error}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2 text-xs">
            <span className="text-muted-foreground">
              {show && p.panel > 0 ? tr("dragScrewOrPanel") : tr("dragDimensions")}
            </span>
            {show && validDrawing && !error && !oversized && (
              <span className="font-medium text-success tabular-nums">
                {tr("fit", { entry: formatMm(entry, 4), gap: formatMm(gap, 4) })}
              </span>
            )}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-x-5">
          <ChoiceField
            label={tr("mounting.label")}
            value={p.mounting}
            defaultValue="direct"
            options={[
              { value: "direct", label: tr("mounting.direct") },
              {
                value: "insert",
                label: tr("mounting.insert"),
                title: tr("mounting.insertHint"),
              },
            ]}
            onChange={(mounting: Pull["mounting"]) => set({ ...p, mounting })}
          />
          {direct ? (
            <ChoiceField
              label={tr("type.label")}
              value={spec.auto ? "auto" : "machine"}
              defaultValue="machine"
              options={[
                { value: "machine", label: tr("type.machine") },
                { value: "auto", label: tr("type.auto") },
              ]}
              onChange={(v) => switchSeries(v === "auto", imperial)}
            />
          ) : (
            <div className="flex flex-col justify-center">
              <span className="text-control font-medium">
                {tr("machineScrew")}
              </span>
              <p className="text-xs text-muted-foreground">
                {tr("machineScrewHint")}
              </p>
            </div>
          )}
          <ChoiceField
            label={tr("system.label")}
            value={imperial ? "inch" : "mm"}
            defaultValue="mm"
            options={[
              { value: "mm", label: tr("system.mm") },
              { value: "inch", label: tr("system.inch") },
            ]}
            onChange={(v) => switchSeries(spec.auto, v === "inch")}
          />
          <ChoiceField<Thread>
            label={
              imperial
                ? spec.auto
                  ? tr("size.inchAuto")
                  : tr("size.inchMachine")
                : spec.auto
                  ? tr("size.metricAuto")
                  : tr("size.metricMachine")
            }
            value={t}
            defaultValue={sizes[2]}
            options={sizes.map((value) => ({
              value,
              label: value,
              title: tr("size.option", {
                diameter: formatMm(screws[value].diameter),
                pitch: formatMm(screws[value].pitch),
              }),
            }))}
            onChange={choose}
          />
        </div>
        <div className="grid gap-3 border-t pt-3 sm:grid-cols-2 sm:gap-x-5">
          <MeasureField
            id="screwLength"
            label={tr("length")}
            min={minLen}
            max={maxLen}
            step={unit}
            unit={imperial ? tr("inchUnit") : "mm"}
            value={length}
            defaultValue={imperial ? (direct ? 1 : 13 / 16) : direct ? 25 : 20}
            error={lengthError}
            onChange={(v) =>
              set({ ...p, [len]: imperial ? +(v * 25.4).toFixed(6) : v })
            }
          />
          <MeasureField
            id="panel"
            label={tr("panelThickness")}
            hint={tr("panelThicknessHint")}
            min={0}
            max={40}
            unit="mm"
            value={p.panel}
            defaultValue={15}
            error={panelError}
            onChange={(panel) => set({ ...p, panel })}
          />
          <MeasureField
            id="boreSize"
            label={direct ? tr("pilotDiameter") : tr("socketDiameter")}
            min={ranges[bore][0]}
            max={ranges[bore][1]}
            step={0.1}
            unit="mm"
            value={p[bore]}
            defaultValue={preset[bore]}
            error={issues[bore] && msg(issues[bore])}
            onChange={(v) => set({ ...p, [bore]: v })}
          />
          <div className="grid content-start gap-1">
            <div className="flex min-h-8 items-center justify-between gap-2 text-control font-medium">
              <label htmlFor="boreDepth">{tr("boreDepth")}</label>
              <output
                id="boreDepth"
                htmlFor="screwLength panel"
                className="tabular-nums"
              >
                {lengthError || panelError || entry <= 0
                  ? "—"
                  : formatMm(boreDepth, 4)}
              </output>
            </div>
            <p className="text-xs text-muted-foreground">
              {insert
                ? tr("boreDepthInsert")
                : tr("boreDepthDirect")}
            </p>
          </div>
        </div>
        <p
          className={
            oversized || wallNote
              ? "text-xs text-warning"
              : "text-xs text-muted-foreground"
          }
        >
          {oversized
            ? tr("oversized")
            : (wallNote ?? guide)}
        </p>
      </div>
      <DialogFooter className="flex-row flex-wrap items-center justify-end border-t bg-popover px-5 py-3">
        <div
          role="status"
          className="flex min-w-0 grow basis-full flex-wrap items-center gap-2 sm:basis-0"
        >
          <span
            className={error ? "text-destructive" : "text-muted-foreground"}
          >
            {error ??
              tr("holes", {
                diameter: formatNumber(p[bore], 3),
                depth: formatMm(boreDepth, 4),
              })}
          </span>
          {suggestion !== undefined && (
            <Button
              variant="outline"
              size="sm"
              title={tr("suggestHint")}
              onClick={() => set({ ...p, [len]: suggestion })}
            >
              {tr("suggest", { length: lengthText(suggestion, imperial) })}
            </Button>
          )}
        </div>
        <ActionTooltip
          label={tr("cancel")}
          description={tr("cancelHint")}
          side="top"
        >
          <DialogClose asChild>
            <Button variant="outline">{tr("cancel")}</Button>
          </DialogClose>
        </ActionTooltip>
        <ActionTooltip
          label={tr("apply")}
          description={error ?? tr("applyHint")}
          disabled={!!error}
          side="top"
        >
          <Button
            disabled={!!error}
            onClick={() => apply(applyMount(initial, p))}
          >
            {tr("apply")}
          </Button>
        </ActionTooltip>
      </DialogFooter>
    </FieldResetContext.Provider>
  )
}
