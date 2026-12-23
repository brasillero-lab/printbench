import type { Manifold } from "manifold-3d"
import { describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { roundedPrism } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"

import { baseplateErrors as baseplateErrorsMessages, baseplateSummary } from "./assembly"
import {
  DEFAULT_BASEPLATE_BUILD,
  baseplateEnvelope,
  baseplateMountHoles,
  baseplateParamErrors as baseplateParamErrorsMessages,
  buildBaseplate,
  joinMethodOf,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"
import {
  butterflyGeometry,
  butterflySeparation,
  clipBottom,
  jointContext,
  jointCutBox,
  jointCutter,
  jointInsert,
  jointInserts,
  planJoints,
  screwLayout,
  type Joint,
} from "./joints"
import { setupJointTests, wasm, FRAME_7x3, HIT, SMALL, SMALL_WEIGHTED, TALL, VOL_EPS, WEIGHTED_7x3, dirs, interVol, loops, overlap, own, plate, scale, seated, vol } from "./joints.fixtures"

const baseplateParamErrors = (...args: Parameters<typeof baseplateParamErrorsMessages>) => baseplateParamErrorsMessages(...args).map((m) => messageText(m))

const baseplateErrors = (...args: Parameters<typeof baseplateErrorsMessages>) => baseplateErrorsMessages(...args).map((m) => messageText(m))

setupJointTests()

describe("join method", () => {
  it("auto: clip on a Frame, butterfly on a Weighted plate", () => {
    expect(DEFAULT_BASEPLATE_BUILD.joinMethod).toBe("auto")
    expect(joinMethodOf(plate({}))).toBe("clip")
    expect(joinMethodOf(plate({ style: "weighted" }))).toBe("butterfly")
    expect(joinMethodOf(plate({ joinMethod: "pins" }))).toBe("pins")
  })
})

describe("butterfly key", () => {
  it("design numbers: neck 4 × 2.8 = 11.2 mm², shoulders at 60°, 4.42 mm of neck each side", () => {
    const g = butterflyGeometry(DEFAULT_BASEPLATE_BUILD)
    expect(g.neckArea).toBeCloseTo(11.2, 9)
    // (8 − 4)/2 / tan 60° = 1.155; neck half-length (10 − 1.155)/2
    expect(g.x2 - g.x1).toBeCloseTo(2 / Math.tan(Math.PI / 3), 9)
    expect(g.x1).toBeCloseTo((10 - 2 / Math.tan(Math.PI / 3)) / 2, 9)
    // 2 · 0.05 / sin 60° = 0.1155
    expect(butterflySeparation(DEFAULT_BASEPLATE_BUILD)).toBeCloseTo(0.1155, 4)
  })

  it("the analytic footprint is exactly the real pocket's bounds, for any shape", () => {
    let seed = 3
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let t = 0; t < 40; t++) {
      const W = 3 + rand() * 9
      const p = plate({
        ...SMALL_WEIGHTED,
        butterflyLength: 10 + rand() * 20,
        butterflyWidth: W,
        butterflyNeck: 1 + rand() * (W - 1.5),
        butterflyAngle: 30 + rand() * 60,
        butterflyTolerance: rand() * 0.4,
      })
      const jp = planJoints({ ...p, minWall: 0.01 })
      const ctx = jointContext(p)
      const j: Joint = jp.joints[0] ?? { method: "butterfly", seam: 0, axis: "x", kind: "intersection", x: 0, y: 0 }
      const cutter = own(jointCutter(wasm, ctx, j, EXPORT_RESOLUTION))
      // Clipper's fixed-point grid (~1e-8 mm): bounds agree to 1e-6.
      const { min, max } = cutter.boundingBox()
      const box = jointCutBox(ctx, j)
      expect(min[0]).toBeCloseTo(box.x0, 6)
      expect(max[0]).toBeCloseTo(box.x1, 6)
      expect(min[1]).toBeCloseTo(box.y0, 6)
      expect(max[1]).toBeCloseTo(box.y1, 6)
      expect(max[2]).toBeCloseTo(box.z1, 6)
    }
  })

  it("Weighted: seated flush with the bottom, 0.05 per side, 0.1 above; inside the plate", () => {
    const s = seated(SMALL_WEIGHTED)
    expect(s.joints.map((j) => j.kind)).toEqual(["intersection"])
    const { u, v } = dirs(s.joints[0])
    expect(overlap(s, 0, [0, 0, 0])).toBeLessThan(HIT)
    expect(overlap(s, 0, scale(v, 0.04))).toBeLessThan(HIT)
    expect(overlap(s, 0, scale(v, 0.07))).toBeGreaterThan(HIT)
    // 0.05 / sin 60° = 0.058
    expect(overlap(s, 0, scale(u, 0.05))).toBeLessThan(HIT)
    expect(overlap(s, 0, scale(u, 0.07))).toBeGreaterThan(HIT)
    expect(overlap(s, 0, [0, 0, 0.09])).toBeLessThan(HIT)
    expect(overlap(s, 0, [0, 0, 0.12])).toBeGreaterThan(HIT)
    expect(vol(own(s.inserts[0].subtract(s.whole)))).toBeLessThan(VOL_EPS)
    const { min, max } = s.inserts[0].boundingBox()
    expect(min[2]).toBeCloseTo(0, 9)
    expect(max[2]).toBeCloseTo(2.8, 9)
  })

  it("the seam opens at most 2 c / sin α = 0.1155 mm when the pieces are pulled apart", () => {
    const s = seated(SMALL_WEIGHTED)
    const j = s.joints[0]
    const { u } = dirs(j)
    const [a, b] = s.pieces
    const opened = (d: number) => {
      const key = own(s.inserts[0].translate(scale(u, d / 2)))
      const movedB = own(b.translate(scale(u, d)))
      return interVol(key, a) + interVol(key, movedB)
    }
    expect(opened(0.1)).toBeLessThan(HIT)
    expect(opened(0.13)).toBeGreaterThan(HIT)
    expect(butterflySeparation(s.p)).toBeGreaterThan(0.1)
    expect(butterflySeparation(s.p)).toBeLessThan(0.13)
  })

  it("Frame: no room in the 4.3 mm ridges with two-perimeter walls; fits in the padding", () => {
    const errs = baseplateErrors(plate({ ...SMALL, joinMethod: "butterfly" })).join(" ")
    expect(errs).toMatch(/^O plano atual não encontrou posição para borboleta na emenda 1–2: .*parede fina demais junto ao encaixe/)
    const s = seated({ joinMethod: "butterfly", fitDepth: 120 })
    expect(s.joints.map((j) => j.kind)).toEqual(["padding", "padding"])
    s.joints.forEach((_, i) => {
      expect(overlap(s, i, [0, 0, 0])).toBeLessThan(HIT)
      expect(vol(own(s.inserts[i].subtract(s.whole)))).toBeLessThan(VOL_EPS)
    })
  })
})

describe("two-perimeter walls (0.9) around every pocket and hole", () => {
  const inPlate = (p: BaseplateBuild, grown: Manifold) => {
    const env = baseplateEnvelope(p)
    const block = own(roundedPrism(wasm, env.x, env.y, 4, 0, env.z, EXPORT_RESOLUTION))
    const whole = own(buildBaseplate(wasm, p, EXPORT_RESOLUTION))
    return Math.abs(interVol(grown, block) - interVol(grown, whole))
  }
  for (const [name, patch] of [
    ["weighted butterfly", { ...SMALL_WEIGHTED, joinMethod: "butterfly" }],
    ["weighted butterfly with spec screw holes", { ...SMALL_WEIGHTED, screwHoles: true, joinMethod: "butterfly" }],
    ["padded frame butterfly", { ...SMALL, fitDepth: 120, joinMethod: "butterfly" }],
    ["frame pins", { ...SMALL, joinMethod: "pins" }],
    ["weighted pins", { ...SMALL_WEIGHTED, screwHoles: true, joinMethod: "pins" }],
  ] as [string, Partial<BaseplateBuild>][]) {
    it(name, () => {
      const p = plate(patch)
      const jp = planJoints(p)
      expect(jp.errors).toEqual([])
      for (const j of jp.joints) {
        const grown = own(jointCutter(wasm, jp.ctx, j, EXPORT_RESOLUTION, { grow: 0.89 }))
        expect(inPlate(p, grown)).toBeLessThan(VOL_EPS)
      }
    })
  }

  it("screw holes: walled all along their run between the cavities", () => {
    for (const patch of [
      { ...SMALL, ...TALL, joinMethod: "screws" as const },
      { ...SMALL_WEIGHTED, screwHoles: true, joinMethod: "screws" as const, weightPocketDepth: 5.1 },
    ]) {
      const p = plate(patch)
      const jp = planJoints(p)
      expect(jp.errors).toEqual([])
      const sl = screwLayout(p)
      const whole = own(buildBaseplate(wasm, p, EXPORT_RESOLUTION))
      for (const j of jp.joints) {
        const grown = own(jointCutter(wasm, jp.ctx, j, EXPORT_RESOLUTION, { grow: 0.89 }))
        const r = sl.reach - 0.01
        const box = own(wasm.Manifold.cube(j.axis === "x" ? [2 * r, 1000, 100] : [1000, 2 * r, 100], true))
        const slab = own(box.translate([j.x, j.y, 0]))
        const run = own(grown.intersect(slab))
        expect(Math.abs(vol(run) - interVol(run, whole))).toBeLessThan(VOL_EPS)
      }
    }
  })

  it("clip: fixed rail neck 0.90 refuses minWall > 0.90 in baseplateErrors (analytic walls live in clip.test.ts)", () => {
    expect(baseplateErrors(plate({ ...SMALL, joinMethod: "clip", minWall: 1 }))[0]).toMatch(/O trilho do clipe deixa 0,9 mm de encaixe em cada peça .* Baixe a parede mínima para 0,9 mm ou escolha outro método de conexão\./)
    const thick = plate({ ...SMALL, joinMethod: "clip", minWall: 0.92 })
    const errors = baseplateErrors(thick)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/O trilho do clipe deixa 0,9 mm de encaixe em cada peça da base \(fixo\), menos que a parede mínima de 0,92 mm/)
    expect(errors[0]).not.toMatch(/folga/)
    expect(baseplateErrors({ ...thick, minWall: 0.9 })).toEqual([])
    expect(baseplateErrors({ ...thick, joinMethod: "pins" })).toEqual([])
  })

  // The C-clip's upper vault grown by a 0.59 sphere (spring floor 0.60) stays in the unsplit plate inside the cap.
  for (const style of ["frame", "weighted"] as const) {
    for (const c of [0.1, 0.2]) {
      it(`clip on the solid, ${style}, clearance ${c}: vault grown by 0.59 stays in plate material`, () => {
        const p = plate({ ...SMALL, style, joinMethod: "clip", clipClearance: c })
        const jp = planJoints(p)
        expect(jp.errors).toEqual([])
        const whole = own(buildBaseplate(wasm, p, EXPORT_RESOLUTION))
        const r = 0.59
        const pocket = 1.34 + c
        const entry = Math.max(1.5, pocket)
        const h = p.clipSize / 2
        const zc = clipBottom(p)
        const top = whole.boundingBox().max[2]
        const vertices: [number, number][] = [
          [-entry, 0],
          [entry, 0],
          [pocket, 2.74 - pocket],
          [0, 2.74],
          [-pocket, 2.74 - pocket],
        ]
        const balls: Manifold[] = []
        for (const [a, z] of vertices) for (const s of [-h - 1, h + 1]) balls.push(own(own(wasm.Manifold.sphere(r, 48)).translate([a, s, zc + z])))
        const local = own(wasm.Manifold.hull(balls))
        for (const j of jp.joints) {
          // the cap, or 2 × 2.692 at an intersection
          const w = j.kind === "intersection" ? 4 - 1.85 / Math.SQRT2 : h
          const capRaw = own(wasm.Manifold.cube([2 * w, 2 * h, top - zc]))
          const cap = own(capRaw.translate([-w, -h, zc]))
          const inCap = own(local.intersect(cap))
          const turned = j.axis === "x" ? inCap : own(inCap.rotate([0, 0, 90]))
          const placed = own(turned.translate([j.x, j.y, 0]))
          expect(Math.abs(vol(placed) - interVol(placed, whole))).toBeLessThan(VOL_EPS)
        }
      })
    }
  }
})

