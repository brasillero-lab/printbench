import { useRef, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import type { History } from "@/shared/ui/useHistory"
import { retype } from "./TextLinesField"

/** Replaces the whole text in one step, which the undo of the field and the one of the editor take back. */
export function RewriteButton<P extends { text: string }>({ history, text, onDone, children }: { history: History<P>; text: string; onDone?: () => void; children: ReactNode }) {
  const touched = useRef(false)
  function rewrite(tapped: boolean) {
    const field = document.getElementById("text")
    history.isolate(() => {
      // A tap outside the field doesn't type, because the focus would open a phone's keyboard.
      const typed = field instanceof HTMLTextAreaElement && (!tapped || document.activeElement === field) && retype(field, text)
      if (!typed) history.set((prev) => ({ ...prev, text }))
    })
    onDone?.()
  }
  return (
    <Button
      variant="outline"
      size="sm"
      onPointerDown={(e) => {
        touched.current = e.pointerType !== "mouse"
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => rewrite(touched.current && e.detail > 0)}
    >
      {children}
    </Button>
  )
}
