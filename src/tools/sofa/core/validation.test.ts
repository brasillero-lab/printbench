import { describe, expect, it } from "vitest"

import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { checkBedFit, chainFootprint, planSetLayout, trayFootprint } from "./layout"
import { bendForChamferLeg, chainDims, chamferLegForBend, DEFAULT_CHAIN, DEFAULT_TRAY, SKETCH_BEND_DEG } from "./params"
import { maxHingesPerLink, validateChain, validateTray, validateTrayChainFit } from "./validation"
import { text } from "./testText"
import { messageText } from "@/i18n/testing"

describe("sofa validation and layout", () => {
  it("accepts defaults and derives the hinge travel analytically", () => {
    expect(validateTray(DEFAULT_TRAY)).toEqual([])
    expect(validateChain(DEFAULT_CHAIN)).toEqual([])
    expect(validateTrayChainFit(DEFAULT_TRAY, DEFAULT_CHAIN)).toBeNull()

    // The default 102.5° is within 0.004 mm of the sketch's chamfer.
    expect(SKETCH_BEND_DEG).toBeCloseTo(102.464, 3) // design: 180 − 2·atan(3 / 3.7355)
    expect(chamferLegForBend(SKETCH_BEND_DEG, 0.2)).toBeCloseTo(3.5355, 4) // sketch: 2.5 * sqrt(2)
    const d = chainDims(DEFAULT_CHAIN)
    expect(d.chamferLeg).toBeCloseTo(3.5379, 4) // design: 3 / tan(38.75°) - 0.2
    expect(d.travel.forward).toBeCloseTo(102.5, 6)
    expect(d.travel.reverse).toBeCloseTo(4.5812, 4) // design: 2·atan(0.2 / 5)
    expect(d.pinRadius).toBeCloseTo(1.43, 6) // design
    expect(d.axisZ).toBe(5) // design: H - R
  })

  it("inverts bend ↔ chamfer leg on both sides of 90°", () => {
    for (const bend of [30, 60, 89.9, 90, 90.1, 102.5, 120, 150]) {
      const leg = chamferLegForBend(bend, 0.2)
      expect(bendForChamferLeg(leg, 0.2)).toBeCloseTo(bend, 9)
    }
    // Below 90° the top of the side face stops the bend: 2·atan(g / (R − b)).
    expect(chamferLegForBend(60, 0.2)).toBeCloseTo(3 - 0.2 / Math.tan(Math.PI / 6), 9) // design
    // At 90° the crest sits right above the side face: b = R − g.
    expect(chamferLegForBend(90, 0.2)).toBeCloseTo(2.8, 9) // design
  })

  it("refuses out-of-range and non-fitting tray parameters with pt-BR messages", () => {
    expect(text(validateTray({ ...DEFAULT_TRAY, width: 39 })[0].message)).toMatch(/40 e 400 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, width: 401 })[0].message)).toMatch(/40 e 400 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, length: 19 })[0].message)).toMatch(/20 e 420 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, length: 421 })[0].message)).toMatch(/20 e 420 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: -1 })[0].message)).toMatch(/0 e 4/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: 5 })[0].message)).toMatch(/0 e 4/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: 1.5 })[0].message)).toMatch(/inteiro/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: 0.9999999 })[0].message)).toMatch(/inteiro/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: 1.0000001 })[0].message)).toMatch(/inteiro/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: 0.0000001 })[0].message)).toMatch(/inteiro/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupCount: 3.9999999 })[0].message)).toMatch(/inteiro/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupDiameter: 29 })[0].message)).toMatch(/30 e 110 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupDiameter: 111 })[0].message)).toMatch(/30 e 110 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupDepth: 1.1 })[0].message)).toMatch(/1,2 e 12 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupDepth: 12.1 })[0].message)).toMatch(/1,2 e 12 mm/)
    expect(validateTray({ ...DEFAULT_TRAY, cupDepth: 7 })).toEqual([])
    expect(text(validateTray({ ...DEFAULT_TRAY, cupDepth: 7.1 })[0].message)).toMatch(/fundo insuficiente/)
    expect(validateTray({ ...DEFAULT_TRAY, thickness: 12, cupDepth: 11 })).toEqual([])

    // Ø85 needs ≥ 85 + 5 = 90 mm.
    expect(text(validateTray({ ...DEFAULT_TRAY, width: 89 })[0].message)).toMatch(/largura/i)
    expect(validateTray({ ...DEFAULT_TRAY, width: 90 })).toEqual([])

    // 2 × Ø85 needs s ≥ 3 → L ≥ 2·85 + 3·3 = 179 mm.
    expect(text(validateTray({ ...DEFAULT_TRAY, length: 178 })[0].message)).toMatch(/não cabem/i)
    expect(validateTray({ ...DEFAULT_TRAY, length: 179 })).toEqual([])

    expect(validateTray({ ...DEFAULT_TRAY, width: 40, length: 20, cupCount: 0 })).toEqual([])
  })

  it("refuses out-of-range chain parameters and short chains", () => {
    expect(text(validateChain({ ...DEFAULT_CHAIN, length: 39 })[0].message)).toMatch(/40 e 400 mm/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, length: 401 })[0].message)).toMatch(/40 e 400 mm/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 1 })[0].message)).toMatch(/2 e 20/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 21 })[0].message)).toMatch(/2 e 20/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 3.5 })[0].message)).toMatch(/inteiro/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 1.9999999 })[0].message)).toMatch(/inteiro/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 2.0000001 })[0].message)).toMatch(/inteiro/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 11.9999999 })[0].message)).toMatch(/inteiro/)
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkCount: 12.0000001 })[0].message)).toMatch(/inteiro/)

    // 40 mm leaves 1.22 mm between relief envelopes (≥ 1.2).
    expect(validateChain({ ...DEFAULT_CHAIN, length: 40, linkCount: 2 })).toEqual([])
    expect(validateChain({ ...DEFAULT_CHAIN, length: 400, linkCount: 12 })).toEqual([])
  })

  it("refuses out-of-range and non-fitting flap settings", () => {
    // The collar style; the sketch style is in sketchHinge.test.ts.
    const c = { ...DEFAULT_CHAIN, hingeStyle: "collar" as const }
    expect(text(validateChain({ ...c, linkWidth: 11.9 })[0].message)).toMatch(/12 e 30 mm/)
    expect(text(validateChain({ ...c, hingeClearance: 0.19 })[0].message)).toMatch(/0,2 e 0,5 mm/)
    expect(text(validateChain({ ...c, railClearance: 0.41 })[0].message)).toMatch(/0,05 e 0,4 mm/)
    expect(text(validateChain({ ...c, hingesPerLink: 2.5 })[0].message)).toMatch(/inteiro/)
    expect(text(validateChain({ ...c, maxBendDeg: 29 })[0].message)).toMatch(/entre 30 e 150°\./)
    expect(text(validateChain({ ...c, barGap: 0.25 })[0].message)).toMatch(/0,3 e 0,8 mm/)
    expect(text(validateChain({ ...c, thickness: 5.5 })[0].message)).toMatch(/6 e 15 mm/)

    // Pocket floor: thickness ≥ 2R + c + 1.2 = 7.52 mm (design).
    expect(validateChain({ ...c, thickness: 7.5 })[0]).toMatchObject({ field: "thickness" })
    expect(text(validateChain({ ...c, thickness: 7.5 })[0].message)).toMatch(/7,52 mm/)
    expect(validateChain({ ...c, thickness: 7.55 })).toEqual([])
    expect(validateChain({ ...c, thickness: 7.55, hingeClearance: 0.4 })[0]).toMatchObject({ field: "thickness" })

    // Half-width groove end: W/2 − (R + c − g) − 1.5 ≥ 1.2 → W ≥ 11.64 (design).
    expect(validateChain({ ...c, linkWidth: 12 })).toEqual([])
    // c = 0.5: 12/2 − 3.3 − 1.5 = 1.2 still passes.
    expect(validateChain({ ...c, linkWidth: 12, hingeClearance: 0.5, thickness: 8 })).toEqual([])
    expect(validateChain({ ...c, linkWidth: 12, hingeClearance: 0.5, barGap: 0.3 })[0]).toMatchObject({ field: "linkWidth" })

    const legAt150 = chamferLegForBend(150, 0.2) // ≈ 10.996 mm
    expect(validateChain({ ...c, maxBendDeg: 150 })[0]).toMatchObject({ field: "maxBendDeg" })
    // Room on the top (30 − 2·11.0 ≥ 1.2), but a 150° chamfer cuts the hinges off.
    expect(30 - 2 * legAt150).toBeGreaterThan(1.2)
    expect(
      validateChain({ ...c, maxBendDeg: 150, thickness: 13, linkWidth: 30, startConnector: "none", endConnector: "none" })[0]
    ).toMatchObject({ field: "maxBendDeg" })

    // Pitch ≥ max(2·4.39, 4.39 + 0.5) + 1.2 = 9.98 → 50 mm fits 4, 40 mm fits 3 (design).
    expect(maxHingesPerLink(50, 4.39)).toBe(4)
    expect(maxHingesPerLink(40, 4.39)).toBe(3)
    expect(validateChain({ ...c, hingesPerLink: 4 })).toEqual([])
    expect(text(validateChain({ ...c, hingesPerLink: 5 })[0].message)).toMatch(/no máximo 4 dobradiças/)
    expect(validateChain({ ...c, length: 200, hingesPerLink: 19 })).toEqual([])
    expect(validateChain({ ...c, length: 200, hingesPerLink: 20 })[0]).toMatchObject({ field: "hingesPerLink" })

    expect(validateChain({ ...c, startConnector: "none", endConnector: "none" })).toEqual([])
    expect(validateChain({ ...c, startConnector: "groove", endConnector: "rail" })).toEqual([])
    expect(validateChain({ ...c, startConnector: "x" as never })[0]).toMatchObject({ field: "startConnector" })
    expect(validateChain({ ...c, hingeStyle: "dobradica" as never })[0]).toMatchObject({ field: "hingeStyle" })
  })

  it("refuses tray corners and cup rims that do not fit", () => {
    expect(text(validateTray({ ...DEFAULT_TRAY, cornerRadius: 0.9 })[0].message)).toMatch(/1 e 30 mm/)
    expect(text(validateTray({ ...DEFAULT_TRAY, cupRimRadius: 3.1 })[0].message)).toMatch(/0 e 3 mm/)
    expect(validateTray({ ...DEFAULT_TRAY, cupRimRadius: 0 })).toEqual([])
    expect(validateTray({ ...DEFAULT_TRAY, cupRimRadius: 1.9 })[0]).toMatchObject({ field: "cupRimRadius" })
    expect(validateTray({ ...DEFAULT_TRAY, cupCount: 0, cornerRadius: 30, width: 61 })[0]).toMatchObject({ field: "cornerRadius" })
    expect(validateTray({ ...DEFAULT_TRAY, cupCount: 0, cornerRadius: 30, width: 62 })).toEqual([])
    // Centred cups clear of the straight edges also clear the largest corners (design).
    expect(validateTray({ ...DEFAULT_TRAY, cornerRadius: 30 })).toEqual([])
    expect(validateTray({ ...DEFAULT_TRAY, width: 90, length: 179, cornerRadius: 30 })).toEqual([])
  })

  it("keeps the editor responsive on absurd typed values (no per-bar allocation before validation)", () => {
    const huge = { ...DEFAULT_CHAIN, linkCount: 4294967296 }
    expect(() => chainFootprint(huge)).not.toThrow()
    expect(() => chainDims(huge).travel).not.toThrow()
    expect(validateChain(huge)[0]).toMatchObject({ field: "linkCount" })
  })

  it("refuses a bend that cuts the hinges off their bars", () => {
    const collar = { ...DEFAULT_CHAIN, hingeStyle: "collar" as const, linkWidth: 30 }
    expect(validateChain({ ...collar, maxBendDeg: 125.5 })).toEqual([])
    expect(validateChain({ ...collar, maxBendDeg: 126 })[0]).toMatchObject({ field: "maxBendDeg" })
    expect(text(validateChain({ ...collar, maxBendDeg: 126 })[0].message)).toMatch(/base das dobradiças/)
    expect(validateChain({ ...DEFAULT_CHAIN, linkWidth: 30, maxBendDeg: 102.9 })).toEqual([])
    expect(text(validateChain({ ...DEFAULT_CHAIN, linkWidth: 30, maxBendDeg: 103.1 })[0].message)).toMatch(/pino da dobradiça original/)
  })

  it("checks a shallow cup against the side grooves only where it reaches down to them", () => {
    const t = { ...DEFAULT_TRAY, width: 40, length: 50, thickness: 15, cupCount: 1, cupDiameter: 36, cupDepth: 2, cupRimRadius: 0 }
    expect(validateTray(t)).toEqual([])
    // Floor (6) below the groove top (9.5): the Ø36 wall 0.5 mm from the groove.
    expect(validateTray({ ...t, cupDepth: 9 })[0]).toMatchObject({ field: "cupDiameter" })
  })

  it("flags cross-part length mismatch when chain is longer than tray", () => {
    // Rail 200.1 − 4 − 0.3 = 195.8 fits a 196 mm groove; 200.4 → 196.1 does not (design).
    expect(validateTrayChainFit(DEFAULT_TRAY, { ...DEFAULT_CHAIN, length: 200.1, linkCount: 3 })).toBeNull()
    const msg = validateTrayChainFit(DEFAULT_TRAY, { ...DEFAULT_CHAIN, length: 200.4, linkCount: 3 })
    expect(text(msg)).toMatch(/mais comprido que o canal da bandeja/)
    // R30 leaves a 152.47 mm groove: a 156 mm flap (rail 151.7) fits, 157 (rail 152.7) does not.
    expect(validateTrayChainFit({ ...DEFAULT_TRAY, cornerRadius: 30 }, { ...DEFAULT_CHAIN, length: 156 })).toBeNull()
    expect(text(validateTrayChainFit({ ...DEFAULT_TRAY, cornerRadius: 30 }, { ...DEFAULT_CHAIN, length: 157 }))).toMatch(/canal/)
    expect(validateTrayChainFit(DEFAULT_TRAY, { ...DEFAULT_CHAIN, length: 300, startConnector: "groove" })).toBeNull()
  })

  it("computes footprints, bed fit and set layout cleanly", () => {
    expect(trayFootprint(DEFAULT_TRAY)).toEqual({ x: 120, y: 200, z: 8 })
    const cf = chainFootprint(DEFAULT_CHAIN)
    expect(cf.x).toBeCloseTo(30.15, 6)
    expect(cf.y).toBe(50)
    expect(cf.z).toBe(8)

    expect(checkBedFit(trayFootprint(DEFAULT_TRAY), DEFAULT_BED_AREA).fits).toBe(true)
    expect(checkBedFit({ x: 250, y: 180 }, { bedWidth: 200, bedDepth: 260 })).toMatchObject({ fits: true, rotated: true })
    const overflow = checkBedFit({ x: 300, y: 200 }, DEFAULT_BED_AREA)
    expect(overflow.fits).toBe(false)
    expect(text(overflow.message)).toMatch(/não cabe na mesa/)

    const setOk = planSetLayout(DEFAULT_TRAY, DEFAULT_CHAIN, DEFAULT_BED_AREA)
    expect(setOk.ok).toBe(true)

    // 90×165 tray + two 87.75×165 chains fit 260×260 in an L, one chain turned 90°.
    const setL = planSetLayout(
      { ...DEFAULT_TRAY, width: 90, length: 165, cupCount: 1, cupDiameter: 85, cupDepth: 2 },
      { ...DEFAULT_CHAIN, length: 165, linkCount: 7 },
      DEFAULT_BED_AREA
    )
    expect(setL.ok).toBe(true)
    if (setL.ok) {
      expect(setL.width).toBeLessThanOrEqual(260 + 1e-6)
      expect(setL.depth).toBeLessThanOrEqual(260 + 1e-6)
      expect(setL.items.map((i) => i.name)).toEqual(["Bandeja", "Aba articulada 1", "Aba articulada 2"])
      for (const item of setL.items) {
        expect(item.transform[2]).toBe(0)
        expect(item.transform[5]).toBe(0)
        expect(item.transform[6]).toBe(0)
        expect(item.transform[7]).toBe(0)
        expect(item.transform[8]).toBe(1)
        expect(item.transform[11]).toBe(0)
      }
      for (let i = 0; i < setL.items.length; i++) {
        for (let j = i + 1; j < setL.items.length; j++) {
          const a = setL.items[i].bounds
          const b = setL.items[j].bounds
          const sepX = Math.max(b[0] - a[2], a[0] - b[2])
          const sepY = Math.max(b[1] - a[3], a[1] - b[3])
          expect(Math.max(sepX, sepY)).toBeGreaterThanOrEqual(6 - 1e-6)
        }
      }
    }

    // 150×200 tray + two 200 mm 8-link chains exceed 260×260 in area.
    const setTooBig = planSetLayout(
      { ...DEFAULT_TRAY, width: 150, length: 200 },
      { ...DEFAULT_CHAIN, length: 200, linkCount: 8 },
      DEFAULT_BED_AREA
    )
    expect(setTooBig.ok).toBe(false)
    if (!setTooBig.ok) expect(text(setTooBig.message)).toMatch(/não cabe na mesa/)

    const setHugeTray = planSetLayout({ ...DEFAULT_TRAY, width: 250, length: 250 }, DEFAULT_CHAIN, DEFAULT_BED_AREA)
    expect(setHugeTray.ok).toBe(false)
    if (!setHugeTray.ok) expect(text(setHugeTray.message)).toMatch(/não cabe na mesa/)
  })

  it("returns messages that follow the language", () => {
    const width = validateTray({ ...DEFAULT_TRAY, width: 39 })[0].message
    expect(messageText(width)).toBe("A largura da bandeja deve ficar entre 40 e 400 mm.")
    expect(messageText(width, "en")).toBe("The tray width must be between 40 and 400 mm.")
    const bend = validateChain({ ...DEFAULT_CHAIN, maxBendDeg: 29 })[0].message
    expect(messageText(bend, "en")).toBe("The maximum bend must be between 30 and 150°.")
    const overflow = checkBedFit({ x: 300, y: 200 }, DEFAULT_BED_AREA, "tray").message!
    expect(messageText(overflow)).toBe("A bandeja (300 mm × 200 mm) não cabe na mesa de 260 × 260 mm.")
    expect(messageText(overflow, "en")).toBe("The tray (300 mm × 200 mm) does not fit the 260 × 260 mm bed.")
  })
})
