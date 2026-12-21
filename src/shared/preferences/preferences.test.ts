import { describe, expect, it } from "vitest"

import { MemoryStorage } from "@/shared/test/memoryStorage"
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  decodePreferences,
  loadPreferences,
  savePreferences,
} from "./preferences"

describe("workbench preferences storage", () => {
  it("defaults to inline 3D line dimensions and round-trips valid choices", () => {
    const store = new MemoryStorage()
    expect(DEFAULT_PREFERENCES).toEqual({ dimensionStyle: "line" })
    expect(loadPreferences(store)).toEqual({ dimensionStyle: "line" })

    expect(savePreferences(store, { dimensionStyle: "floating" })).toBe(true)
    expect(loadPreferences(store)).toEqual({ dimensionStyle: "floating" })

    expect(savePreferences(store, { dimensionStyle: "line" })).toBe(true)
    expect(loadPreferences(store)).toEqual({ dimensionStyle: "line" })
  })

  it("falls back to defaults on invalid or unreadable storage", () => {
    const store = new MemoryStorage()
    store.setItem(PREFERENCES_STORAGE_KEY, "not-json")
    expect(loadPreferences(store)).toEqual(DEFAULT_PREFERENCES)

    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ dimensionStyle: "unknown" }))
    expect(loadPreferences(store)).toEqual(DEFAULT_PREFERENCES)
    expect(decodePreferences(null)).toEqual(DEFAULT_PREFERENCES)
    expect(loadPreferences(null)).toEqual(DEFAULT_PREFERENCES)
    expect(savePreferences(null, DEFAULT_PREFERENCES)).toBe(false)
  })
})
