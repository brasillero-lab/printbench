import { expect, it } from "vitest"
import { previewSequence } from "./previewSequence"

it("shows progress only inside the same gesture, and finishes on the last request", () => {
  const sequence = previewSequence()
  const initial = sequence.request(1)
  sequence.drag.start()
  const slow = sequence.request(2)
  const intermediate = sequence.request(3)
  const late = sequence.request(4)
  const last = sequence.request(5)
  expect(initial(true)).toBe(false)
  expect(intermediate(false)).toBe(false)
  expect(intermediate(true)).toBe(true)
  expect(slow(true)).toBe(false)
  sequence.drag.end()
  expect(late(true)).toBe(false)
  expect(last(true)).toBe(true)
})

it("rejects results from a previous gesture and invalidated requests", () => {
  const sequence = previewSequence()
  sequence.drag.start()
  const previous = sequence.request(1)
  sequence.drag.end()
  sequence.drag.start()
  const pending = sequence.request(2)
  expect(previous(true)).toBe(false)
  sequence.invalidate()
  expect(pending(false)).toBe(false)
  const retry = sequence.request(3)
  expect(pending(true)).toBe(false)
  expect(retry(false)).toBe(true)
})
