// The event's own timestamp is when the browser received it, before any handler ran; hover moves don't count.

const EVENTS = ["pointerdown", "pointermove", "pointerup", "keydown", "input", "change", "click", "wheel"] as const

let last = Number.NEGATIVE_INFINITY
// A busy page delivers an input late, and that wait is part of the edit's time.
let seen = Number.NEGATIVE_INFINITY
let users = 0
let detach: (() => void) | null = null

/** Exported for tests. */
export function recordInput(e: { type: string; timeStamp: number; buttons?: number }, now: number): void {
  if (e.type === "pointermove" && !e.buttons) return
  const t = e.timeStamp > 0 && e.timeStamp <= now && now - e.timeStamp <= 2000 ? e.timeStamp : now
  last = Math.max(last, t)
  seen = now
}

/** Counted: each user calls the returned function once to stop. */
export function attachInputClock(): () => void {
  users++
  if (!detach && typeof window !== "undefined") {
    const on = (e: Event) => recordInput(e as PointerEvent, performance.now())
    for (const t of EVENTS) window.addEventListener(t, on, { capture: true, passive: true })
    detach = () => {
      for (const t of EVENTS) window.removeEventListener(t, on, { capture: true })
    }
  }
  return () => {
    users--
    if (users === 0) {
      detach?.()
      detach = null
    }
  }
}

// 200 ms by default: a heavy editor renders the change tens of ms after the input, more in development.
// Null means the change came from elsewhere (a load, a reply, a timer).
export function causalInput(now: number, maxAge = 200): number | null {
  return now - seen <= maxAge && seen <= now ? last : null
}

export function resetInputClock(): void {
  last = Number.NEGATIVE_INFINITY
  seen = Number.NEGATIVE_INFINITY
}
