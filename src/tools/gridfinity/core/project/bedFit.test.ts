// A cell is 42 mm, a bin or lid 42 n − 0.5 (spec).
import { describe, expect, it, vi } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { buildClipCoupon, COUPON_FONT } from "@/tools/gridfinity/core/clipCoupon"
import { loadFont } from "@/shared/text/fonts"

import * as baseplateCore from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA, type BedArea } from "@/shared/bed/bedArea"
import { kitMisfits, misfitMessage, partMisfits, setMisfits } from "./bedFit"
import { applyPatch, certified, diagnosticKey, fieldKey } from "./diagnostics"
import { messageText } from "@/i18n/testing"
import type { StoredPart } from "./part"
import { analyze } from "./rules"
import { addEntry, emptySet } from "./set"
import { snapshotPart } from "./snapshot"

const BED_260: BedArea = DEFAULT_BED_AREA // 260 × 260
const plate = (p: Partial<BaseplateParams>): StoredPart => ({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, ...p } })
const bed = (part: StoredPart, bedArea: BedArea = BED_260) => analyze(part, bedArea).diagnostics.filter((d) => d.rule === "project.bed")
const errors = (part: StoredPart, bedArea: BedArea = BED_260) => analyze(part, bedArea).diagnostics.filter((d) => d.severity === "error")

describe("project.bed", () => {
  it("whole base 7 × 7 (294 mm) on 260 × 260: a warning that blocks only the ZIP, repaired by the automatic split", () => {
    const part = plate({ cellsX: 7, cellsY: 7, splitMode: "off" })
    const a = analyze(part, BED_260)
    const [d] = a.diagnostics.filter((x) => x.rule === "project.bed")
    expect(messageText(d.message)).toBe("A base mede 294 × 294 mm e não cabe na mesa de 260 × 260 mm.")
    expect(d).toMatchObject({ severity: "warning", blocks: ["beds"] })
    // The bed first: no sidebar field (the split switch) shows it, only the header's Mesa button.
    expect(d.fields.map(fieldKey)).toEqual(["project.bedWidth", "project.bedDepth", "baseplate.splitMode"])
    expect(certified(a, "export")).toBe(true)
    expect(certified(a, "preview")).toBe(true)
    expect(certified(a, "beds")).toBe(false)
    const r = a.repairs.find((x) => x.resolves.some((y) => diagnosticKey(y) === diagnosticKey(d)))!
    expect(r.id).toBe("baseplate.splitMode=auto")
    expect(messageText(r.label)).toBe("Dividir automaticamente")
    const fixed = applyPatch(part, r.patch)
    expect(bed(fixed)).toEqual([])
    expect(errors(fixed)).toEqual([])
    expect(certified(analyze(fixed, BED_260), "beds")).toBe(true)
  })

  it("a manual split with a piece too big names it, its entity and how many others", () => {
    const part = plate({ cellsX: 10, cellsY: 2, splitMode: "manual", cutsX: [1], cutsY: [] })
    const [d] = bed(part)
    // Piece 2 holds 9 cells: 378 × 84.
    expect(messageText(d.message)).toBe("A Base 2/2 (col 2, lin 1) mede 378 × 84 mm e não cabe na mesa de 260 × 260 mm.")
    expect(d.entities).toEqual([{ kind: "piece", id: "2" }])
    expect(messageText(bed(plate({ cellsX: 14, cellsY: 2, splitMode: "manual", cutsX: [7], cutsY: [] }))[0].message)).toBe(
      "A Base 1/2 (col 1, lin 1) mede 294 × 84 mm e não cabe na mesa de 260 × 260 mm. Outra peça também não cabe."
    )
  })

  it("the automatic split is offered only when its plan validates, connectors included", () => {
    const part = plate({ cellsX: 7, cellsY: 7, splitMode: "off", joinMethod: "butterfly" })
    expect(bed(part)).toHaveLength(1)
    expect(analyze(part, BED_260).repairs.map((r) => r.id)).not.toContain("baseplate.splitMode=auto")
    expect(errors(applyPatch(part, { part: "baseplate", set: { splitMode: "auto" } })).length).toBeGreaterThan(0)
  })

  it("bin and lid: their envelope, either orientation (the packer turns parts 90°)", () => {
    const bin7: StoredPart = { kind: "bin", params: { ...DEFAULT_BIN, cellsX: 7, cellsY: 1 } }
    expect(messageText(bed(bin7)[0].message)).toBe("A caixa mede 293,5 × 41,5 mm e não cabe na mesa de 260 × 260 mm.")
    expect(bed(bin7)[0].fields.map(fieldKey)).toEqual(["bin.cellsX", "bin.cellsY", "project.bedWidth", "project.bedDepth"])
    // Turned: 41.5 × 293.5 fits a 300 × 100 bed lying along X, and a 100 × 300 one.
    expect(bed(bin7, { bedWidth: 300, bedDepth: 100 })).toEqual([])
    expect(bed(bin7, { bedWidth: 100, bedDepth: 300 })).toEqual([])
    // An 8-cell lid (335.5 mm) on 220 × 220.
    const lid8: StoredPart = { kind: "lid", params: { ...DEFAULT_LID, cellsX: 8 } }
    expect(messageText(bed(lid8, { bedWidth: 220, bedDepth: 220 })[0].message)).toBe("A tampa mede 335,5 × 41,5 mm e não cabe na mesa de 220 × 220 mm.")
  })

  it("boundary: exactly the bed fits, 0.001 mm less does not", () => {
    const bin: StoredPart = { kind: "bin", params: { ...DEFAULT_BIN, cellsX: 2, cellsY: 1 } }
    expect(bed(bin, { bedWidth: 83.5, bedDepth: 41.5 })).toEqual([])
    expect(bed(bin, { bedWidth: 83.499, bedDepth: 83.499 })).toHaveLength(1)
  })

  it("inactive: invalid parameters (their own error first), an unusable bed", () => {
    expect(bed(plate({ cellsX: 7, cellsY: 7, splitMode: "off", fitWidth: 10 }))).toEqual([])
    expect(bed(plate({ cellsX: 7, cellsY: 7, splitMode: "off" }), { bedWidth: 0, bedDepth: 260 })).toEqual([])
  })
})

