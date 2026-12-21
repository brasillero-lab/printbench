import { describe, expect, it } from "vitest"

import { draftFor, type DraftState } from "./useInputDraft"

const typed = <T,>(s: DraftState<T>, text: string, sent?: T): DraftState<T> => ({
  ...s,
  text,
  sent: sent === undefined ? s.sent : [...s.sent, sent],
})

describe("draftFor", () => {
  it("holds fast typing while the value's echoes come back one by one, then lets go once it catches up", () => {
    let s: DraftState<string> = { text: null, sent: [], seen: "X" }
    s = typed(typed(s, "Xa", "Xa"), "Xab", "Xab")
    // The input's own root renders before the value arrives.
    s = draftFor(s, "X", "X")
    expect(s.text).toBe("Xab")
    s = draftFor(s, "Xa", "Xa")
    expect(s).toEqual({ text: "Xab", sent: ["Xab"], seen: "Xa" })
    s = draftFor(s, "Xab", "Xab")
    expect(s).toEqual({ text: null, sent: [], seen: "Xab" })
  })

  it("a number typed as 12.0 stays while it is edited, and a repair or undo replaces it at once", () => {
    let s: DraftState<number> = { text: null, sent: [], seen: 10 }
    for (const [text, v] of [["1", 1], ["12", 12], ["12.", 12], ["12.0", 12]] as const) s = draftFor(typed(s, text, v), s.seen, String(s.seen))
    s = draftFor(s, 1, "1")
    s = draftFor(s, 12, "12")
    expect(s.text).toBe("12.0")
    // A repair: shown focused or not.
    expect(draftFor(s, 5, "5").text).toBeNull()
    // Undo to a value typed on the way, or to the one before.
    expect(draftFor(s, 1, "1").text).toBeNull()
    expect(draftFor(s, 10, "10").text).toBeNull()
  })

  it("an emptied number field sends nothing and stays empty; nothing changes, nothing is replaced", () => {
    const s = typed<number>({ text: null, sent: [], seen: 10 }, "")
    expect(draftFor(s, 10, "10")).toBe(s)
    const idle: DraftState<number> = { text: null, sent: [], seen: 10 }
    expect(draftFor(idle, 10, "10")).toBe(idle)
  })

  it("a text going back to the default (undefined) replaces the draft", () => {
    const s = typed<string | undefined>({ text: null, sent: [], seen: "Ímãs" }, "Ímãs Ø6", "Ímãs Ø6")
    expect(draftFor(s, undefined, "Parafusos").text).toBeNull()
  })
})
