import { useContext, type ComponentProps } from "react"

import { Input } from "@/components/ui/input"
import { formatNumber } from "@/shared/format"
import { nextStep, parseDecimal } from "./decimal"
import { FieldResetContext } from "./FieldReset"
import { useInputDraft } from "./useInputDraft"

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "step"> & {
  value: number
  step?: number
  /** Only for values that can erase data on the way: they apply on Enter or blur. */
  commitOnBlur?: boolean
  onChange: (value: number) => void
}

/**
 * A number that can be cleared and retyped. The typed text stays as it is until blur, and the last number stays in use
 * while the text is not one. It is a text input because a browser reads a separator by its own language, not the page's,
 * and drops the other one: 1.5 became 15.
 */
export function NumberInput({ value, step = 1, commitOnBlur, onChange, ...props }: Props) {
  const isolate = useContext(FieldResetContext)
  const draft = useInputDraft(value, Number.isFinite(value) ? formatNumber(value, 7) : "")
  const apply = (n: number, text: string) => {
    if (n === value) return draft.onType(text)
    draft.onType(text, { value: n })
    onChange(n)
  }
  return (
    <Input
      inputMode="decimal"
      autoComplete="off"
      {...props}
      type="text"
      value={draft.value}
      onChange={(e) => {
        const text = e.currentTarget.value
        const n = parseDecimal(text)
        if (n === null || (commitOnBlur && e.currentTarget === document.activeElement)) draft.onType(text)
        else apply(n, text)
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const from = parseDecimal(draft.value) ?? value
          if (!Number.isFinite(from)) return
          e.preventDefault()
          const n = nextStep(from, step, e.key === "ArrowUp")
          if (commitOnBlur) draft.onType(formatNumber(n, 7))
          else apply(n, formatNumber(n, 7))
        }
        if (commitOnBlur && e.key === "Escape") draft.onBlur()
        if (commitOnBlur && e.key === "Enter") e.currentTarget.blur()
      }}
      onBlur={() => {
        const n = parseDecimal(draft.value)
        draft.onBlur()
        if (commitOnBlur && n !== null && n !== value) isolate(() => onChange(n))
      }}
    />
  )
}