describe("kit and set", () => {
  it("the clip kit's halves are the crop around the test pockets (14 × 48 with the 10 mm clip), as built", async () => {
    expect(kitMisfits(withBedArea(DEFAULT_BASEPLATE, { bedWidth: 80, bedDepth: 80 }))).toEqual([])
    expect(kitMisfits(withBedArea(DEFAULT_BASEPLATE, { bedWidth: 46, bedDepth: 46 })).map((f) => [messageText(misfitMessage(f, { bedWidth: 46, bedDepth: 46 })), f.w, f.d])).toEqual([
      ["A metade 1 do kit mede 14 × 48 mm e não cabe na mesa de 46 × 46 mm.", 14, 48],
      ["A metade 2 do kit mede 14 × 48 mm e não cabe na mesa de 46 × 46 mm.", 14, 48],
    ])
    const wasm = await loadKernel()
    await loadFont(COUPON_FONT)
    const parts = buildClipCoupon(wasm, withBedArea(DEFAULT_BASEPLATE, DEFAULT_BED_AREA), PREVIEW_RESOLUTION)
    try {
      const halves = parts.filter((x) => x.role === "piece").map((x) => {
        const b = x.solid.boundingBox()
        return [+(b.max[0] - b.min[0]).toFixed(6), +(b.max[1] - b.min[1]).toFixed(6)]
      })
      expect(halves).toEqual([
        [14, 48],
        [14, 48],
      ])
    } finally {
      for (const x of parts) x.solid.delete()
    }
  })

  it("set entries named by entry, pieces by piece and entry", () => {
    let s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 7, cellsY: 1 } }, { name: "Longa" }))
    s = addEntry(s, snapshotPart(plate({ cellsX: 10, cellsY: 2, splitMode: "manual", cutsX: [1], cutsY: [] }), { name: "Gaveta" }))
    s = addEntry(s, snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { name: "Cabe" }))
    const misfit = setMisfits(s, BED_260)
    expect(misfit.map((f) => messageText(misfitMessage(f, BED_260)).split(" mede ")[0])).toEqual(["A peça “Longa”", "A Base 2/2 (col 2, lin 1) de “Gaveta”"])
    expect(messageText(misfitMessage(misfit[0], BED_260, 1), "en")).toBe("The part “Longa” measures 293,5 × 41,5 mm and doesn’t fit the 260 × 260 mm bed. Another part doesn’t fit either.")
    expect(partMisfits({ kind: "bin", params: DEFAULT_BIN }, BED_260)).toEqual([])
  })

  it("saved set with invalid negative grid dimensions skips split planning instead of allocating a mask", () => {
    const spy = vi.spyOn(baseplateCore, "baseplateSplit")
    try {
      let s = addEntry(emptySet(), snapshotPart(plate({ cellsX: -65, cellsY: -65, splitMode: "off" }), { name: "Invalida" }))
      s = addEntry(s, snapshotPart(plate({ cellsX: -100000, cellsY: -100000, splitMode: "auto" }), { name: "Gigante" }))
      expect(setMisfits(s, BED_260)).toEqual([])
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
