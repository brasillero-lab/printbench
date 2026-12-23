import { ScissorsLineDashedIcon, SlidersHorizontalIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import { useId, useLayoutEffect, useRef, useState } from "react"

import { Segmented } from "./controls"
import { sectionPosition, type SectionAxis, type SectionPlane } from "@/shared/ui/sectionPlane"
import { ActionTooltip } from "@/shared/ui/Workbench"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Slider } from "@/components/ui/slider"
import { formatNumber } from "@/shared/format"
import { HEIGHT_UNIT, PITCH } from "@/tools/gridfinity/core/spec"

export function sectionGridUnits(axis: SectionAxis, distance: number): number {
  return distance / (axis === "z" ? HEIGHT_UNIT : PITCH)
}

/** mm */
export const SECTION_STEP = 0.5

/**
 * Radix snaps every value to a multiple of the step, so a span that is not one would stop End short of the end.
 * The track's last stop is the end instead: the last multiple when the reducer already stores the end for it,
 * otherwise the next multiple past the span, which the reducer clamps.
 */
export function sectionSlider(plane: Pick<SectionPlane, "position" | "min" | "max">): { max: number; value: number } {
  const span = Math.max(0, plane.max - plane.min)
  const last = Math.floor(span / SECTION_STEP) * SECTION_STEP
  const max = sectionPosition(plane.min + last, plane.min, plane.max) === plane.max ? last : last + SECTION_STEP
  return { max, value: plane.position >= plane.max ? max : Math.min(max, Math.max(0, plane.position - plane.min)) }
}

export function sectionDistanceText(plane: Pick<SectionPlane, "position" | "min">): string {
  return formatNumber(+(plane.position - plane.min).toFixed(2))
}

export interface SectionDraft {
  for: string
  text: string
}

export function parseMm(text: string): number | null {
  const v = Number(text.trim().replace(",", "."))
  return text.trim() !== "" && Number.isFinite(v) ? v : null
}

export function SectionControl({
  plane,
  available,
  onOpenChange,
  onToggle,
}: {
  plane: SectionPlane | null
  available: boolean
  onOpenChange?: (open: boolean) => void
  onToggle: () => void
}) {
  const t = useTranslations("gridfinity.ui.section")
  const on = plane !== null
  const toggle = () => {
    onOpenChange?.(!on)
    onToggle()
  }
  return (
    <ActionTooltip
      label={t("label")}
      description={t("description")}
      disabled={!available && !on}
    >
      <Button
        size="sm"
        variant={on ? "default" : "ghost"}
        aria-pressed={on}
        aria-label={t("label")}
        disabled={!available && !on}
        className="gap-1.5 px-2"
        onClick={toggle}
      >
        <HugeiconsIcon icon={ScissorsLineDashedIcon} className="size-4" />
        <span className="@max-[580px]/preview:sr-only">{t("short")}</span>
      </Button>
    </ActionTooltip>
  )
}

export function SectionAdjuster({
  plane,
  open,
  onOpenChange,
  onAxis,
  onFlip,
  onPosition,
}: {
  plane: SectionPlane
  open: boolean
  onOpenChange: (open: boolean) => void
  onAxis: (axis: SectionAxis) => void
  onFlip: () => void
  onPosition: (position: number) => void
}) {
  // Lives here so Escape can tell a draft from a close (Radix sees the key first, in capture).
  const t = useTranslations("gridfinity.ui.section")
  const [draft, setDraft] = useState<SectionDraft | null>(null)
  const openPanel = (next: boolean) => {
    onOpenChange(next)
    if (!next) setDraft(null)
  }
  const distanceText = sectionDistanceText(plane)
  return (
    <Popover open={open} onOpenChange={openPanel}>
      <div className="flex items-center gap-1.5 text-xs">
        <span className="font-medium text-foreground tabular-nums">
          {t("status", { axis: plane.axis.toUpperCase(), distance: distanceText })}
        </span>
        <PopoverTrigger asChild>
          <Button size="xs" variant="ghost" className="h-6 gap-1 px-1.5 text-xs" aria-label={t("adjustLabel")}>
            <HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3.5" strokeWidth={2} />
            <span>{t("adjust")}</span>
          </Button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        side="top"
        align="start"
        collisionPadding={8}
        className="w-64 gap-2.5"
        aria-label={t("label")}
        // Orbiting the canvas keeps the panel open.
        onInteractOutside={(e) => {
          if (e.target instanceof HTMLCanvasElement) e.preventDefault()
        }}
        // The page's Escape (clear the selection) never sees it.
        onEscapeKeyDown={(e) => {
          e.stopPropagation()
          if (draft && draft.for === sectionDistanceText(plane)) {
            e.preventDefault()
            setDraft(null)
          }
        }}
      >
        <SectionFields plane={plane} draft={draft} onDraft={setDraft} onAxis={onAxis} onFlip={onFlip} onPosition={onPosition} />
      </PopoverContent>
    </Popover>
  )
}

