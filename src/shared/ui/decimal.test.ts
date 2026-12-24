import { expect, it } from "vitest"

import { nextStep, parseDecimal } from "./decimal"
import { draftFor } from "./useInputDraft"

it("reads a comma and a point as the same separator", () => {
  expect(["1.5", "1,5", "30", " 7,25 ", "-2", ",5", "1,", "0"].map(parseDecimal)).toEqual([1.5, 1.5, 30, 7.25, -2, 0.5, 1, 0])
})

it("reads no number from an unfinished or ambiguous text", () => {
  expect(["", "-", ",", "1.234,5", "1,2,3", "4a", "1e3"].map(parseDecimal)).toEqual(Array(7).fill(null))
})

it("moves to the next multiple of the step", () => {
  expect(nextStep(4, 0.1, true)).toBe(4.1)
  expect(nextStep(0.3, 0.1, false)).toBe(0.2)
  expect(nextStep(2.54, 0.5, true)).toBe(3)
  expect(nextStep(2.54, 0.5, false)).toBe(2.5)
  expect(nextStep(1, 5, false)).toBe(0)
})

it("lets a person clear 40 and type 30", () => {
  let state = { text: null as string | null, sent: [] as number[], seen: 40 }
  let value = 40
  for (const text of ["4", "", "3", "30"]) {
    const n = parseDecimal(text)
    state = { ...state, text, sent: n === null ? state.sent : [...state.sent, n] }
    if (n !== null) value = n
    state = { ...draftFor(state, value, String(value)), sent: [...draftFor(state, value, String(value)).sent] }
    expect(state.text ?? String(value)).toBe(text)
  }
  expect(value).toBe(30)
})
