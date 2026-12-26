import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { DRAWING_CHARS, DRAWING_IDS, drawingOf, DRAWINGS, svgPath, type DrawingId } from "./drawings"

const ICONS = DRAWING_IDS.map((id) => ({ id, width: DRAWINGS[id].advance, d: svgPath(DRAWINGS[id].path) }))

const lineOf = ({ value, selectionStart }: HTMLTextAreaElement) => value.slice(0, selectionStart).split("\n").length
const endOf = (value: string, line: number) => value.split("\n").slice(0, line).join("\n").length

/** Puts the caret at the end of a line and scrolls to it, which the browser does only when a key moves the caret. */
export function goToLine(field: HTMLTextAreaElement, line: number) {
  const end = endOf(field.value, line)
  field.setSelectionRange(end, end)
  // Long names wrap, so only the same field with the text up to there tells how far down the line is.
  const probe = field.cloneNode() as HTMLTextAreaElement
  probe.removeAttribute("id")
  probe.value = field.value.slice(0, end)
  probe.style.cssText = `position: absolute; visibility: hidden; overflow: hidden; min-height: 0; max-height: none; height: 0; width: ${field.clientWidth + 2 * field.clientLeft}px`
  field.after(probe)
  const bottom = probe.scrollHeight
  probe.remove()
  const row = parseFloat(getComputedStyle(field).lineHeight)
  if (bottom > field.scrollTop + field.clientHeight || bottom - 2 * row < field.scrollTop) field.scrollTop = bottom - field.clientHeight / 2
}

/** Changes the whole text as if typed, so the field's own undo takes it back. False when the browser can't. */
export function retype(field: HTMLTextAreaElement, text: string) {
  field.focus()
  field.select()
  return document.execCommand("insertText", false, text)
}

export function TextLinesField({
  id,
  label,
  hint,
  notice,
  value,
  error,
  line,
  shownLine,
  onLine,
  onFieldHistory,
  onChange,
}: {
  id: string
  label: string
  hint: string
  /** About the text as it is now. Above it, because a long list pushes what comes after under the export panel of a phone. */
  notice?: ReactNode
  value: string
  error?: string
  /** When each line is a part of its own: the line that the person is on, from 1, which can be blank. The caret follows it. */
  line?: number
  /** The line of the part on screen. */
  shownLine?: number
  /** The line that the caret moved to, from 1. */
  onLine?: (line: number) => void
  onFieldHistory?: (text: string, undo: boolean) => void
  onChange: (text: string) => void
}) {
  const t = useTranslations("lettering.drawings")
  const area = useRef<HTMLTextAreaElement>(null)
  // Until the person places the caret, drawings go after the text, or after the part of a list on screen. Going through with Tab leaves it at the start.
  const placed = useRef(false)
  const place = () => {
    placed.current = true
  }

  const tellLine = (field: HTMLTextAreaElement) => onLine?.(lineOf(field))
  useLayoutEffect(() => {
    const field = area.current
    if (!field || line === undefined || lineOf(field) === line) return
    goToLine(field, line)
  }, [line, value])

  /** Said aloud, because the button reads the same before and after. It holds only for the text it is about, so an undo clears it. */
  const [added, setAdded] = useState({ message: "", value: "" })
  /** The text with the drawings by name, since not every screen reader knows the characters. */
  function spoken(text: string) {
    const parts = [""]
    for (const c of text.replaceAll("\uFE0F", "")) {
      const drawing = drawingOf(c)
      if (drawing) parts.push(t(drawing).toLowerCase(), "")
      else parts[parts.length - 1] += c
    }
    return parts.map((part) => part.trim()).filter(Boolean).join(", ")
  }

  function add(drawing: DrawingId) {
    const field = area.current
    if (!field) return
    insert(field, DRAWING_CHARS[drawing])
    const at = lineOf(field)
    const values = { name: t(drawing).toLowerCase(), text: spoken(field.value.split("\n")[at - 1]) }
    setAdded({ message: field.value.includes("\n") ? t("addedOnLine", { ...values, line: String(at) }) : t("added", values), value: field.value })
  }

  function insert(field: HTMLTextAreaElement, char: string) {
    if (!placed.current) {
      const end = shownLine === undefined ? value.length : endOf(value, shownLine)
      field.setSelectionRange(end, end)
    }
    // As if typed, so the field's own undo takes it back.
    if (document.activeElement === field && document.execCommand("insertText", false, char)) return
    // Without the focus, which would open a phone's keyboard.
    field.setRangeText(char, field.selectionStart, field.selectionEnd, "end")
    field.dispatchEvent(new Event("input", { bubbles: true }))
  }

  return (
    <Field className="gap-1" data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {notice}
      <Textarea
        ref={area}
        id={id}
        value={value}
        rows={1}
        spellCheck={false}
        // No maxLength: it would cut a pasted list without a word, while the limits of the text explain themselves.
        className="max-h-48 min-h-9 text-sm md:text-sm"
        onSelect={(e) => tellLine(e.currentTarget)}
        aria-invalid={!!error || undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        onChange={(e) => {
          place()
          const field = e.currentTarget
          // The undo of `retype` selects the whole text, and the next key would replace it.
          const whole = field.selectionStart === 0 && field.selectionEnd === field.value.length
          const { inputType } = e.nativeEvent as InputEvent
          if (line !== undefined && whole && inputType === "historyUndo") goToLine(field, line)
          tellLine(field)
          if (inputType === "historyUndo" || inputType === "historyRedo") onFieldHistory?.(field.value, inputType === "historyUndo")
          onChange(field.value)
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
              onClick={() => add(id)}
            >
              <svg aria-hidden="true" viewBox={`0 -1.1 ${width} 1.2`} className="size-4 fill-current">
                <path d={d} />
              </svg>
            </Button>
          ))}
        </div>
      </div>
      <p role="status" className="sr-only">
        {added.value === value && added.message}
      </p>
      {error && (
        <p id={`${id}-error`} role="alert" className="sr-only">
          {error}
        </p>
      )}
    </Field>
  )
}
