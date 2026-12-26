import { useState } from "react"

interface Version {
  text: string
}

interface Rewrite {
  before: Version
  after: Version
  from: number
  to: number
}

/** The editor restores the same settings objects. The field supplies fresh ones and an explicit history event. */
export function useRewrites(value: Version, setLine: (line: number) => void) {
  const [seen, setSeen] = useState(value)
  const [steps, setSteps] = useState<Rewrite[]>([])
  const [pending, setPending] = useState<Omit<Rewrite, "after">>()
  if (pending && pending.before !== value) {
    setPending(undefined)
    setSteps([...steps.slice(-199), { ...pending, after: value }])
  }
  if (seen !== value) {
    setSeen(value)
    const step = steps.findLast((s) => s.after === seen && s.before === value || s.before === seen && s.after === value)
    if (step) setLine(step.before === value ? step.from : step.to)
  }
  function fieldHistory(text: string, undo: boolean) {
    const step = steps.findLast((s) => undo
      ? s.after.text === value.text && s.before.text === text
      : s.before.text === value.text && s.after.text === text)
    if (step) setLine(undo ? step.from : step.to)
  }
  function rewritten(from: number, to: number) {
    setPending({ before: value, from, to })
    setLine(to)
  }
  return { rewritten, fieldHistory }
}
