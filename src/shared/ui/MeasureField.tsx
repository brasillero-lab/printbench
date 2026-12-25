import { memo, useContext, useId, type ReactNode } from "react"

import { Field, FieldLabel } from "@/components/ui/field"
import { Slider } from "@/components/ui/slider"
import { NumberInput } from "./NumberInput"
import { ControlDragContext } from "./controlDrag"
import { FieldReset, differs, measureText } from "./FieldReset"

export interface MeasureFieldProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  hint?: string
  description?: string
  /**
   * What the built part did with this value, below the slider. Null keeps the space free, for a note that can come and
   * go while a slider further down is held.
   */
  note?: string | null
  disabled?: boolean
  error?: string
  id?: string
  invalid?: boolean
  describedBy?: string
  children?: ReactNode
  /** The official default: a ↺ restores it while the value differs. */
  defaultValue?: number
  commitOnBlur?: boolean
  onChange: (value: number) => void
}

export const MeasureField = memo(function MeasureField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  hint,
  description,
  note,
  disabled,
  error,
  id,
  invalid,
  describedBy,
  children,
  defaultValue,
  commitOnBlur,
  onChange,
}: MeasureFieldProps) {
  const fallback = useId()
  const inputId = id ?? fallback
  const drag = useContext(ControlDragContext)
  const places = String(step).split(".")[1]?.length ?? 0
  const errorId = error ? `${inputId}-error` : undefined
  const hintId = hint ? `${inputId}-hint` : undefined
  const descriptionId = description ? `${inputId}-desc` : undefined
  const noteId = note ? `${inputId}-note` : undefined
  const details =
    [describedBy, errorId, hintId, descriptionId, noteId].filter(Boolean).join(" ") ||
    undefined
  const flagged = invalid || !!error || undefined
  return (
    <Field className="gap-1" data-invalid={flagged}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col items-start">
          <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
          {hint && (
            <span
              id={hintId}
              className="text-xs leading-4 text-muted-foreground tabular-nums"
            >
              {hint}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {defaultValue !== undefined && (
            <FieldReset
              label={label}
              to={measureText(defaultValue, unit)}
              modified={!disabled && differs(value, defaultValue)}
              focusId={inputId}
              onReset={() => onChange(defaultValue)}
            />
          )}
          <NumberInput
            id={inputId}
            disabled={disabled}
            className="w-20 text-right tabular-nums"
            value={value}
            min={min}
            max={max}
            step={step}
            commitOnBlur={commitOnBlur}
            aria-invalid={flagged}
            aria-describedby={details}
            onChange={onChange}
          />
          {unit && (
            <span className="w-6 text-xs text-muted-foreground">{unit}</span>
          )}
        </div>
      </div>
      {description && (
        <p
          id={descriptionId}
          className="text-xs leading-snug text-muted-foreground"
        >
          {description}
        </p>
      )}
      <Slider
        disabled={disabled}
        value={[
          Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min,
        ]}
        min={min}
        max={max}
        step={step}
        thumbLabel={unit ? `${label} (${unit})` : label}
        thumbDescribedBy={details}
        onValueChange={([next]) => onChange(+next.toFixed(places))}
        onPointerDown={drag.start}
        onValueCommit={drag.end}
        onPointerUp={drag.end}
        onPointerCancel={drag.end}
        onLostPointerCapture={drag.end}
      />
      {note !== undefined && (
        <p id={noteId} role={note ? "note" : undefined} className="min-h-8 text-xs text-warning">
          {note}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="sr-only">
          {error}
        </p>
      )}
      {children}
    </Field>
  )
})
