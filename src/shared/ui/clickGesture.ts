// OrbitControls' `start` fires on every primary press, a stationary click included, so it never classifies anything.

/** px. */
export const CLICK_MAX_PX = 5

// An orbit back to its start pixel stays a drag; a second pointer during the press (pinch) makes it one too.
export class ClickGestureTracker {
  private active: { pointerId: number; x: number; y: number; moved: boolean; released: boolean } | null = null

  down(pointerId: number, x: number, y: number): void {
    if (this.active && !this.active.released && this.active.pointerId !== pointerId) {
      this.active.moved = true
      return
    }
    this.active = { pointerId, x, y, moved: false, released: false }
  }

  move(pointerId: number, x: number, y: number): void {
    if (!this.active || this.active.released || this.active.pointerId !== pointerId) return
    if (Math.hypot(x - this.active.x, y - this.active.y) > CLICK_MAX_PX) {
      this.active.moved = true
    }
  }

  release(pointerId: number, x: number, y: number): void {
    if (this.active?.pointerId !== pointerId) return
    this.move(pointerId, x, y)
    // A click can follow pointerup, but if it never arrives the next press starts a fresh gesture.
    this.active.released = true
  }

  cancel(pointerId?: number): void {
    if (!this.active) return
    if (pointerId === undefined || this.active.pointerId === pointerId) {
      this.active = null
    }
  }

  consumeClick(x: number, y: number, r3fDelta = 0): boolean {
    const g = this.active
    this.active = null
    if (!g || g.moved) return false
    if (r3fDelta > CLICK_MAX_PX) return false
    return Math.hypot(x - g.x, y - g.y) <= CLICK_MAX_PX
  }
}

// Window capture phase, so moves of a captured or orbiting pointer count too.
export function trackPointerTravel(target: EventTarget, tracker: ClickGestureTracker): () => void {
  const onMove = (e: Event) => {
    const p = e as PointerEvent
    tracker.move(p.pointerId, p.clientX, p.clientY)
  }
  const onUp = (e: Event) => {
    const p = e as PointerEvent
    tracker.release(p.pointerId, p.clientX, p.clientY)
  }
  const onCancel = (e: Event) => tracker.cancel((e as PointerEvent).pointerId)
  target.addEventListener("pointermove", onMove, true)
  target.addEventListener("pointerup", onUp, true)
  target.addEventListener("pointercancel", onCancel, true)
  return () => {
    target.removeEventListener("pointermove", onMove, true)
    target.removeEventListener("pointerup", onUp, true)
    target.removeEventListener("pointercancel", onCancel, true)
  }
}

export function acceptClick(tracker: ClickGestureTracker, e: { delta: number; nativeEvent: { button: number; clientX: number; clientY: number } }): boolean {
  if (e.nativeEvent.button !== 0) {
    tracker.cancel()
    return false
  }
  return tracker.consumeClick(e.nativeEvent.clientX, e.nativeEvent.clientY, e.delta)
}
