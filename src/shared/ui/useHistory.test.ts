import { describe, expect, it } from "vitest"

import { MemoryStorage } from "@/shared/test/memoryStorage"
import { historyReducer, historySlot, legacyLocalDraft, type Action, type DraftCodec, type State } from "./useHistory"

const start: State<number> = { past: [], present: 0, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
const run = (actions: Action<number>[], s = start) => actions.reduce(historyReducer<number>, s)
const set = (v: number, mergeKey?: string, at = 0): Action<number> => ({ type: "set", update: () => v, mergeKey, at })

describe("history", () => {
  it("records one step per change and undoes/redoes", () => {
    const s = run([set(1), set(2), { type: "undo" }])
    expect(s.present).toBe(1)
    expect(run([{ type: "redo" }], s).present).toBe(2)
    expect(run([{ type: "undo" }, { type: "undo" }, { type: "undo" }], s).present).toBe(0)
  })

  it("merges quick changes with the same key (slider drags, typing)", () => {
    const s = run([set(1, "w", 0), set(2, "w", 300), set(3, "w", 600)])
    expect(s.past).toEqual([0])
    expect(run([set(4, "w", 2000)], s).past).toEqual([0, 3]) // after the window
    expect(run([set(4, "h", 700)], s).past).toEqual([0, 3]) // different key
  })

  it("a transaction (drag) is one step", () => {
    const s = run([{ type: "begin" }, set(1), set(2), set(3), { type: "commit" }])
    expect(s.present).toBe(3)
    expect(s.past).toEqual([0])
    expect(run([{ type: "undo" }], s).present).toBe(0)
    expect(run([{ type: "begin" }, { type: "commit" }]).past).toEqual([])
  })

  it("derives each resize from the start of the gesture, even after a pause", () => {
    const resize = (delta: number, at: number): Action<number> => ({
      type: "set", update: (_, base) => base + delta, at,
    })
    const drag = run([set(3), { type: "begin" }, resize(-2, 1)])
    expect(drag.present).toBe(1)
    const end = run([resize(7, 2000), { type: "commit" }, { type: "commit" }], drag)
    expect(end.present).toBe(10)
    expect(end.past).toEqual([0, 3])
    expect(run([resize(0, 2000), { type: "commit" }], drag).past).toEqual([0])
    expect(run([resize(1, 3000)], end).present).toBe(11)
  })

  it("a new change clears redo", () => {
    const s = run([set(1), set(2), { type: "undo" }, set(5)])
    expect(s.future).toEqual([])
    expect(s.past).toEqual([0, 1])
  })

  it("a slot keeps the whole history for the next editor in the tab", () => {
    const slot = historySlot<number>()
    expect(slot.read()).toBeUndefined()
    const s = run([set(1), set(2), { type: "undo" }])
    slot.write(s)
    expect(slot.read()).toEqual({ ...start, past: [0], present: 1, future: [2] })
  })

  it("a sealed edit is its own step: a field reset never merges with typing around it", () => {
    const s = run([set(1, "w", 0), { type: "seal" }, set(5, "w", 100), { type: "seal" }, set(6, "w", 200)])
    expect(s.past).toEqual([0, 1, 5])
    expect(run([{ type: "undo" }], s).present).toBe(5)
    expect(run([{ type: "undo" }, { type: "undo" }], s).present).toBe(1)
    // Without the seals the three edits are one step.
    expect(run([set(1, "w", 0), set(5, "w", 100), set(6, "w", 200)]).past).toEqual([0])
  })

  it("a recovered draft stays flagged until an edit, an undo or a settle", () => {
    const recovered: State<number> = { ...start, present: 7, recovered: 7 }
    expect(run([set(8)], recovered).recovered).toBeUndefined()
    expect(run([{ type: "settle" }], recovered).recovered).toBeUndefined()
    expect(run([{ type: "seal" }, { type: "begin" }, { type: "cancel" }], recovered).recovered).toBe(7)
    // Começar do zero is one step; undo brings the draft back without asking again.
    const fresh = run([set(0), { type: "undo" }], recovered)
    expect([fresh.present, fresh.recovered]).toEqual([7, undefined])
  })
})

const codec: DraftCodec<number> = {
  key: "draft",
  encode: String,
  decode: (raw) => (Number.isFinite(Number(raw)) ? Number(raw) : undefined),
}

describe("draft slot", () => {
  it("mirrors the last committed value into the tab's storage, never a drag in progress or the history", () => {
    const store = new MemoryStorage()
    const slot = historySlot(codec, () => store)
    slot.write(run([set(1), set(2)]))
    expect(store.data.get("draft")).toBe("2")
    slot.write(run([set(1), { type: "begin" }, set(9)]))
    expect(store.data.get("draft")).toBe("2")
    const again = historySlot(codec, () => store)
    expect(again.read()).toBeUndefined()
    expect(again.recover()).toBe(2)
  })

  it("preserves an unreadable draft on mount until an edit replaces it", () => {
    const store = new MemoryStorage()
    store.data.set("draft", "unknown")
    const slot = historySlot(codec, () => store)
    expect(slot.recover()).toBeUndefined()
    slot.write(start)
    slot.write(start)
    expect(store.data.get("draft")).toBe("unknown")
    expect(slot.read()?.present).toBe(0)
    slot.write(run([set(3)]))
    expect(store.data.get("draft")).toBe("3")
    slot.write(run([set(3), { type: "undo" }]))
    expect(store.data.get("draft")).toBe("0")
  })

  it("drops what it cannot read and survives storage that throws", () => {
    const store = new MemoryStorage(["draft"])
    store.data.set("draft", "x")
    const slot = historySlot(codec, () => store)
    expect(slot.recover()).toBeUndefined()
    expect(() => slot.write(run([set(3)]))).not.toThrow()
    expect(slot.read()?.present).toBe(3)
    const blocked = historySlot(codec, () => {
      throw new Error("blocked")
    })
    expect(blocked.recover()).toBeUndefined()
  })

  it("offers an older build's localStorage value once, then later tabs start clean", () => {
    const local = new MemoryStorage()
    local.data.set("old", "4")
    const original = globalThis.localStorage
    Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true })
    try {
      const legacy = legacyLocalDraft("old", codec.decode)
      const tab = new MemoryStorage()
      const first = historySlot({ ...codec, legacy }, () => tab)
      expect(first.recover()).toBe(4)
      expect(first.recover()).toBe(4)
      const full = historySlot({ ...codec, legacy }, () => new MemoryStorage(["draft"]))
      full.write({ ...start, present: 4, recovered: full.recover() })
      expect(first.recover()).toBe(4)
      first.write({ ...start, present: 4, recovered: 4 })
      expect(historySlot({ ...codec, legacy }, () => new MemoryStorage()).recover()).toBeUndefined()
      expect(local.data.get("old")).toBe("4")
    } finally {
      Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true })
    }
  })
})
