import { useTranslations, type createTranslator, type Messages } from "next-intl"
import { useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DEFAULT_BED_AREA, bedLabel, isDefaultBedArea, type BedArea } from "./bedArea"

export function parseBedDraft(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const n = Number(trimmed.replace(",", "."))
  return Number.isFinite(n) && n > 0 ? n : null
}

export interface BedDraft {
  base: number
  text: string
}

export function reconcileBedDraft(draft: BedDraft | null, value: number): BedDraft | null {
  return draft && draft.base === value ? draft : null
}

export function activeBedDraft(draft: BedDraft | null, value: number): string | null {
  return reconcileBedDraft(draft, value)?.text ?? null
}

function BedInput({
  axis,
  label,
  value,
  draft,
  errorId,
  onDraft,
  onChange,
}: {
  axis: "x" | "y"
  label: string
  value: number
  draft: BedDraft | null
  errorId: string
  onDraft: (v: BedDraft | null) => void
  onChange: (v: number) => void
}) {
  const shown = activeBedDraft(draft, value) ?? String(value)
  const ok = parseBedDraft(shown) !== null
  return (
    <Input
      data-bed-axis={axis}
      aria-label={label}
      inputMode="decimal"
      className="h-7 w-14 bg-card px-1.5 text-right text-xs tabular-nums md:text-xs"
      aria-invalid={!ok || undefined}
      aria-describedby={!ok ? errorId : undefined}
      value={shown}
      onChange={(e) => {
        const raw = e.currentTarget.value
        const n = parseBedDraft(raw)
        if (n !== null) {
          onDraft({ base: n, text: raw })
          onChange(n)
        } else {
          onDraft({ base: value, text: raw })
        }
      }}
      onBlur={() => {
        // Invalid drafts stay visible so the revert action stays reachable by mouse or keyboard.
        if (ok) onDraft(null)
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDraft(null)
      }}
    />
  )
}

/** The view takes its copy as a prop, so it stays a plain function of its props. */
export type BedCopy = ReturnType<typeof createTranslator<Messages, "shared.bed.control">>

export interface BedAreaControlViewProps {
  bedArea: BedArea
  draftX: BedDraft | null
  draftY: BedDraft | null
  onDraftX: (v: BedDraft | null) => void
  onDraftY: (v: BedDraft | null) => void
  onChange: (p: BedArea) => void
  errorId: string
  t: BedCopy
}

export function BedAreaControlView({ bedArea, draftX, draftY, onDraftX, onDraftY, onChange, errorId, t }: BedAreaControlViewProps) {
  const activeX = activeBedDraft(draftX, bedArea.bedWidth)
  const activeY = activeBedDraft(draftY, bedArea.bedDepth)
  const okX = parseBedDraft(activeX ?? String(bedArea.bedWidth)) !== null
  const okY = parseBedDraft(activeY ?? String(bedArea.bedDepth)) !== null
  const hasInvalid = !okX || !okY
  const effective = bedLabel(bedArea)
  const fallback = bedLabel(DEFAULT_BED_AREA)
  return (
    <div className="md:relative">
      <div
        className="flex items-center gap-1.5 rounded-md border border-border/80 bg-muted/45 px-2 py-0.5 text-xs whitespace-nowrap"
        title={t("title")}
      >
        <span className="text-muted-foreground">{t("label")}</span>
        <BedInput
          axis="x"
          label={t("width")}
          value={bedArea.bedWidth}
          draft={draftX}
          errorId={errorId}
          onDraft={onDraftX}
          onChange={(bedWidth) => onChange({ ...bedArea, bedWidth })}
        />
        <span className="text-muted-foreground">×</span>
        <BedInput
          axis="y"
          label={t("depth")}
          value={bedArea.bedDepth}
          draft={draftY}
          errorId={errorId}
          onDraft={onDraftY}
          onChange={(bedDepth) => onChange({ ...bedArea, bedDepth })}
        />
        <span className="text-muted-foreground">mm</span>
        {isDefaultBedArea(bedArea) ? (
          <span className="ml-1 shrink-0 text-xs text-muted-foreground">{t("isDefault")}</span>
        ) : (
          <Button
            size="xs"
            variant="link"
            className="ml-1 h-6 px-0 text-xs"
            onClick={() => {
              onDraftX(null)
              onDraftY(null)
              onChange(DEFAULT_BED_AREA)
            }}
            title={t("resetLabel", { size: fallback })}
            aria-label={t("resetLabel", { size: fallback })}
          >
            {t("reset")}
          </Button>
        )}
      </div>
      {hasInvalid && (
        <div className="absolute inset-x-3 top-full z-40 mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-popover p-2.5 text-xs text-popover-foreground shadow-md md:inset-x-auto md:right-0 md:w-max md:max-w-[min(22rem,calc(100vw-2rem))]">
          <p id={errorId} role="alert" className="text-destructive">
            {t("invalid", { size: effective })}
          </p>
          <Button
            size="xs"
            variant="outline"
            className="bg-background text-foreground"
            onClick={() => {
              onDraftX(null)
              onDraftY(null)
            }}
          >
            {t("keep", { size: effective })}
          </Button>
        </div>
      )}
    </div>
  )
}

export function BedAreaControl({ bedArea, onChange }: { bedArea: BedArea; onChange: (p: BedArea) => void }) {
  const t = useTranslations("shared.bed.control")
  const [draftX, setDraftX] = useState<BedDraft | null>(null)
  const [draftY, setDraftY] = useState<BedDraft | null>(null)
  const errorId = useId()
  const nextX = reconcileBedDraft(draftX, bedArea.bedWidth)
  const nextY = reconcileBedDraft(draftY, bedArea.bedDepth)
  if (nextX !== draftX) setDraftX(nextX)
  if (nextY !== draftY) setDraftY(nextY)
  return (
    <BedAreaControlView
      bedArea={bedArea}
      draftX={nextX}
      draftY={nextY}
      onDraftX={setDraftX}
      onDraftY={setDraftY}
      onChange={onChange}
      errorId={errorId}
      t={t}
    />
  )
}
