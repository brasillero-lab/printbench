import { describe, expect, it } from "vitest"

import { catalogPartIds } from "@/components/catalog"
import { DEFAULT_CHAIN_SETTINGS, DEFAULT_SOFA_STATE, DEFAULT_TRAY_SETTINGS, type SofaState } from "../core/params"
import { decodeSofaState, encodeSofaState, isDefaultPart } from "./storage"

describe("sofa draft codec (v0)", () => {
  it("round-trips every setting and falls back to defaults on unreadable values", () => {
    const custom: SofaState = {
      part: "chain",
      thickness: 10,
      tray: { width: 140, length: 240, cupCount: 3, cupDiameter: 75, cupDepth: 2.5, cornerRadius: 8, cupRimRadius: 0.5 },
      chain: {
        length: 80,
        linkCount: 5,
        linkWidth: 16,
        startConnector: "groove",
        endConnector: "none",
        hingeClearance: 0.3,
        railClearance: 0.2,
        hingesPerLink: 4,
        maxBendDeg: 110,
        barGap: 0.5,
        hingeStyle: "collar",
      },
    }
    expect(decodeSofaState(encodeSofaState(custom))).toEqual(custom)

    expect(decodeSofaState(null)).toEqual(DEFAULT_SOFA_STATE)
    expect(decodeSofaState("not-json")).toEqual(DEFAULT_SOFA_STATE)
    expect(decodeSofaState(JSON.stringify({ ...custom, v: 1 }))).toEqual(DEFAULT_SOFA_STATE)
    expect(decodeSofaState(JSON.stringify({ ...custom, v: 0, part: "other" }))).toEqual(DEFAULT_SOFA_STATE)
    // v0: a payload without the settings is refused, not migrated.
    expect(
      decodeSofaState(
        JSON.stringify({ v: 0, part: "tray", tray: custom.tray, chain: { length: 80, linkCount: 5 } })
      )
    ).toEqual(DEFAULT_SOFA_STATE)
    expect(
      decodeSofaState(JSON.stringify({ ...custom, v: 0, chain: { ...custom.chain, startConnector: "macho" } }))
    ).toEqual(DEFAULT_SOFA_STATE)
    // v0: no hingeStyle, or an unknown one, falls back to defaults.
    const { hingeStyle: _dropped, ...withoutStyle } = custom.chain
    void _dropped
    expect(decodeSofaState(JSON.stringify({ ...custom, v: 0, chain: withoutStyle }))).toEqual(DEFAULT_SOFA_STATE)
    expect(
      decodeSofaState(JSON.stringify({ ...custom, v: 0, chain: { ...custom.chain, hingeStyle: "dobradica" } }))
    ).toEqual(DEFAULT_SOFA_STATE)

    expect(decodeSofaState("{broken")).toEqual(DEFAULT_SOFA_STATE)
  })

  it("treats the shared thickness as part of each part's defaults", () => {
    expect(isDefaultPart(DEFAULT_SOFA_STATE)).toBe(true)
    expect(isDefaultPart({ ...DEFAULT_SOFA_STATE, thickness: 9 })).toBe(false)
    expect(isDefaultPart({ ...DEFAULT_SOFA_STATE, tray: { ...DEFAULT_TRAY_SETTINGS, cornerRadius: 5 } })).toBe(false)
    expect(
      isDefaultPart({ ...DEFAULT_SOFA_STATE, part: "chain", chain: { ...DEFAULT_CHAIN_SETTINGS, endConnector: "none" } })
    ).toBe(false)
    expect(
      isDefaultPart({ ...DEFAULT_SOFA_STATE, part: "chain", chain: { ...DEFAULT_CHAIN_SETTINGS, hingeStyle: "collar" } })
    ).toBe(false)
  })

  it("matches catalog part ids", () => {
    expect(catalogPartIds("sofa")).toEqual(["tray", "chain"])
  })
})