describe("clip templates", () => {
  it("placed templates equal clips built one by one (Frame and Weighted, including both cut axes)", () => {
    for (const patch of [
      { cellsX: 4, cellsY: 4, fitWidth: 190, splitMode: "manual" as const, cutsX: [2], cutsY: [2], joinMethod: "clip" as const },
      { cellsX: 3, cellsY: 3, style: "weighted" as const, splitMode: "manual" as const, cutsX: [1], cutsY: [2], joinMethod: "clip" as const },
    ]) {
      const p = plate(patch)
      const jp = planJoints(p)
      const a = jointInserts(wasm, jp.ctx, jp.joints, EXPORT_RESOLUTION).map(own)
      const b = jointInserts(wasm, jp.ctx, jp.joints, EXPORT_RESOLUTION, { templates: false }).map(own)
      expect(jp.joints.some((j) => j.axis === "y")).toBe(true)
      a.forEach((m, i) => {
        const d = vol(own(m.subtract(b[i]))) + vol(own(b[i].subtract(m)))
        expect(d, `clip ${i}`).toBeLessThan(1e-6)
        // A stray sliver or closed void can hide under the volume tolerance.
        expect(m.status(), `clip ${i}`).toBe("NoError")
        expect(m.genus(), `clip ${i}`).toBe(b[i].genus())
      })
    }
  })
})

