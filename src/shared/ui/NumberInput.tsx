import { useContext, useState, type ComponentProps } from "react"

import { Input } from "@/components/ui/input"
import { formatNumber } from "@/shared/format"
import { nextStep, parseDecimal } from "./decimal"
import { FieldResetContext } from "./FieldReset"

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "step"> & {
  value: number
  step?: number
  /** Only for values that can erase data on the way: they apply on Enter or blur. */
  commitOnBlur?: boolean
  onChange: (value: number) => void
}

const show = (value: number) => (Number.isFinite(value) ? formatNumber(value, 12) : "")

/**
 * A number that can be cleared and retyped. The typed text stays as it is until blur, even when the editor rounds the
 * number it gets, and the last number stays in use while the text is not one. It is a text input because a browser
 * reads a separator by its own language, not the page's, and drops the other one: 1.5 became 15.
 */
export function NumberInput({ value, step = 1, commitOnBlur, onChange, ...props }: Props) {
  const isolate = useContext(FieldResetContext)
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? show(value)
  return (
    <Input
      inputMode="decimal"
      autoComplete="off"
      {...props}
      type="text"
      value={text}
      onChange={(e) => {
        const typed = e.currentTarget.value
        const n = parseDecimal(typed)
        // Without focus there is no blur to end the draft.
        const focused = e.currentTarget === e.currentTarget.ownerDocument.activeElement
        if (focused) setDraft(typed)
        if (n !== null && n !== value && !(commitOnBlur && focused)) onChange(n)
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const from = parseDecimal(text) ?? value
          if (!Number.isFinite(from)) return
          e.preventDefault()
          const n = nextStep(from, step, e.key === "ArrowUp")
          setDraft(formatNumber(n, 6))
          if (!commitOnBlur && n !== value) onChange(n)
        }
        if (commitOnBlur && e.key === "Escape") setDraft(null)
        if (commitOnBlur && e.key === "Enter") e.currentTarget.blur()
      }}
      onBlur={() => {
        const n = draft === null ? null : parseDecimal(draft)
        setDraft(null)
        if (commitOnBlur && n !== null && n !== value) isolate(() => onChange(n))
      }}
    />
  )
}
