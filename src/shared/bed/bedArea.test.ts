import { describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"

import { DEFAULT_BED_DEPTH, DEFAULT_BED_WIDTH, DEFAULT_BED_AREA, bedLabel, isDefaultBedArea } from "./bedArea"
import { BED_AREA_STORAGE_KEY, loadBedArea, saveBedArea, type BedAreaStorage } from "./storage"

class MemoryStorage implements BedAreaStorage {
  data = new Map<string, string>()
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, v)
  }
}

describe("shared bed area", () => {
  it("defaults to 260 × 260 mm, labelled by size only", () => {
    expect([DEFAULT_BED_WIDTH, DEFAULT_BED_DEPTH]).toEqual([260, 260])
    expect(DEFAULT_BED_AREA).toEqual({ bedWidth: 260, bedDepth: 260 })
    expect(isDefaultBedArea(DEFAULT_BED_AREA)).toBe(true)
    expect(bedLabel(DEFAULT_BED_AREA)).toBe("260 × 260 mm")
    expect(bedLabel({ bedWidth: 220, bedDepth: 180.5 })).toBe("220 × 180,5 mm")
    expect(bedLabel({ bedWidth: 220, bedDepth: 180 })).toBe("220 × 180 mm")
  })

  it("save → load round trip in localStorage under printbench:mesa", () => {
    const storage = new MemoryStorage()
    expect(BED_AREA_STORAGE_KEY).toBe("printbench:mesa")
    expect(loadBedArea(storage)).toEqual({ bedArea: DEFAULT_BED_AREA })
    expect(saveBedArea(storage, { bedWidth: 220, bedDepth: 180 })).toBeNull()
    expect(storage.getItem(BED_AREA_STORAGE_KEY)).toBe('{"bedWidth":220,"bedDepth":180}')
    expect(loadBedArea(storage)).toEqual({ bedArea: { bedWidth: 220, bedDepth: 180 } })
  })

  it("unreadable or invalid saved data falls back to 260 × 260 mm with a warning", () => {
    for (const text of ["{not json", "null", JSON.stringify({ bedWidth: 0, bedDepth: 200 }), JSON.stringify({ bedWidth: "220", bedDepth: 180 })]) {
      const storage = new MemoryStorage()
      storage.setItem(BED_AREA_STORAGE_KEY, text)
      const r = loadBedArea(storage)
      expect(r.bedArea).toEqual(DEFAULT_BED_AREA)
      expect(messageText(r.warning!)).toBe("A mesa salva não pôde ser lida; usando 260 × 260 mm.")
      expect(messageText(r.warning!, "en")).toBe("The saved bed could not be read; using 260 × 260 mm.")
    }
  })

  it("blocked or full storage never throws", () => {
    const throwing: BedAreaStorage = {
      getItem: () => {
        throw new DOMException("blocked", "SecurityError")
      },
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError")
      },
    }
    expect(loadBedArea(throwing)).toEqual({ bedArea: DEFAULT_BED_AREA })
    expect(loadBedArea(null)).toEqual({ bedArea: DEFAULT_BED_AREA })
    expect(messageText(saveBedArea(throwing, DEFAULT_BED_AREA)!)).toMatch(/^Não foi possível salvar a mesa/)
    expect(messageText(saveBedArea(null, DEFAULT_BED_AREA)!)).toMatch(/^Não foi possível salvar a mesa/)
  })
})
