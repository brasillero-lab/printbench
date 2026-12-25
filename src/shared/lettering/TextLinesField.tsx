import { useLayoutEffect, useRef } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { DRAWING_CHARS, DRAWING_IDS, DRAWINGS, svgPath } from "./drawings"

const ICONS = DRAWING_IDS.map((id) => ({ id, width: DRAWINGS[id].advance, d: svgPath(DRAWINGS[id].path) }))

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
  const t = useTranslations("lettering.drawings")
  const area = useRef<HTMLTextAreaElement>(null)
  // Until the person places the caret, drawings go after the text.
  const visited = useRef(false)
  const placed = useRef<number>(undefined)
  useLayoutEffect(() => {
    if (placed.current === undefined) return
    area.current?.setSelectionRange(placed.current, placed.current)
    placed.current = undefined
  }, [value])

  function insert(char: string) {
    const { selectionStart: start, selectionEnd: end } = visited.current && area.current ? area.current : { selectionStart: value.length, selectionEnd: value.length }
    const next = value.slice(0, start) + char + value.slice(end)
    const after = start + char.length
    // Over the same drawing nothing changes, so no render follows to move the caret.
    if (next === value) return area.current?.setSelectionRange(after, after)
    placed.current = after
    onChange(next)
  }

  return (
    <Field className="gap-1" data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        ref={area}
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
        onFocus={() => {
          visited.current = true
        }}
      />
      <p id={`${id}-hint`} className="text-xs leading-4 text-muted-foreground">
        {hint}
      </p>
      <div role="group" aria-labelledby={`${id}-drawings`} className="flex flex-wrap items-center justify-between gap-x-2" data-search-terms={DRAWING_IDS.map((d) => t(d)).join(" ")}>
        <span id={`${id}-drawings`} className="text-xs">
          {t("add")}
        </span>
        <div className="flex">
          {ICONS.map(({ id, width, d }) => (
            <Button
              key={id}
              variant="ghost"
              size="icon-sm"
              aria-label={t(id)}
              title={t(id)}
              // Whoever is typing goes on typing after the drawing.
              onMouseDown={(e) => {
                if (document.activeElement === area.current) e.preventDefault()
              }}
              onClick={() => insert(DRAWING_CHARS[id])}
            >
              <svg aria-hidden="true" viewBox={`0 -1.1 ${width} 1.2`} className="size-4 fill-current">
                <path d={d} />
              </svg>
            </Button>
          ))}
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="sr-only">
          {error}
        </p>
      )}
    </Field>
  )
}
