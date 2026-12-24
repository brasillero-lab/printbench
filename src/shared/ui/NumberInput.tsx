import { useContext, useState, type ComponentProps } from "react"

import { Input } from "@/components/ui/input"
import { formatNumber } from "@/shared/format"
import { isMisread, nextStep, parseDecimal } from "./decimal"
import { FieldResetContext } from "./FieldReset"

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "step" | "min" | "max"> & {
  value: number
  /** Where the arrow keys stop. A typed number can pass them and gets the field's own error. */
  min?: number
  max?: number
  step?: number
  /** Only for values that can erase data on the way: they apply on Enter or blur. */
  commitOnBlur?: boolean
  onChange: (value: number) => void
}

const show = (value: number) => (Number.isFinite(value) ? formatNumber(value, 12) : "")

/**
 * A number that can be cleared and retyped. The typed text stays as it is until blur, even when the editor rounds the
 * number it gets. A text that is no number is marked, and leaving it, or an empty field, brings back the number from
 * before the edit. It is a text input because a browser reads a separator by its own language, not the page's, and
 * drops the other one: 1.5 became 15.
 */
export function NumberInput({ value, step = 1, min = -Infinity, max = Infinity, commitOnBlur, onChange, ...props }: Props) {
  const isolate = useContext(FieldResetContext)
  const [draft, setDraft] = useState<{ text: string; before: number } | null>(null)
  const text = draft?.text ?? show(value)
  const edit = (typed: string) => setDraft({ text: typed, before: draft ? draft.before : value })
  return (
    <Input
      // A phone's decimal keypad can lack the minus sign.
      inputMode={min >= 0 ? "decimal" : undefined}
      autoComplete="off"
      {...props}
      type="text"
      aria-invalid={isMisread(text) || props["aria-invalid"]}
      value={text}
      onChange={(e) => {
        const typed = e.currentTarget.value
        const n = parseDecimal(typed)
        // Without focus there is no blur to end the draft.
        const focused = e.currentTarget === e.currentTarget.ownerDocument.activeElement
        if (focused) edit(typed)
        if (n !== null && n !== value && !(commitOnBlur && focused)) onChange(n)
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const from = parseDecimal(text) ?? value
          if (!Number.isFinite(from)) return
          e.preventDefault()
          const up = e.key === "ArrowUp"
          const next = nextStep(from, step, up)
          if (up ? next > max && from >= max : next < min && from <= min) return
          const n = Math.min(max, Math.max(min, next))
          edit(formatNumber(n, 6))
          if (!commitOnBlur && n !== value) onChange(n)
        }
        if (commitOnBlur && e.key === "Escape") setDraft(null)
        if (commitOnBlur && e.key === "Enter") e.currentTarget.blur()
      }}
      onBlur={() => {
        if (!draft) return
        setDraft(null)
        const n = parseDecimal(draft.text)
        if (n === null) {
          if (draft.before !== value && Number.isFinite(draft.before)) onChange(draft.before)
        } else if (commitOnBlur && n !== value) isolate(() => onChange(n))
      }}
    />
  )
}