describe("connectors never overlap", () => {
  // The padding clip at y = −48 and the intersection clip at y = −42 once overlapped by 143 mm³.
  const layouts: Partial<BaseplateBuild>[] = [
    { cellsX: 2, cellsY: 2, fitDepth: 108, splitMode: "manual", cutsX: [1] },
    { cellsX: 2, cellsY: 2, fitDepth: 108, splitMode: "manual", cutsX: [1], joinMethod: "pins" },
    { cellsX: 3, cellsY: 3, fitWidth: 140, fitDepth: 135, alignX: "start", alignY: "end", splitMode: "manual", cutsX: [1, 2], cutsY: [1, 2] },
    { cellsX: 4, cellsY: 3, fitWidth: 190, fitDepth: 150, style: "weighted", splitMode: "manual", cutsX: [2], cutsY: [1] },
    { cellsX: 4, cellsY: 3, fitWidth: 190, fitDepth: 150, style: "weighted", splitMode: "manual", cutsX: [2], cutsY: [1], joinMethod: "clip" },
    { cellsX: 4, cellsY: 4, style: "weighted", splitMode: "manual", cutsX: [1, 3], cutsY: [2], joinMethod: "pins", screwHoles: true },
    { cellsX: 3, cellsY: 3, fitWidth: 160, fitDepth: 160, splitMode: "manual", cutsX: [1], cutsY: [2], joinMethod: "butterfly" },
    { cellsX: 4, cellsY: 2, style: "weighted", splitMode: "manual", cutsX: [1, 2, 3], joinMethod: "screws", weightPocketDepth: 5.1 },
  ]
  for (const patch of layouts) {
    it(JSON.stringify(patch), () => {
      const p = plate(patch)
      expect(baseplateErrors(p)).toEqual([])
      const jp = planJoints(p)
      expect(jp.joints.length).toBeGreaterThan(0)
      const boxes = jp.joints.map((j) => jointCutBox(jp.ctx, j))
      for (let a = 0; a < boxes.length; a++) {
        for (let b = a + 1; b < boxes.length; b++) {
          const A = boxes[a]
          const B = boxes[b]
          const gap = Math.max(A.x0 - B.x1, B.x0 - A.x1, A.y0 - B.y1, B.y0 - A.y1, A.z0 - B.z1, B.z0 - A.z1)
          expect(gap).toBeGreaterThanOrEqual(0.9 - 1e-9)
        }
      }
      const cutters = jp.joints.map((j) => own(jointCutter(wasm, jp.ctx, j, PREVIEW_RESOLUTION)))
      const inserts = jp.joints.map((j) => own(jointInsert(wasm, jp.ctx, j, PREVIEW_RESOLUTION)))
      for (let a = 0; a < cutters.length; a++) {
        for (let b = a + 1; b < cutters.length; b++) {
          expect(interVol(cutters[a], cutters[b])).toBeLessThan(1e-9)
          expect(interVol(inserts[a], inserts[b])).toBeLessThan(1e-9)
        }
      }
    })
  }
})

