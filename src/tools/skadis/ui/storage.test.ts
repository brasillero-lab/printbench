import { describe, expect, it } from "vitest"

import { catalogPartIds } from "@/components/catalog"
import { DEFAULT_STATE, PARTS, type SkadisState } from "../core/params"
import { decodeSkadisState, encodeSkadisState, isDefaultPart } from "./storage"

const edited: SkadisState = {
  part: "shelf",
  fit: { thickness: 4.8, tongueWidth: 4.6, clearance: 0.5 },
  hook: { reach: 40, tipHeight: 12, armThickness: 7 },
  cup: { width: 90, depth: 50, height: 80, wall: 2, floor: 3, cornerRadius: 5 },
  shelf: { width: 200, depth: 80, floor: 5, lipHeight: 0, spacing: 160 },
  test: { series: "clearance" },
}

describe("saved state (printbench:skadis, v0)", () => {
  it("round-trips every setting", () => {
    expect(decodeSkadisState(encodeSkadisState(edited))).toEqual(edited)
  })

  it("falls back to the defaults on anything unreadable", () => {
    const raw = JSON.parse(encodeSkadisState(edited))
    const broken = [
      null,
      "{",
      JSON.stringify({ ...raw, v: 1 }),
      JSON.stringify({ ...raw, part: "drawer" }),
      JSON.stringify({ ...raw, fit: { ...raw.fit, thickness: "5" } }),
      JSON.stringify({ ...raw, shelf: { ...raw.shelf, spacing: 60 } }),
      JSON.stringify({ ...raw, test: { series: "all" } }),
    ]
    for (const b of broken) expect(decodeSkadisState(b)).toEqual(DEFAULT_STATE)
  })

  it("Restaurar is off only when the current part and the shared fit are the defaults", () => {
    expect(isDefaultPart(DEFAULT_STATE)).toBe(true)
    expect(isDefaultPart({ ...DEFAULT_STATE, cup: edited.cup })).toBe(true)
    expect(isDefaultPart({ ...DEFAULT_STATE, part: "cup", cup: edited.cup })).toBe(false)
    expect(isDefaultPart({ ...DEFAULT_STATE, fit: edited.fit })).toBe(false)
  })

  it("matches catalog part ids", () => {
    expect(catalogPartIds("skadis")).toEqual(PARTS)
  })
})
