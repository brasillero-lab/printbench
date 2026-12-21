import { describe, expect, it } from "vitest"

import { draftFor, type DraftState } from "@/shared/ui/useInputDraft"
import { parseCount } from "./countDraft"

/** What CountField does with one keystroke's text: keep it as the draft, and send it only when it parses. */
function type(s: DraftState<number>, text: string, commit: (n: number) => void): DraftState<number> {
  const n = parseCount(text)
  if (n === null) return { ...s, text }
  commit(n)
  return { ...s, text, sent: [...s.sent, n] }
}

describe("count field draft", () => {
  it("parses whole and decimal numbers, nothing else", () => {
    expect([parseCount("12"), parseCount(" 3 "), parseCount("2,5"), parseCount("-1")]).toEqual([12, 3, 2.5, -1])
    expect([parseCount(""), parseCount("-"), parseCount("1e"), parseCount("1."), parseCount("abc")]).toEqual([null, null, null, null, null])
  })

  it("Backspace on 1 then 2 gives 2, not 12: the emptied text stays and sends nothing", () => {
    let value = 1
    const sent: number[] = []
    const commit = (n: number) => {
      sent.push(n)
      value = n
    }
    let s: DraftState<number> = { text: null, sent: [], seen: 1 }
    s = draftFor(type(s, "", commit), value, String(value))
    // The board keeps 1; the field shows the empty draft, not "1".
    expect(value).toBe(1)
    expect(s.text).toBe("")
    expect(parseCount(s.text ?? String(value))).toBeNull()
    s = draftFor(type(s, "2", commit), value, String(value))
    expect(sent).toEqual([2])
    expect(s.text ?? String(value)).toBe("2")
  })
})