describe("joint placement", () => {
  it("joinMax spreads the chosen positions; 0 takes them all", () => {
    const p = plate({ cellsX: 2, cellsY: 6, splitMode: "manual", cutsX: [1], joinMethod: "clip" })
    expect(planJoints(p).joints).toHaveLength(6)
    const two = planJoints({ ...p, joinMax: 2 }).joints.map((j) => j.y)
    expect(two).toHaveLength(2)
    expect(two[0]).toBeLessThan(-50)
    expect(two[1]).toBeGreaterThan(50)
  })

  it("Weighted butterflies: grid intersections (slots rule out the edge midpoints) and the padding", () => {
    const kinds = planJoints(plate({ ...WEIGHTED_7x3, fitDepth: 150, alignY: "start" })).joints.map((j) => j.kind)
    expect(kinds).toEqual(["intersection", "intersection", "intersection", "padding"])
  })

  it("a seam with no room is refused with the pieces named", () => {
    // One failure: its head, then the reasons as fragments of the same sentence.
    const list = baseplateErrorsMessages(plate({ cellsX: 7, cellsY: 1, style: "weighted" }))
    expect(list.filter((m) => m.key.startsWith("gridfinity.rules.joints.failure."))).toHaveLength(1)
    expect(list.map((m) => messageText(m)).join(" ")).toMatch(/^O plano atual não encontrou posição para borboleta na emenda 1–2: .*\.$/)
    expect(messageText(list[0], "en")).toBe("The current plan found no position for a butterfly on seam 1–2:")
    expect(baseplateErrors(plate({ cellsX: 7, cellsY: 1 }))).toEqual([])
  })

  it("screw-together: the error comes with the settings that fix it", () => {
    const frame = screwLayout(plate({ ...FRAME_7x3, joinMethod: "screws" }))
    expect(messageText(frame.error!)).toMatch(/Frame alta/)
    expect(frame.fix).toEqual({ profileStart: 7.1 })
    // Halfway up the 6.75 raise.
    expect(screwLayout(plate({ ...TALL, joinMethod: "screws" })).z).toBeCloseTo(3.375, 6)
    const w = screwLayout(plate({ ...WEIGHTED_7x3, joinMethod: "screws" }))
    // Axis 0.9 + 3.35/2 = 2.575, head Ø5 above: pocket ≥ 5.075 → 5.1.
    expect(w.fix).toEqual({ weightPocketDepth: 5.1 })
    expect(baseplateErrors(plate({ ...WEIGHTED_7x3, joinMethod: "screws", ...w.fix }))).toEqual([])
    // (4.25 + 1.675 + 0.9 + 13 − 3.25 − 1.675 − 0.9) / 2 = 7
    expect(screwLayout(plate({ ...WEIGHTED_7x3, weightPocketDepth: 5.1 })).offsets).toEqual([-7, 7])
  })

  it("summary: printed parts vs hardware", () => {
    const s = baseplateSummary(plate({ cellsX: 10, cellsY: 8 }))
    expect(s.plan.pieces).toHaveLength(4)
    expect(s.tooBig).toEqual([])
    expect(s.printed).toBe(s.joints.joints.length)
    const pins = baseplateSummary(plate({ cellsX: 10, cellsY: 8, joinMethod: "pins" }))
    expect(pins.printed).toBe(0)
    expect(messageText(pins.hardware!)).toMatch(/filamento 1,75 × até 16 mm/)
    expect(messageText(pins.hardware!, "en")).toMatch(/pieces of 1,75 filament × up to 16 mm/)
  })
})

