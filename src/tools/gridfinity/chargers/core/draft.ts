import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import {
  isDefault,
  isGrid,
  MAX_SIDE,
  resize,
  sideValid,
  type Grid,
} from "./grid"

export type Axis = "columns" | "rows"

// Keep invalid input in history without allocating cells or losing the last grid.
export interface Draft extends Grid {
  invalid?: Partial<Record<Axis, number>>
}

export function isDraft(value: unknown): value is Draft {
  if (!isGrid(value)) return false
  const { invalid } = value as Draft
  return (
    invalid === undefined ||
    (!!invalid &&
      Object.keys(invalid).length > 0 &&
      typeof invalid === "object" &&
      !Array.isArray(invalid) &&
      Object.entries(invalid).every(
        ([key, n]) =>
          (key === "columns" || key === "rows") &&
          Number.isFinite(n) &&
          !sideValid(n)
      ))
  )
}

export function sizeError(grid: Draft, axis: Axis): Message | undefined {
  if (grid.invalid?.[axis] !== undefined)
    return message("chargers.errors.size", { max: formatNumber(MAX_SIDE), axis })
}

export function isDefaultDraft(grid: Draft) {
  return !grid.invalid && isDefault(grid)
}

export function requestSize(grid: Draft, axis: Axis, value: number): Draft {
  if (!sideValid(value))
    return { ...grid, invalid: { ...grid.invalid, [axis]: value } }
  const next = resize(
    grid,
    axis === "columns" ? value : grid.columns,
    axis === "rows" ? value : grid.rows
  )
  if (!grid.invalid) return next
  const invalid = { ...grid.invalid }
  delete invalid[axis]
  return { ...next, invalid: Object.keys(invalid).length ? invalid : undefined }
}