export function SectionFields({
  plane,
  draft,
  onDraft,
  onAxis,
  onFlip,
  onPosition,
}: {
  plane: SectionPlane
  draft: SectionDraft | null
  onDraft: (draft: SectionDraft | null) => void
  onAxis: (axis: SectionAxis) => void
  onFlip: () => void
  onPosition: (position: number) => void
}) {
  const t = useTranslations("gridfinity.ui.section")
  const id = useId()
  const span = Math.max(0, plane.max - plane.min)
  const distance = +(plane.position - plane.min).toFixed(2)
  const shown = sectionDistanceText(plane)
  const live = draft && draft.for === shown ? draft : null
  const text = live ? live.text : shown
  const slider = sectionSlider(plane)
  // The shadcn Slider passes no props to its thumb, so the attribute is set on it after each render.
  const sliderRef = useRef<HTMLSpanElement>(null)
  const valueText = `${shown} mm`
  useLayoutEffect(() => {
    sliderRef.current?.querySelector("[role=slider]")?.setAttribute("aria-valuetext", valueText)
  })
  const commit = () => {
    if (!live) return
    const v = parseMm(live.text)
    onDraft(null)
    if (v !== null) onPosition(plane.min + v)
  }
  const units = sectionGridUnits(plane.axis, distance)
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">{t("axis")}</span>
        <div className="w-32">
          <Segmented
            label={t("axisLabel")}
            value={plane.axis}
            options={[
              { value: "x", label: "X" },
              { value: "y", label: "Y" },
              { value: "z", label: "Z" },
            ]}
            onChange={onAxis}
          />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {t(`kept.${plane.axis}.${plane.flip ? "high" : "low"}`)}
        </span>
        <Button size="xs" variant="outline" onClick={onFlip}>
          {t("flip")}
        </Button>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id} className="flex min-w-0 items-baseline gap-1.5 text-xs font-medium">
            {t("position")}
            <span className="truncate text-xs font-normal text-muted-foreground">{t(`from.${plane.axis}`)}</span>
          </label>
          <div className="flex shrink-0 items-center gap-1">
            <Input
              id={id}
              className="h-6.5 w-18 px-2 text-right text-xs tabular-nums"
              inputMode="decimal"
              value={text}
              aria-describedby={`${id}-units`}
              onChange={(e) => onDraft({ for: shown, text: e.currentTarget.value })}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit()
              }}
            />
            <span className="text-xs text-muted-foreground">mm</span>
          </div>
        </div>
        <Slider
          ref={sliderRef}
          value={[slider.value]}
          min={0}
          max={slider.max}
          step={SECTION_STEP}
          thumbLabel={t("positionLabel")}
          onValueChange={([v]) => onPosition(plane.min + v)}
        />
        <span
          id={`${id}-units`}
          className="text-xs text-muted-foreground tabular-nums"
          title={plane.axis === "z" ? t("heightUnits", { size: formatNumber(HEIGHT_UNIT) }) : t("gridUnits", { size: formatNumber(PITCH) })}
        >
          {t(plane.axis === "z" ? "heightSpan" : "gridSpan", { units: formatNumber(units, 2), span: formatNumber(span, 2) })}
        </span>
      </div>
    </>
  )
}