describe("baseplate mounting", () => {
  it("Frame: refused in the open cells; in wide padding, through the plate", () => {
    expect(baseplateParamErrors(plate({ mountStyle: "countersink", mountCells: "all" }))[0]).toMatch(/Frame/)
    expect(baseplateParamErrors(plate({ cellsX: 2, fitWidth: 100, mountStyle: "countersink" }))[0]).toMatch(/margem impressa maior que 8 mm/)
    const p = plate({ cellsX: 2, cellsY: 2, fitWidth: 110, mountStyle: "countersink" })
    const holes = baseplateMountHoles(p)
    // Strips of 13 at x = ±(42 + 6.5), at the first and last cell centre (y = ±21).
    expect(holes.map((h) => [h.x, h.y])).toEqual([
      [-48.5, -21],
      [-48.5, 21],
      [48.5, -21],
      [48.5, 21],
    ])
    const m = own(buildBaseplate(wasm, p, EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(4 + 4)
    // Countersink: radius 1.5 + 2.5 = 4 at the top, 45° down to Ø3 at 2.5 deep.
    const holeArea = (z: number) =>
      -loops(m.slice(z))
        .filter((l) => l.area < 0 && l.x0 > 40)
        .reduce((s, l) => s + l.area, 0) / 2
    expect(Math.sqrt(holeArea(5 - 1e-3) / Math.PI)).toBeCloseTo(4, 1)
    expect(Math.sqrt(holeArea(5 - 1) / Math.PI)).toBeCloseTo(3, 1)
    expect(Math.sqrt(holeArea(1) / Math.PI)).toBeCloseTo(1.5, 1)
  })

  it("Weighted cells: hole at the centre, no weight pocket there, head below the floor top", () => {
    const p = plate({ cellsX: 2, cellsY: 1, style: "weighted", mountStyle: "counterbore", mountCells: "all", mountPadding: false })
    expect(baseplateParamErrors(p)).toEqual([])
    const m = own(buildBaseplate(wasm, p, EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    const low = loops(m.slice(1)).filter((l) => l.area < 0)
    expect(low).toHaveLength(2)
    for (const l of low) expect(l.x1 - l.x0).toBeCloseTo(3, 1)
    // Counterbore Ø5.5 from the floor top 6.4 down 3.
    const bore = loops(m.slice(6.4 - 1)).filter((l) => l.area < 0 && l.x1 - l.x0 < 10)
    for (const l of bore) expect(l.x1 - l.x0).toBeCloseTo(5.5, 1)
    const bin = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION))
    const placed = own(bin.translate([-21, 0, seatedFootZOnBaseplate(p)]))
    expect(interVol(placed, m)).toBeLessThan(HIT)
  })
})

