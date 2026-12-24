import { memo, useId, type ReactNode } from "react"
import { cn } from "cn"

import { Field, FieldTitle } from "@/components/ui/field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { FieldReset } from "./FieldReset"

interface Options<Value extends string> {
  label?: string
  value: Value
  options: readonly { value: Value; label: string; title?: string }[]
  onChange: (value: Value) => void
  grid?: boolean
  /** The official default: a ↺ restores it while the choice differs. */
  defaultValue?: Value
}

export function Segments<Value extends string>({
  id,
  label,
  caption,
  options,
  value,
  onChange,
  grid,
  disabled,
  invalid,
  describedBy,
  defaultValue,
}: Options<Value> & {
  id?: string
  caption?: ReactNode
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  const fallbackId = useId()
  const groupId = id ?? (defaultValue !== undefined ? fallbackId : undefined)
  const defaultId = `${groupId}-default`
  const group = (
    <ToggleGroup
      id={groupId}
      tabIndex={groupId ? -1 : undefined}
      disabled={disabled}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      type="single"
      size="sm"
      spacing={1}
      className={cn(
        "isolate w-full gap-0.5 rounded-md bg-muted p-0.5",
        grid && "grid grid-cols-2"
      )}
      value={value}
      onValueChange={(next) => {
        const picked = options.find((option) => option.value === next)
        if (picked) onChange(picked.value)
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          id={option.value === defaultValue ? defaultId : undefined}
          value={option.value}
          title={option.title}
          className="h-auto min-h-7 min-w-0 flex-1 shrink rounded-sm px-1 py-1 text-xs whitespace-normal text-muted-foreground hover:bg-card/60 hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-primary data-[state=on]:shadow-xs data-[state=on]:ring-1 data-[state=on]:ring-border"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
  if (defaultValue === undefined && caption === undefined) return group
  const fallback = options.find((option) => option.value === defaultValue)
  return (
    <div data-slot="choice" className="flex min-w-0 flex-col gap-1">
      <div
        data-slot="choice-heading"
        className="flex items-center justify-between gap-1"
      >
        <FieldTitle className="min-w-0 flex-1 text-(length:--text-control)/4.5">
          {caption ?? label}
        </FieldTitle>
        {defaultValue !== undefined && (
          <FieldReset
            label={label}
            to={fallback ? `“${fallback.label}”` : String(defaultValue)}
            modified={!disabled && value !== defaultValue}
            focusId={fallback ? defaultId : groupId}
            onReset={() => onChange(defaultValue)}
          />
        )}
      </div>
      {group}
    </div>
  )
}

function Choice<Value extends string>({
  label,
  error,
  hint,
  ...options
}: Options<Value> & {
  label: string
  error?: string
  /** What the current choice does, below the options. */
  hint?: string
}) {
  const id = useId()
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  return (
    <Field className="gap-1.5" data-invalid={!!error || undefined}>
      <Segments
        {...options}
        label={label}
        caption={label}
        invalid={!!error}
        describedBy={[error && errorId, hint && hintId].filter(Boolean).join(" ") || undefined}
      />
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="sr-only">
          {error}
        </p>
      )}
    </Field>
  )
}

export const ChoiceField = memo(Choice) as typeof Choice
