import { expect, it } from "vitest"
import { messageText } from "@/i18n/testing"
import { DEFAULT_GRID } from "./grid"
import { isDraft, isDefaultDraft, requestSize, sizeError } from "./draft"

it("keeps both invalid inputs without resizing the grid until corrected", () => {
  const invalid = requestSize(
    requestSize(DEFAULT_GRID, "rows", 1.5),
    "columns",
    11
  )
  expect(isDraft(JSON.parse(JSON.stringify(invalid)))).toBe(true)
  expect(isDefaultDraft(invalid)).toBe(false)
  expect(invalid.cells).toBe(DEFAULT_GRID.cells)
  const fixed = requestSize(invalid, "columns", 10)
  expect(sizeError(fixed, "columns")).toBeUndefined()
  const rows = sizeError(fixed, "rows")!
  expect(messageText(rows)).toBe("Use de 1 a 10 linhas inteiras.")
  expect(messageText(rows, "en")).toBe("Use 1 to 10 whole rows.")
  expect(fixed.cells).toHaveLength(10)
  expect(requestSize(fixed, "rows", 10).invalid).toBeUndefined()
  expect(isDraft({ ...fixed, invalid: { rows: "10" } })).toBe(false)
})
