import { useState } from "react"

interface Version {
  text: string
  line: number
}

/** Keeps the person on the same line of a list when a change of the whole text is undone or redone, by the field or by the editor. */
export function useRewrites(text: string, setLine: (line: number) => void) {
  const [last, setLast] = useState<{ before: Version; after: Version }>()
  const [seen, setSeen] = useState(text)
  if (seen !== text) {
    setSeen(text)
    // Only an undo or a redo goes from one to the other in one step.
    if (last && seen === last.after.text && text === last.before.text) setLine(last.before.line)
    if (last && seen === last.before.text && text === last.after.text) setLine(last.after.line)
  }
  return (before: Version, after: Version) => setLast({ before, after })
}
