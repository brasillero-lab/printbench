import { Field, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"

export function TextLinesField({
  id,
  label,
  hint,
  value,
  error,
  onChange,
}: {
  id: string
  label: string
  hint: string
  value: string
  error?: string
  onChange: (text: string) => void
}) {
  return (
    <Field className="gap-1" data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        id={id}
        value={value}
        rows={1}
        spellCheck={false}
        // Far above the letter limit, whose error explains itself. It only stops a pasted document.
        maxLength={400}
        className="min-h-9 text-sm md:text-sm"
        aria-invalid={!!error || undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      <p id={`${id}-hint`} className="text-xs leading-4 text-muted-foreground">
        {hint}
      </p>
      {error && (
        <p id={`${id}-error`} role="alert" className="sr-only">
          {error}
        </p>
      )}
    </Field>
  )
}
