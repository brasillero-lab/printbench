import { describe, expect, it } from "vitest"

import { DragController, IDLE, dragStep, type DragEffect, type DragEvent, type DragState } from "./dragSession"
import { historyReducer, type Action, type State } from "./useHistory"

function simulate(events: (DragEvent | { type: "undo" })[]) {
  let drag: DragState = IDLE
  let hist: State<number> = { past: [], present: 0, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
  const effects: DragEffect[] = []
  const apply = (a: Action<number>) => (hist = historyReducer(hist, a))
  for (const e of events) {
    if (e.type === "undo") {
      apply({ type: "undo" })
      continue
    }
    const r = dragStep(drag, e)
    drag = r.state
    for (const fx of r.effects) {
      effects.push(fx)
      if (fx === "begin") apply({ type: "begin" })
      if (fx === "commit") apply({ type: "commit" })
      if (fx === "revert") apply({ type: "cancel" })
    }
    if (e.type === "move" && drag.phase === "dragging") apply({ type: "set", update: () => e.x, at: 0 })
  }
  return { drag, hist, effects }
}

const press = { type: "down", x: 0, y: 0 } as const
const move = (x: number) => ({ type: "move", x, y: 0 }) as const

describe("drag transaction", () => {
  it("a drag is one undo step", () => {
    const { hist, effects } = simulate([press, move(10), move(20), move(30), { type: "up" }])
    expect(effects).toEqual(["begin", "commit"])
    expect(hist.present).toBe(30)
    expect(hist.base).toBeUndefined()
    expect(hist.past).toEqual([0])
  })

  it("a press without movement selects and records nothing", () => {
    const { hist, effects } = simulate([press, move(2), { type: "up" }])
    expect(effects).toEqual(["select"])
    expect(hist.past).toEqual([])
  })

  it("Escape and pointercancel revert to the start of the drag", () => {
    for (const end of [{ type: "escape" }, { type: "cancel" }] as const) {
      const { hist, effects } = simulate([press, move(10), move(20), end])
      expect(effects).toEqual(["begin", "revert"])
      expect(hist.present).toBe(0)
      expect(hist.base).toBeUndefined()
      expect(hist.past).toEqual([])
    }
  })

  it("lost capture and unmount commit, never leaving a transaction open", () => {
    for (const end of [{ type: "lost" }, { type: "unmount" }] as const) {
      const { drag, hist } = simulate([press, move(10), end])
      expect(drag.phase).toBe("idle")
      expect(hist.base).toBeUndefined()
      expect(hist.present).toBe(10)
    }
  })

  it("toolbar undo works right after a drag (no stuck transaction)", () => {
    const { hist } = simulate([press, move(10), { type: "up" }, { type: "undo" }])
    expect(hist.present).toBe(0)
    expect(hist.future).toEqual([10])
    const c = simulate([press, move(10), { type: "up" }, press, move(50), { type: "escape" }, { type: "undo" }])
    expect(c.hist.present).toBe(0)
  })

  it("undo is refused during a transaction (why every drag must end)", () => {
    const { hist } = simulate([press, move(10), { type: "undo" }])
    expect(hist.present).toBe(10)
    expect(hist.base).toBe(0)
  })
})

describe("DragController with native end events", () => {
  /** Node has Event/EventTarget but no PointerEvent. */
  const pointer = (type: string, pointerId: number) => Object.assign(new Event(type, { bubbles: true }), { pointerId })

  function setup() {
    const target = new EventTarget()
    let hist: State<number> = { past: [], present: 0, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    let idle = 0
    const effects: DragEffect[] = []
    const ctl = new DragController(
      (fx) => {
        effects.push(fx)
        if (fx === "begin") hist = historyReducer(hist, { type: "begin" })
        if (fx === "commit") hist = historyReducer(hist, { type: "commit" })
        if (fx === "revert") hist = historyReducer(hist, { type: "cancel" })
      },
      () => idle++
    )
    const dragTo = (x: number) => {
      if (ctl.move(x, 0) === "dragging") hist = historyReducer(hist, { type: "set", update: () => x, at: 0 })
    }
    return { target, ctl, dragTo, effects, get hist() { return hist }, get idle() { return idle } }
  }

  for (const [event, effect, present] of [
    ["pointercancel", "revert", 0],
    ["lostpointercapture", "commit", 40],
    ["pointerup", "commit", 40],
  ] as const) {
    it(`a native ${event} ends the drag (${effect}) and closes the transaction`, () => {
      const t = setup()
      t.ctl.down(0, 0, 7, t.target)
      t.dragTo(20)
      t.dragTo(40)
      t.target.dispatchEvent(pointer(event, 99))
      expect(t.ctl.phase).toBe("dragging")
      t.target.dispatchEvent(pointer(event, 7))
      expect(t.ctl.phase).toBe("idle")
      expect(t.effects).toEqual(["begin", effect])
      expect(t.hist.base).toBeUndefined()
      expect(t.hist.present).toBe(present)
      expect(t.idle).toBe(1)
      t.target.dispatchEvent(pointer("pointerup", 7))
      t.target.dispatchEvent(pointer("pointercancel", 7))
      expect(t.effects).toEqual(["begin", effect])
      expect(t.idle).toBe(1)
      expect(historyReducer(t.hist, { type: "undo" }).base).toBeUndefined()
    })
  }

  it("the release point: a pointerup's client position is known when its effect runs, and cleared by the next press", () => {
    const target = new EventTarget()
    const seen: (readonly [number, number] | null)[] = []
    const ctl: DragController = new DragController((fx) => (fx === "select" || fx === "commit") && seen.push(ctl.releasePoint))
    ctl.down(0, 0, 3, target)
    target.dispatchEvent(Object.assign(pointer("pointerup", 3), { clientX: 120, clientY: 45 }))
    ctl.down(0, 0, 3, target)
    expect(ctl.releasePoint).toBeNull()
    ctl.move(10, 0)
    target.dispatchEvent(Object.assign(pointer("pointerup", 3), { clientX: 130, clientY: 50 }))
    expect(seen).toEqual([[120, 45], [130, 50]])
  })

  it("with lost: \"revert\" (the resize handles), a native lostpointercapture reverts; the default still commits", () => {
    const run = (opts?: { lost: "commit" | "revert" }) => {
      const target = new EventTarget()
      const effects: DragEffect[] = []
      const ctl = new DragController((fx) => effects.push(fx), () => {}, opts)
      ctl.down(0, 0, 3, target)
      ctl.move(20, 0)
      target.dispatchEvent(pointer("lostpointercapture", 3))
      return { phase: ctl.phase, effects }
    }
    expect(run({ lost: "revert" })).toEqual({ phase: "idle", effects: ["begin", "revert"] })
    expect(run()).toEqual({ phase: "idle", effects: ["begin", "commit"] })
    expect(run({ lost: "commit" })).toEqual({ phase: "idle", effects: ["begin", "commit"] })
    // The policy only touches a drag: a lost capture of a mere press still does nothing.
    expect(dragStep({ phase: "pressed", x: 0, y: 0 }, { type: "lost" }, { lost: "revert" })).toEqual({ state: IDLE, effects: [] })
  })

  it("Escape reverts and dispose (unmount) commits, both detaching", () => {
    const a = setup()
    a.ctl.down(0, 0, 1, a.target)
    a.dragTo(10)
    a.ctl.escape()
    expect(a.hist.present).toBe(0)
    expect(a.hist.base).toBeUndefined()
    a.target.dispatchEvent(pointer("pointerup", 1))
    expect(a.effects).toEqual(["begin", "revert"])

    const b = setup()
    b.ctl.down(0, 0, 1, b.target)
    b.dragTo(10)
    b.ctl.dispose()
    expect(b.hist.present).toBe(10)
    expect(b.hist.base).toBeUndefined()
    expect(b.idle).toBe(1)
  })

  it("a press released without moving selects, via the native pointerup", () => {
    const t = setup()
    t.ctl.down(0, 0, 3, t.target)
    t.target.dispatchEvent(pointer("pointerup", 3))
    expect(t.effects).toEqual(["select"])
    expect(t.idle).toBe(1)
  })
})
