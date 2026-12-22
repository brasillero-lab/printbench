import { messageText } from "@/i18n/testing"
import { describe, expect, it } from "vitest"

import { formatCount, formatMm, formatNumber } from "@/shared/format"
import { DEFAULT_BASEPLATE_BUILD, baseplateParamErrors as baseplateParamErrorsMessages } from "./baseplate"
import { DEFAULT_BIN, binParamErrors as binParamMessages } from "./bin"

const baseplateParamErrors = (...args: Parameters<typeof baseplateParamErrorsMessages>) => baseplateParamErrorsMessages(...args).map((m) => messageText(m))

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

describe("pt-BR display formatting", () => {
  it("uses a decimal comma, no grouping for lengths, grouping for counts", () => {
    expect(formatNumber(83.5)).toBe("83,5")
    expect(formatNumber(21)).toBe("21")
    expect(formatNumber(0.954)).toBe("0,95")
    expect(formatNumber(40.2, 1, 1)).toBe("40,2")
    expect(formatNumber(40, 1, 1)).toBe("40,0")
    expect(formatMm(1234.5)).toBe("1234,5 mm")
    expect(formatCount(18316)).toBe("18.316")
  })

  it("validation messages show mm with a decimal comma", () => {
    const [bin] = binParamErrors({ ...DEFAULT_BIN, cellsX: 1, cellsY: 1, wallThickness: 20.75 })
    expect(bin).toContain("20,75 mm")
    const [plate] = baseplateParamErrors({ ...DEFAULT_BASEPLATE_BUILD, cellsX: 3, fitWidth: 125.5 })
    expect(plate).toContain("125,5 mm")
    expect(plate).not.toMatch(/\d\.\d/)
  })
})
