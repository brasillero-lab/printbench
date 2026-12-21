import { useLayoutEffect, useState } from "react"

// Only a successful build can advance the preview while the final request is pending.
export function acceptPreview(reply: { revision: number; ok: boolean }, state: { shown: number; current: number; dragging?: boolean }): boolean {
  if (reply.revision === state.current) return true
  return reply.ok && !!state.dragging && reply.revision > state.shown
}

// Trace IDs increase even when undo returns to a previously displayed object.
export function previewSequence() {
  let current = 0
  let shown = 0
  let gesture: symbol | null = null
  return {
    drag: {
      start() { gesture = Symbol() },
      end() { gesture = null },
    },
    invalidate() {
      current = 0
      if (gesture) gesture = Symbol()
    },
    request(revision: number) {
      current = revision
      const started = gesture
      return (ok: boolean) => {
        const dragging = started !== null && started === gesture
        if (!acceptPreview({ revision, ok }, { shown, current, dragging })) return false
        shown = revision
        return true
      }
    },
  }
}

export function usePreviewSequence() {
  const [sequence] = useState(previewSequence)
  useLayoutEffect(() => sequence.invalidate, [sequence])
  return sequence
}
