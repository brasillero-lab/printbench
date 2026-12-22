import { useTranslations } from "next-intl"
import { memo, useContext, useId, useLayoutEffect } from "react"

import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { formatNumber } from "@/shared/format"
import { ControlDragContext } from "@/shared/ui/controlDrag"
import { FieldReset, differs, measureText, switchText } from "@/shared/ui/FieldReset"
import { useInputDraft } from "@/shared/ui/useInputDraft"
import { parseCount } from "./countDraft"

function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} role="alert" className="sr-only">
      {message}
    </p>
  )
}

export const CountField = memo(function CountField({
  label,
  hint,
  value,
  min,
  max,
  error,
  defaultValue,
  onChange,
  onDraftError,
}: {
  label: string
  hint?: string
  value: number
  min: number
  max: number
  error?: string
  defaultValue?: number
  onChange: (value: number) => void
  onDraftError: (message: string | null) => void
}) {
  const t = useTranslations("opengrid.draft")
  const id = useId()
  const drag = useContext(ControlDragContext)
  const ok = Number.isFinite(value)
  const draft = useInputDraft(value, ok ? String(value) : "")
  const draftError = parseCount(draft.value) === null ? t("integer", { label, min: String(min), max: String(max) }) : null
  // Before paint, so the export button is never enabled for a frame with an unparsed draft.
  useLayoutEffect(() => onDraftError(draftError), [draftError, onDraftError])
  const shownError = draftError ?? error
  const errId = shownError ? `${id}-err` : undefined
  const hintId = hint ? `${id}-hint` : undefined
  const describedBy = [errId, hintId].filter(Boolean).join(" ") || undefined
  return (
    <Field className="gap-1" data-invalid={!!shownError || undefined}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col items-start">
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          {hint && (
            <span id={hintId} className="text-xs leading-4 text-muted-foreground tabular-nums">
              {hint}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {defaultValue !== undefined && (
            <FieldReset
              label={label}
              to={measureText(defaultValue)}
              modified={draftError !== null || differs(value, defaultValue)}
              focusId={id}
              onReset={() => {
                draft.onBlur()
                onChange(defaultValue)
              }}
            />
          )}
          <Input
            id={id}
            type="text"
            inputMode="numeric"
            className="w-20 text-right tabular-nums"
            value={draft.value}
            aria-invalid={!!shownError || undefined}
            aria-describedby={describedBy}
            onChange={(e) => {
              const text = e.currentTarget.value
              const n = parseCount(text)
              if (n === null) {
                draft.onType(text)
                return
              }
              draft.onType(text, { value: n })
              onChange(n)
            }}
            onBlur={draft.onBlur}
          />
        </div>
      </div>
      <Slider
        value={[ok ? Math.min(max, Math.max(min, value)) : min]}
        min={min}
        max={max}
        step={1}
        thumbLabel={label}
        onValueChange={([next]) => {
          draft.onBlur()
          onChange(next)
        }}
        onPointerDown={drag.start}
        onValueCommit={drag.end}
        onPointerUp={drag.end}
        onLostPointerCapture={drag.end}
      />
      <FieldError id={errId} message={shownError} />
    </Field>
  )
})

export { ChoiceField as Choice } from "@/shared/ui/ChoiceField"

export const ToggleField = memo(function ToggleField({
  id: givenId,
  label,
  title,
  checked,
  invalid,
  describedBy,
  defaultValue,
  onChange,
}: {
  id?: string
  label: string
  title?: string
  checked: boolean
  invalid?: boolean
  describedBy?: string
  defaultValue?: boolean
  onChange: (v: boolean) => void
}) {
  const fallbackId = useId()
  const id = givenId ?? fallbackId
  return (
    <Field
      orientation="horizontal"
      className="items-center justify-between gap-2"
      title={title}
      data-invalid={invalid || undefined}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? describedBy : undefined}
    >
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex shrink-0 items-center gap-1.5">
        {defaultValue !== undefined && (
          <FieldReset
            label={label}
            to={switchText(defaultValue)}
            modified={checked !== defaultValue}
            focusId={id}
            onReset={() => onChange(defaultValue)}
          />
        )}
        <Switch
          id={id}
          checked={checked}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? describedBy : undefined}
          onCheckedChange={onChange}
        />
      </div>
    </Field>
  )
})

export function parseLength(text: string): number | null {
  const t = text.trim().replace(",", ".").replace("−", "-")
  return /^-?(\d+(\.\d+)?|\.\d+)$/.test(t) ? Number(t) : null
}

export const MmField = memo(function MmField({
  label,
  hint,
  value,
  min,
  max,
  step = 0.01,
  error,
  defaultValue,
  onChange,
  onDraftError,
}: {
  label: string
  hint?: string
  value: number
  min: number
  max: number
  step?: number
  error?: string
  defaultValue?: number
  onChange: (value: number) => void
  onDraftError: (message: string | null) => void
}) {
  const t = useTranslations("opengrid.draft")
  const id = useId()
  const drag = useContext(ControlDragContext)
  const ok = Number.isFinite(value)
  const places = String(step).split(".")[1]?.length ?? 0
  const draft = useInputDraft(value, ok ? formatNumber(value, 4) : "")
  const draftError = parseLength(draft.value) === null ? t("length", { label, min: formatNumber(min, 4), max: formatNumber(max, 4) }) : null
  // Before paint, so the export button is never enabled for a frame with an unparsed draft.
  useLayoutEffect(() => onDraftError(draftError), [draftError, onDraftError])
  const shownError = draftError ?? error
  const errId = shownError ? `${id}-err` : undefined
  const descId = hint ? `${id}-desc` : undefined
  const describedBy = [errId, descId].filter(Boolean).join(" ") || undefined
  return (
    <Field className="gap-1" data-invalid={!!shownError || undefined}>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <div className="flex shrink-0 items-center gap-1.5">
          {defaultValue !== undefined && (
            <FieldReset
              label={label}
              to={measureText(defaultValue, "mm")}
              modified={draftError !== null || differs(value, defaultValue)}
              focusId={id}
              onReset={() => {
                draft.onBlur()
                onChange(defaultValue)
              }}
            />
          )}
          <Input
            id={id}
            type="text"
            inputMode="decimal"
            className="w-20 text-right tabular-nums"
            value={draft.value}
            aria-invalid={!!shownError || undefined}
            aria-describedby={describedBy}
            onChange={(e) => {
              const text = e.currentTarget.value
              const n = parseLength(text)
              if (n === null) {
                draft.onType(text)
                return
              }
              draft.onType(text, { value: n })
              onChange(n)
            }}
            onBlur={draft.onBlur}
          />
          <span className="w-6 text-xs text-muted-foreground">mm</span>
        </div>
      </div>
      {hint && (
        <p id={descId} className="text-xs leading-snug text-muted-foreground">
          {hint}
        </p>
      )}
      <Slider
        value={[ok ? Math.min(max, Math.max(min, value)) : min]}
        min={min}
        max={max}
        step={step}
        thumbLabel={`${label} (mm)`}
        onValueChange={([next]) => {
          draft.onBlur()
          onChange(+next.toFixed(places))
        }}
        onPointerDown={drag.start}
        onValueCommit={drag.end}
        onPointerUp={drag.end}
        onLostPointerCapture={drag.end}
      />
      <FieldError id={errId} message={shownError} />
    </Field>
  )
})
