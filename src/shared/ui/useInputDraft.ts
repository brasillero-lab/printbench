import { useState } from "react"

export interface DraftState<T> {
  text: string | null
  /** Their echoes keep the draft. */
  sent: readonly T[]
  seen: T
}

// drei's `Html` renders in its own React root after the editor's commit, so a plain controlled input there snaps
// back after each key and a fast second key drops the first. The draft lives in the input's own root.
export function useInputDraft<T>(
  value: T,
  shown: string
): {
  value: string
  onType: (text: string, sent?: { value: T }) => void
  onBlur: () => void
} {
  const [state, setState] = useState<DraftState<T>>(() => ({ text: null, sent: [], seen: value }))
  const next = draftFor(state, value, shown)
  if (next !== state) setState(next)
  return {
    value: next.text ?? shown,
    onType: (text, sent) => setState((s) => ({ ...s, text, sent: sent ? [...s.sent, sent.value] : s.sent })),
    onBlur: () => setState((s) => ({ text: null, sent: [], seen: s.seen })),
  }
}

export function draftFor<T>(state: DraftState<T>, value: T, shown: string): DraftState<T> {
  let next = state
  // An echo of what this input sent keeps the draft; anything else, even an undo to an earlier typed value, replaces it.
  if (!Object.is(value, next.seen)) {
    const echo = next.sent.findIndex((v) => Object.is(v, value))
    next = echo >= 0 ? { ...next, sent: next.sent.slice(echo + 1), seen: value } : { text: null, sent: [], seen: value }
  }
  if (next.text !== null && next.text === shown) next = { text: null, sent: [], seen: value }
  return next
}
