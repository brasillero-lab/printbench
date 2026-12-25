import { useLayoutEffect, useRef } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { DRAWING_CHARS, DRAWING_IDS, DRAWINGS, svgPath } from "./drawings"

const ICONS = DRAWING_IDS.map((id) => ({ id, width: DRAWINGS[id].advance, d: svgPath(DRAWINGS[id].path) }))

const lineOf = ({ value, selectionStart }: HTMLTextAreaElement) => value.slice(0, selectionStart).split("\n").length

export function TextLinesField({
  id,
  label,
  hint,
  value,
  error,
  line,
  onLine,
  onChange,
}: {
  id: string
  label: string
  hint: string
  value: string
  error?: string
  /** Where the next drawing goes when each line is a part of its own: the end of this line, from 1, unless the caret is on it. */
  line?: number
  /** The line that the caret moved to, from 1. */
  onLine?: (line: number) => void
  onChange: (text: string) => void
}) {
  const t = useTranslations("lettering.drawings")
  const area = useRef<HTMLTextAreaElement>(null)
  // Until the person places the caret, drawings go after the text. Going through with Tab leaves it at the start.
  const placed = useRef(false)
  const place = () => {
    placed.current = true
  }

  const tellLine = (field: HTMLTextAreaElement) => onLine?.(lineOf(field))
  useLayoutEffect(() => {
    const field = area.current
    if (!field || line === undefined || lineOf(field) === line) return
    const end = value.split("\n").slice(0, line).join("\n").length
    field.setSelectionRange(end, end)
    // The browser scrolls to a caret only when a key moves it.
    const row = field.scrollHeight / value.split("\n").length
    if (row * line > field.scrollTop + field.clientHeight || row * (line - 1) < field.scrollTop) field.scrollTop = row * line - field.clientHeight / 2
    placed.current = true
  }, [line, value])

  function insert(char: string) {
    const field = area.current
    if (!field) return
    if (!placed.current) field.setSelectionRange(value.length, value.length)
    // As if typed, so the field's own undo takes it back.
    if (document.activeElement === field && document.execCommand("insertText", false, char)) return
    // Without the focus, which would open a phone's keyboard.
    field.setRangeText(char, field.selectionStart, field.selectionEnd, "end")
    field.dispatchEvent(new Event("input", { bubbles: true }))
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
        // Room for a long list. A shorter limit would cut a paste without a word, while the letter limits explain themselves.
        maxLength={4000}
        className="max-h-48 min-h-9 text-sm md:text-sm"
        onSelect={(e) => tellLine(e.currentTarget)}
        aria-invalid={!!error || undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        onChange={(e) => {
          place()
          tellLine(e.currentTarget)
          onChange(e.currentTarget.value)
        }}
        onPointerDown={place}
        onKeyDown={(e) => {
          if (e.key !== "Tab" && e.key !== "Shift") place()
        }}
      />
      <p id={`${id}-hint`} className="text-xs leading-4 text-muted-foreground">
        {hint}
      </p>
      <div role="group" aria-labelledby={`${id}-drawings`} className="flex flex-wrap items-center justify-between gap-x-2 text-foreground" data-search-terms={DRAWING_IDS.map((d) => t(d)).join(" ")}>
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
              // Whoever is typing goes on typing, and a space never presses the button again.
              onMouseDown={(e) => e.preventDefault()}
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
