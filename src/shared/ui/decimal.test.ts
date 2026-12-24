import { expect, it } from "vitest"

import { nextStep, parseDecimal } from "./decimal"

it("reads a comma and a point as the same separator", () => {
  expect(["1.5", "1,5", "30", " 7,25 ", "-2", ",5", "1,", "0"].map(parseDecimal)).toEqual([1.5, 1.5, 30, 7.25, -2, 0.5, 1, 0])
})

it("reads no number from an unfinished or ambiguous text", () => {
  expect(["", "-", ",", "1.234,5", "1,2,3", "4a", "1e3", "9".repeat(310)].map(parseDecimal)).toEqual(Array(8).fill(null))
})

it("moves to the next multiple of the step", () => {
  expect(nextStep(4, 0.1, true)).toBe(4.1)
  expect(nextStep(0.3, 0.1, false)).toBe(0.2)
  expect(nextStep(2.54, 0.5, true)).toBe(3)
  expect(nextStep(2.54, 0.5, false)).toBe(2.5)
  expect(nextStep(1, 5, false)).toBe(0)
  expect(nextStep(2.333333, 1 / 3, true)).toBeCloseTo(8 / 3, 9)
  expect(nextStep(2.333333, 1 / 3, false)).toBeCloseTo(2, 9)
})
