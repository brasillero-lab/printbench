import { beforeAll, expect, it } from "vitest"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold, signedVolume } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped } from "@/shared/geometry/scope"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { buildExport, preview } from "../worker/build"
import { text, texts, thrown } from "./testText"
import { buildPull } from "./build"
import { selectThread, type Thread } from "./fasteners"
import {
  defaults,
  drillInfo,
  insertWallNote,
  layout,
  validate,
  type Pull,
} from "./params"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function gripAt(m: Manifold, x: number, z: number) {
  return scoped((s) => {
    const slice = s.own(m.slice(z))
    const strip = s.own(wasm.CrossSection.square([0.002, 100], true))
    const section = s.own(slice.intersect(s.own(strip.translate([x, 0]))))
    return section.bounds()
  })
}

it("keeps the face straight, thinning only the inside at midspan", () => {
  scoped((s) => {
    const m = s.own(buildPull(wasm, defaults, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(m.boundingBox().max[0]).toBeCloseTo(86.134, 3)
    expect(m.boundingBox().min[0]).toBeCloseTo(-86.134, 3)
    expect(m.boundingBox().min[2]).toBe(0)
    expect(m.boundingBox().max[2]).toBe(12)
    const mid = gripAt(m, 0, 6)
    expect(mid.min[1]).toBeCloseTo(-16, 4)
    expect(mid.max[1]).toBeCloseTo(-8, 4)
    for (const x of [-32.38, 32.38]) {
      const half = gripAt(m, x, 6)
      expect(half.min[1]).toBeCloseTo(-16, 4)
      expect(half.max[1]).toBeCloseTo(-6, 2)
    }
  })
})

it("mirrors a 0.6 mm chamfer and tangent R0.8 fillet on all four grip edges", () => {
  scoped((s) => {
    const m = s.own(buildPull(wasm, defaults, "export"))
    for (const [rise, inset] of [
      [0.01, 0.59],
      [0.3, 0.3],
      [0.365685, 0.234315],
      [0.625224, 0.060896],
      [0.931371, 0],
      [1, 0],
    ]) {
      for (const z of [rise, 12 - rise]) {
        const mid = gripAt(m, 0, z)
        expect(mid.min[1]).toBeCloseTo(-16 + inset, 4)
        expect(mid.max[1]).toBeCloseTo(-8 - inset, 4)
        const half = gripAt(m, 32.38, z)
        expect(half.min[1]).toBeCloseTo(-16 + inset, 4)
        expect(half.max[1]).toBeCloseTo(-6 - inset, 2)
      }
    }
  })
})

it("carries the straight chamfer along both sides of the bends and arms", () => {
  scoped((s) => {
    const m = s.own(
      buildPull(
        wasm,
        { ...defaults, angle: 0, chamfer: 0.6, fillet: 0 },
        "preview"
      )
    )
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    for (const z of [0.2, 11.8]) {
      const cut = s.own(m.slice(z))
      expect(cut.bounds().min[0]).toBeCloseTo(-85.6, 4)
      expect(cut.bounds().max[0]).toBeCloseTo(85.6, 4)
      expect(gripAt(m, 0, z).min[1]).toBeCloseTo(-15.6, 4)
      expect(gripAt(m, 0, z).max[1]).toBeCloseTo(-8.4, 4)
      for (const side of [-1, 1]) {
        const [inner, outer] = m.rayCast([0, 10, z], [side * 90, 10, z])
        expect(inner.position[0]).toBeCloseTo(side * 74.4, 4)
        expect(outer.position[0]).toBeCloseTo(side * 85.6, 4)
      }
      // The inside and outside radii here are 6.4 and 17.6 mm.
      expect(gripAt(m, 71.2, z).max[1]).toBeCloseTo(-3.543, 2)
      expect(gripAt(m, 76.8, z).min[1]).toBeCloseTo(-13.242, 2)
    }
    expect(gripAt(m, 0, 0.6).min[1]).toBeCloseTo(-16, 4)
  })
})

it("leaves a 1 mm flat between the widest chamfers on the narrowest grip", () => {
  scoped((s) => {
    const p = { ...defaults, chamfer: 1, taper: 9 }
    const m = s.own(buildPull(wasm, p, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const bed = gripAt(m, 0, 0)
    expect(bed.min[1]).toBeCloseTo(-15, 4)
    expect(bed.max[1]).toBeCloseTo(-14, 4)
  })
})

it("supports parallel arms, a uniform bar and square edges with a 6 mm inner bend", () => {
  scoped((s) => {
    const m = s.own(
      buildPull(
        wasm,
        { ...defaults, taper: 0, angle: 0, chamfer: 0 },
        "preview"
      )
    )
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(m.boundingBox().max).toEqual([86, 16, 12])
    for (const z of [0.01, 11.99]) {
      expect(gripAt(m, 0, z).min[1]).toBeCloseTo(-16)
      expect(gripAt(m, 0, z).max[1]).toBeCloseTo(-4)
      expect(gripAt(m, 71, z).max[1]).toBeCloseTo(-3.196, 2)
    }
  })
})

const sizes: [Pull["mounting"], Thread, number, number, number][] = [
  ["direct", "#8-32", 3.454, 25.4, 12.4],
  ["direct", "#8-16", 4.013, 23.8125, 10.8125],
  ["direct", "Ø 3", 2.4, 23, 10],
  ["insert", "#6-32", 4.8, 23.8125, 10],
  ["direct", "M2", 1.6, 21, 8],
  ["direct", "M3", 2.5, 23, 10],
  ["direct", "M5", 4.2, 24, 11],
  ["insert", "M2", 3.2, 19, 5],
  ["insert", "M3", 4, 22, 8],
  ["insert", "M5", 6.5, 22, 8],
  ["insert", "M4", 5.7, 25, 11],
]

it.each(sizes)(
  "sizes the %s %s bore on the solid",
  (mounting, thread, diameter, length, depth) => {
    const p = selectThread(
      {
        ...defaults,
        mounting,
        directLength: length,
        insertLength: length,
        thickness: 14.5,
        depth: 34,
      },
      thread
    )
    expect(drillInfo(p).thread).toBe(thread)
    scoped((s) => {
      const m = s.own(buildPull(wasm, p, "export"))
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const face = s.own(m.slice(6))
      const cut = s.own(wasm.CrossSection.square([7, depth + 0.5], true))
      const hole = s.own(
        s.own(cut.translate([80, 17 - (depth + 0.5) / 2])).subtract(face)
      )
      const { min, max } = hole.bounds()
      expect(max[0] - min[0]).toBeCloseTo(diameter, 4)
      expect(min[1]).toBeCloseTo(17 - depth, 4)
    })
  }
)

it("keeps manual holes independent and warns when a short M5 insert needs wider arms", () => {
  const custom = {
    ...defaults,
    pilotDiameter: 3.4,
    directLength: 22,
    insertLength: 22,
  }
  const large = selectThread({ ...custom, mounting: "insert" }, "M5")
  expect(drillInfo(large).recommended).toBe(14)
  expect(text(validate(large).socketDiameter)).toMatch(/lateral/)
  expect(validate({ ...large, thickness: 14 })).toEqual({})
  const direct = { ...large, mounting: "direct" } as const
  expect(drillInfo(direct).boreDepth).toBe(9)
  expect(drillInfo(direct).thread).toBeUndefined()
  expect(selectThread(direct, "M4")).toEqual({ ...direct, pilotDiameter: 3.3 })
  expect(drillInfo({ ...large, socketDiameter: 6.3 }).thread).toBeUndefined()
})

it("warns when the insert wall is short in height and refuses a socket the screw cannot pass", () => {
  const m5 = selectThread(
    { ...defaults, mounting: "insert", insertLength: 22, thickness: 14 },
    "M5"
  )
  expect(insertWallNote(m5)).toBeUndefined()
  const low = { ...m5, height: 9.5 }
  expect(validate(low)).toEqual({})
  expect(drillInfo(low).recommendedHeight).toBe(12)
  expect(text(insertWallNote(low))).toBe(
    "Para a parede mínima deste inserto, use pelo menos 12 mm de altura."
  )
  expect(text(insertWallNote({ ...low, thickness: 13 }))).toBe(
    "Para a parede mínima deste inserto, use pelo menos 14 mm de espessura e 12 mm de altura."
  )
  const m4 = { ...defaults, mounting: "insert" } as const
  expect(text(validate({ ...m4, socketDiameter: 4 }).socketDiameter)).toMatch(
    /mais largo que o parafuso/
  )
  expect(validate({ ...m4, socketDiameter: 4.1 })).toEqual({})
  // An out-of-range handle measure must not hide a screw the dialog would otherwise apply.
  expect(texts(validate({ ...defaults, spacing: 500, panel: 30 }))).toEqual({
    spacing: "Use um valor entre 32 e 480 mm.",
    boreDepth: "O parafuso não atravessa o substrato. Aumente o comprimento.",
  })
  expect(
    Object.keys(validate({ ...m4, spacing: 500, socketDiameter: 3 }))
  ).toEqual(["spacing", "socketDiameter"])
  expect(text(validate({ ...defaults, angle: 41 }).angle)).toBe(
    "Use um valor entre 0 e 40°."
  )
})

it("keeps the M4 screw in the arm and reserves 2 mm below the heat-set body", () => {
  const socket = { ...defaults, mounting: "insert" } as const
  expect(validate(defaults)).toEqual({})
  expect(validate(socket)).toEqual({})
  expect(drillInfo(socket).recommended).toBeLessThanOrEqual(12)
  scoped((s) => {
    const direct = s.own(buildPull(wasm, defaults, "export"))
    const insert = s.own(buildPull(wasm, socket, "export"))
    for (const x of [-80, 80]) {
      // Probe the side wall just inside the blind end, normal to the 12° arm.
      const side = Math.sign(x)
      const [inside, outside] = direct.rayCast(
        [x + side * 1.55, 4.03, 6],
        [x + side * 5.55, 4.03 - 4 * Math.tan(Math.PI / 15), 6]
      )
      expect(
        Math.hypot(
          outside.position[0] - inside.position[0],
          outside.position[1] - inside.position[1]
        )
      ).toBeCloseTo(1.89, 2)
      const bottom = gripAt(insert, x, 6)
      expect(16 - 4 - bottom.max[1]).toBeCloseTo(2, 4)
    }
  })
})

const mounts: [string, Pull, number, number, number][] = [
  ["pilot", defaults, 80, 1.65, 12],
  ["insert", { ...defaults, mounting: "insert", spacing: 128 }, 64, 2.85, 6],
]
it.each(mounts)(
  "keeps each %s bore normal to the drawer and blind, even on inclined arms",
  (_, p, offset, r, depth) => {
    scoped((s) => {
      const m = s.own(buildPull(wasm, p, "export"))
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      const slice = s.own(m.slice(6))
      for (const x of [-offset, offset]) {
        const window = s.own(
          wasm.CrossSection.square([2 * r + 0.2, depth + 0.1], true)
        )
        const recess = s.own(
          s.own(window.translate([x, 16 - depth / 2 - 0.05])).subtract(slice)
        )
        const { min, max } = recess.bounds()
        expect(min[0]).toBeCloseTo(x - r, 4)
        expect(max[0]).toBeCloseTo(x + r, 4)
        expect(min[1]).toBeCloseTo(16 - depth, 4)
        expect(max[1]).toBeCloseTo(16, 4)
        const pin = s.own(wasm.Manifold.cylinder(depth, r, r, 64))
        const seated = s.own(
          s.own(pin.rotate([90, 0, 0])).translate([x, 16, 6])
        )
        expect(s.own(m.intersect(seated)).volume()).toBeLessThan(0.001)
        for (const shift of [
          [0.2, 0, 0],
          [0, -0.2, 0],
          [0, 0, 0.2],
        ] as const) {
          expect(
            s.own(m.intersect(s.own(seated.translate([...shift])))).volume()
          ).toBeGreaterThan(0.5)
        }
      }
      const drawer = s.own(
        s.own(wasm.Manifold.cube([200, 10, 20], true)).translate([0, 21, 6])
      )
      expect(s.own(m.intersect(drawer)).volume()).toBeCloseTo(0)
      expect(
        s.own(m.intersect(s.own(drawer.translate([0, -0.1, 0])))).volume()
      ).toBeGreaterThan(20)
    })
  }
)

it.each(mounts)(
  "exports one closed %s solid with its volume intact on a narrow bed",
  (_, p, offset) => {
    const bed = { bedWidth: 50, bedDepth: 180 }
    const { file } = buildExport(wasm, p, bed)
    const { items } = readThreeMf(file.data)
    expect(items).toHaveLength(1)
    const [{ mesh, name, transform }] = items
    expect(name).toBe("Puxador de alça")
    expect(isClosedManifold(mesh)).toBe(true)
    const box = placedBounds(mesh, transform)
    expect(box.min[2]).toBe(0)
    expect(box.max[0] - box.min[0]).toBeCloseTo(32)
    expect(box.max[1] - box.min[1]).toBeCloseTo(2 * offset + 12.268, 2)
    scoped((s) => {
      const m = s.own(rawManifold(wasm, mesh, "untrusted"))
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      expect(m.decompose().map((part) => s.own(part))).toHaveLength(1)
      expect(signedVolume(mesh)).toBeCloseTo(
        s.own(buildPull(wasm, p, "export")).volume(),
        1
      )
    })
  }
)

it("accepts only combinations with a grip, flat faces and room for the active bores", () => {
  expect(validate({ ...defaults, chamfer: 0, fillet: 20 })).toEqual({})
  expect(text(validate({ ...defaults, chamfer: 0.1, fillet: 0.8 }).fillet)).toMatch(
    /chanfro/
  )
  expect(text(validate({ ...defaults, chamfer: 0.02 }).chamfer)).toMatch(/0,1/)
  expect(text(validate({ ...defaults, fillet: 0.01 }).fillet)).toMatch(/0,1/)
  expect(validate({ ...defaults, insertLength: 50 })).toEqual({})
  expect(
    validate({ ...defaults, mounting: "insert", pilotDiameter: -2 })
  ).toEqual({})
  expect(text(validate({ ...defaults, angle: 30 }).pilotDiameter)).toMatch(/lateral/)
  expect(text(validate({ ...defaults, spacing: 32 }).spacing)).toMatch(/barra/)
  expect(
    text(validate({ ...defaults, mounting: "insert", height: 6 }).height)
  ).toMatch(/altura/)
  expect(text(validate({ ...defaults, directLength: 31 }).boreDepth)).toMatch(/curva/)
  expect(text(validate({ ...defaults, spacing: 500 }).spacing)).toMatch(/480/)
  expect(layout(defaults, { bedWidth: 170, bedDepth: 170 }).overflows).toBe(
    true
  )
  const invalid = { ...defaults, taper: 10 }
  expect(thrown(() => preview(wasm, invalid))).toMatch(/afinamento/)
  expect(
    thrown(() => buildExport(wasm, invalid, { bedWidth: 260, bedDepth: 260 }))
  ).toMatch(/afinamento/)
})
