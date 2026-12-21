// Every drag that began ends with exactly one "commit" or "revert", so the history never stays inside a
// transaction (where undo/redo are refused). A lost capture with `lost: "revert"` means no release happened.

export type DragEvent =
  | { type: "down"; x: number; y: number }
  | { type: "move"; x: number; y: number }
  | { type: "up"; x?: number; y?: number }
  | { type: "cancel" } // the system aborted the gesture
  | { type: "lost" }
  | { type: "escape" }
  | { type: "unmount" }
  | { type: "abort" } // unmount of an overlay whose unfinished drag must not be saved

export type DragEffect = "begin" | "commit" | "revert" | "select"

export type DragState =
  | { phase: "idle" }
  | { phase: "pressed"; x: number; y: number }
  | { phase: "dragging" }

export const DRAG_THRESHOLD_PX = 3

export const IDLE: DragState = { phase: "idle" }

export interface DragPolicy {
  lost?: "commit" | "revert"
}

export function dragStep(state: DragState, e: DragEvent, policy: DragPolicy = {}): { state: DragState; effects: DragEffect[] } {
  switch (state.phase) {
    case "idle":
      return e.type === "down" ? { state: { phase: "pressed", x: e.x, y: e.y }, effects: [] } : { state, effects: [] }
    case "pressed":
      if (e.type === "move") {
        return Math.hypot(e.x - state.x, e.y - state.y) > DRAG_THRESHOLD_PX
          ? { state: { phase: "dragging" }, effects: ["begin"] }
          : { state, effects: [] }
      }
      if (e.type === "up") return { state: IDLE, effects: ["select"] }
      if (e.type === "down") return { state, effects: [] }
      return { state: IDLE, effects: [] }
    case "dragging":
      if (e.type === "move" || e.type === "down") return { state, effects: [] }
      if (e.type === "cancel" || e.type === "escape" || e.type === "abort") return { state: IDLE, effects: ["revert"] }
      if (e.type === "lost" && policy.lost === "revert") return { state: IDLE, effects: ["revert"] }
      return { state: IDLE, effects: ["commit"] }
  }
}

// react-three-fiber 9 does not forward pointercancel / lostpointercapture to mesh handlers, so these are DOM listeners.
export function attachDragEnd(target: EventTarget, pointerId: number, feed: (e: DragEvent) => void): () => void {
  const map: [string, DragEvent][] = [
    ["pointerup", { type: "up" }],
    ["pointercancel", { type: "cancel" }],
    ["lostpointercapture", { type: "lost" }],
  ]
  const listeners = map.map(([name, event]) => {
    const listener = (e: Event) => {
      const p = e as Event & { pointerId?: number; clientX?: number; clientY?: number }
      if (p.pointerId !== pointerId) return
      feed(event.type === "up" && typeof p.clientX === "number" && typeof p.clientY === "number" ? { type: "up", x: p.clientX, y: p.clientY } : event)
    }
    target.addEventListener(name, listener, true)
    return [name, listener] as const
  })
  return () => {
    for (const [name, listener] of listeners) target.removeEventListener(name, listener, true)
  }
}

export class DragController {
  private state: DragState = IDLE
  private upAt: [number, number] | null = null
  private detach: (() => void) | null = null
  private onEffect: (fx: DragEffect) => void
  private onIdle: () => void
  private readonly unmount: "commit" | "revert"
  private readonly policy: DragPolicy

  constructor(onEffect: (fx: DragEffect) => void = () => {}, onIdle: () => void = () => {}, opts: { unmount?: "commit" | "revert"; lost?: "commit" | "revert" } = {}) {
    this.onEffect = onEffect
    this.onIdle = onIdle
    this.unmount = opts.unmount ?? "commit"
    this.policy = { lost: opts.lost ?? "commit" }
  }

  setHandlers(onEffect: (fx: DragEffect) => void, onIdle: () => void): void {
    this.onEffect = onEffect
    this.onIdle = onIdle
  }

  get phase(): DragState["phase"] {
    return this.state.phase
  }

  // Set before the pointerup's "select" or "commit" effect runs, so the release can be sampled as the last point.
  get releasePoint(): readonly [number, number] | null {
    return this.upAt
  }

  down(x: number, y: number, pointerId: number, target: EventTarget): void {
    if (this.state.phase !== "idle") this.feed({ type: "unmount" })
    this.feed({ type: "down", x, y })
    this.detach = attachDragEnd(target, pointerId, (e) => this.feed(e))
  }

  move(x: number, y: number): DragState["phase"] {
    return this.feed({ type: "move", x, y })
  }

  escape(): void {
    this.feed({ type: "escape" })
  }

  dispose(): void {
    this.feed({ type: this.unmount === "revert" ? "abort" : "unmount" })
  }

  private feed(e: DragEvent): DragState["phase"] {
    const wasActive = this.state.phase !== "idle"
    if (e.type === "down") this.upAt = null
    if (e.type === "up") this.upAt = e.x !== undefined && e.y !== undefined ? [e.x, e.y] : null
    const r = dragStep(this.state, e, this.policy)
    this.state = r.state
    for (const fx of r.effects) this.onEffect(fx)
    if (wasActive && r.state.phase === "idle") {
      this.detach?.()
      this.detach = null
      this.onIdle()
    }
    return r.state.phase
  }
}
