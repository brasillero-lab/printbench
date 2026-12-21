import type { ReactNode } from "react"
import { FieldMessages, useInactive } from "./Diagnostics"
import { useFieldAnchor } from "./diagnosticsContext"

import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Segments } from "@/shared/ui/ChoiceField"
import { FieldReset, switchText } from "@/shared/ui/FieldReset"

/** 2 decimals, as a number. */
export const mm = (v: number) => +v.toFixed(2)

export { formatNumber as num } from "@/shared/format"

export { ParameterGroup as Group } from "@/shared/ui/ParameterGroup"

export function TextField({
  label,
  value,
  onChange,
  field,
  placeholder,
  maxLength = 80,
  hint,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  field?: string
  placeholder?: string
  maxLength?: number
  hint?: string
}) {
  const { id, invalid, describedBy } = useFieldAnchor(field)
  return (
    <Field className="gap-1.5" data-invalid={invalid || undefined}>
      <div className="flex items-baseline gap-1.5">
        <FieldLabel htmlFor={id} className="shrink-0">
          {label}
        </FieldLabel>
        {hint && <span className="min-w-0 truncate text-xs text-muted-foreground">{hint}</span>}
      </div>
      <Input
        id={id}
        className="h-7 text-xs"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      {field && <FieldMessages field={field} />}
    </Field>
  )
}

export function SwitchField({
  label,
  checked,
  onChange,
  field,
  disabled,
  describedBy: also,
  defaultValue,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
  field?: string
  disabled?: boolean
  describedBy?: string
  defaultValue?: boolean
}) {
  const anchor = useFieldAnchor(field)
  const { id, invalid } = anchor
  const describedBy = [anchor.describedBy, also].filter(Boolean).join(" ") || undefined
  return (
    <>
      <Field orientation="horizontal" className="justify-between" data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <div className="flex shrink-0 items-center gap-1.5">
          {defaultValue !== undefined && (
            <FieldReset
              label={label}
              to={switchText(defaultValue)}
              modified={!disabled && checked !== defaultValue}
              focusId={id}
              onReset={() => onChange(defaultValue)}
            />
          )}
          <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} disabled={disabled} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
        </div>
      </Field>
      {field && <FieldMessages field={field} />}
    </>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  caption,
  field,
  disabled,
  describedBy: extra,
  describeAvailability,
  defaultValue,
}: {
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (v: T) => void
  label?: string
  caption?: ReactNode
  field?: string
  disabled?: boolean
  describedBy?: string
  describeAvailability?: boolean
  defaultValue?: T
}) {
  const { id, invalid, describedBy } = useFieldAnchor(field)
  const inactive = useInactive(field ?? "")
  const described = [describedBy, extra, describeAvailability && inactive && `${id}-estado`].filter(Boolean).join(" ") || undefined
  return (
    <>
      <Segments
        id={field ? id : undefined}
        label={label}
        caption={caption}
        options={options}
        value={value}
        onChange={onChange}
        disabled={disabled}
        invalid={invalid}
        describedBy={described}
        defaultValue={defaultValue}
      />
      {field && <FieldMessages field={field} />}
    </>
  )
}
