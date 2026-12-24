import { beforeAll, expect, it } from "vitest"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold, signedVolume } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped } from "@/shared/geometry/scope"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { messageText } from "@/i18n/testing"
import { buildExport, preview } from "../worker/build"
import { defaults, layout, validate } from "./params"
import { buildHolder } from "./build"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function span(m: Manifold, x: number, y: number, z: number) {
  const hit = (side: number) =>
    m.rayCast([x, y, z], [x + side * 30, y, z])[0].position[0]
  return hit(1) - hit(-1)
}

it("leaves a continuous 2 mm tape backing behind four round seats", () => {
  scoped((s) => {
    const m = s.own(buildHolder(wasm, defaults, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(5)
    expect(m.boundingBox().min[2]).toBe(0)
    expect(m.boundingBox().max[2]).toBe(20)
    for (const z of [0.01, 10, 19.99]) {
      const slice = s.own(m.slice(z))
      expect(slice.bounds().min[0]).toBeCloseTo(-28.4, 4)
      expect(slice.bounds().max[0]).toBeCloseTo(28.4, 4)
      expect(slice.bounds().min[1]).toBeCloseTo(-10.32263, 4)
      expect(slice.bounds().max[1]).toBeCloseTo(10.32263, 4)
      expect(slice.numContour()).toBe(6)
      expect(span(m, 0, 3.42263, z)).toBeCloseTo(3.6, 4)
      expect(span(m, 0, -4.22263, z)).toBeCloseTo(10.6, 4)
      for (const x of [-25, 0, 25]) {
        const [inside, back] = m.rayCast([x, 0, z], [x, 12, z])
        expect(back.position[1] - inside.position[1]).toBeCloseTo(2, 4)
        const apex = Math.sign(x) * 26.39
        const [tip, front] = m.rayCast([apex, -4, z], [apex, -12, z])
        expect(tip.position[1] - front.position[1]).toBeCloseTo(
          x === 0 ? 0.8 : 1.08,
          2
        )
      }
      for (const x of [-19.8, -6.6, 6.6, 19.8]) {
        expect(span(m, x, 3.42263, z)).toBeCloseTo(8, 4)
        expect(span(m, x, -4.22263, z)).toBeCloseTo(1, 4)
        const [bottom, back] = m.rayCast([x, 0, z], [x, 12, z])
        expect(back.position[1] - bottom.position[1]).toBeCloseTo(2.9, 4)
      }
    }
  })
})

it.each(["round", "bevel"] as const)(
  "rounds both ends of the %s cavities and the screw tab roots",
  (profile) => {
    scoped((s) => {
      const m = s.own(
        buildHolder(wasm, { ...defaults, profile, mount: "screws" }, "export")
      )
      for (const side of [-1, 1]) {
        const surface = (x: number, y: number, to: number) =>
          m.rayCast([side * x, y, 6], [side * x, to, 6])[0].position[1]
        expect(surface(26.3, 0, 12)).toBeCloseTo(7.2176, 2)
        expect(surface(26.3, 0, -12)).toBeCloseTo(
          profile === "round" ? -10.404 : -10.4176,
          2
        )
        expect(surface(28.8, 0, 12)).toBeCloseTo(7.21545, 2)
        expect(surface(39.9, 0, 12)).toBeCloseTo(7.4566, 2)
      }
    })
  }
)

it("can fill the fins and widen the entry without changing the pitch", () => {
  scoped((s) => {
    const m = s.own(
      buildHolder(
        wasm,
        { ...defaults, fill: "solid", opening: 6.5, extension: 2 },
        "export"
      )
    )
    expect(m.genus()).toBe(0)
    expect(m.boundingBox().max[1]).toBeCloseTo(7.79229, 4)
    expect(span(m, -6.6, 0.79229, 10)).toBeCloseTo(8, 4)
    expect(span(m, -6.6, -4.44229, 10)).toBeCloseTo(6.5, 4)
  })
})

it.each(["round", "bevel"] as const)(
  "seats a thick cable and catches it at the %s entry",
  (profile) => {
    scoped((s) => {
      const m = s.own(
        buildHolder(
          wasm,
          {
            ...defaults,
            profile,
            extension: 2,
            count: 1,
            diameter: 12,
            opening: 10,
            web: 4,
          },
          "export"
        )
      )
      const cable = s.own(wasm.Manifold.cylinder(20, 5.99, 5.99, 96))
      const overlap = (x: number, y: number) =>
        s.own(m.intersect(s.own(cable.translate([x, y, 0])))).volume()
      expect(overlap(0, 0.11155)).toBeLessThan(1e-5)
      expect(overlap(0.2, 0.11155)).toBeGreaterThan(1)
      expect(overlap(0, -6.01155)).toBeGreaterThan(1)
      expect(span(m, 0, -6.01155, 10)).toBeCloseTo(10, 4)
      expect(span(m, 0, -8.01155, 10)).toBeCloseTo(
        profile === "round" ? 11.53 : 11.51,
        2
      )
    })
  }
)

it("passes an 11.98 mm gauge straight into an open U without flexing the fins", () => {
  scoped((s) => {
    const p = {
      ...defaults,
      profile: "open" as const,
      count: 1,
      diameter: 12,
      web: 4,
      extension: 0,
    }
    const m = s.own(buildHolder(wasm, p, "export"))
    const cable = s.own(wasm.Manifold.cylinder(20, 5.99, 5.99, 96))
    for (const y of [-12, -8, -6.45, -3, -0.45]) {
      const placed = s.own(cable.translate([0, y, 0]))
      expect(s.own(m.intersect(placed)).volume()).toBeLessThan(1e-5)
    }
    expect(span(m, 0, -6.45, 10)).toBeCloseTo(12, 4)
    expect(span(m, 0, -0.45, 10)).toBeCloseTo(12, 4)
    expect(isClosedManifold(preview(wasm, p))).toBe(true)
  })
})

const screwed = { ...defaults, mount: "screws" as const }
it("passes two screws through 4 mm tabs and clears a 10 mm head", () => {
  scoped((s) => {
    const m = s.own(buildHolder(wasm, screwed, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(7)
    expect(m.boundingBox().max[0]).toBeCloseTo(40.4, 4)
    const shank = s.own(wasm.Manifold.cylinder(12, 2, 2, 64))
    const shaft = s.own(shank.rotate([90, 0, 0]))
    const cap = s.own(wasm.Manifold.cylinder(20, 5, 5, 64))
    const head = s.own(cap.rotate([90, 0, 0]))
    for (const x of [-34.4, 34.4]) {
      const at = (dx: number) => s.own(shaft.translate([x + dx, 12, 10]))
      expect(s.own(m.intersect(at(0))).volume()).toBeLessThan(1e-5)
      expect(s.own(m.intersect(at(0.2))).volume()).toBeGreaterThan(0.1)
      expect(
        s.own(m.intersect(s.own(head.translate([x, 7.32262, 10])))).volume()
      ).toBeLessThan(1e-5)
      expect(span(m, x, 9, 10)).toBeCloseTo(4.2, 4)
      expect(span(m, x, 9, 12.5)).toBeCloseTo(0.9397, 3)
      for (const z of [7.8, 13]) {
        const cut = s.own(m.slice(z))
        const tab = s.own(wasm.CrossSection.square([1, 30], true))
        const strip = s.own(cut.intersect(s.own(tab.translate([x, 0]))))
        expect(strip.area()).toBeCloseTo(4, 4)
      }
    }
  })
})

it.each([defaults, { ...screwed, profile: "bevel" as const }])(
  "certifies and rotates the $mount export as one piece",
  (p) => {
    const bed = { bedWidth: 30, bedDepth: 90 }
    const { file, triangles } = buildExport(wasm, p, bed, "3mf")
    const { items } = readThreeMf(file.data)
    expect(items).toHaveLength(1)
    const [{ name, mesh, transform }] = items
    expect(name).toBe("Porta-cabos")
    expect(isClosedManifold(mesh)).toBe(true)
    const box = placedBounds(mesh, transform)
    expect(box.min[2]).toBe(0)
    expect(box.max[1] - box.min[1]).toBeCloseTo(
      p.mount === "tape" ? 56.8 : 80.8,
      4
    )
    scoped((s) => {
      const solid = s.own(rawManifold(wasm, mesh, "untrusted"))
      expect(solid.status()).toBe("NoError")
      expect(solid.genus()).toBe(p.mount === "tape" ? 5 : 7)
      expect(solid.decompose().map((part) => s.own(part))).toHaveLength(1)
      expect(signedVolume(mesh)).toBeCloseTo(
        s.own(buildHolder(wasm, p, "export")).volume(),
        1
      )
    })
    const stl = buildExport(wasm, p, bed, "stl").file.data
    expect(stl.length).toBe(84 + 50 * triangles)
    expect(new DataView(stl.buffer, stl.byteOffset).getUint32(80, true)).toBe(
      triangles
    )
  }
)

it("leaves 1 mm inside each end fin at the minimum gap for a thick wall", () => {
  const p = { ...defaults, count: 1, web: 5.2, wall: 1.6 }
  expect(validate({ ...p, web: 5.1 }).web).toBeDefined()
  expect(validate(p)).toEqual({})
  scoped((s) => {
    const m = s.own(buildHolder(wasm, p, "export"))
    expect(m.genus()).toBe(2)
    for (const x of [-6.1, 6.1]) {
      expect(span(m, x, 3.02263, 10)).toBeCloseTo(1, 4)
    }
  })
})

it("keeps a 4 mm backing under solid channels with screw tabs", () => {
  scoped((s) => {
    const m = s.own(buildHolder(wasm, { ...screwed, fill: "solid" }, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(2)
    for (const z of [0.01, 10, 19.99]) {
      const [seat, back] = m.rayCast([6.6, 0, z], [6.6, 15, z])
      expect(back.position[1] - seat.position[1]).toBeCloseTo(4, 4)
    }
  })
})

it("allows arithmetic noise at the exact bed depth", () => {
  const p = { ...defaults, diameter: 3.6, opening: 3.6 }
  expect(layout(p, { bedWidth: 100, bedDepth: 7.3 }).overflows).toBe(false)
  expect(layout(p, { bedWidth: 100, bedDepth: 7.29 }).overflows).toBe(true)
})

it("distinguishes print trials and omits inactive measurements", () => {
  const p = { ...defaults, count: 3, opening: 5 }
  const bed = { bedWidth: 220, bedDepth: 220 }
  expect(buildExport(wasm, p, bed, "3mf").file.filename).toBe(
    "porta-cabos-3x8mm-entrada5-redondo-parede0.8-vao5.2-alt20-ext0-fita.3mf"
  )
  expect(
    buildExport(wasm, { ...p, opening: 1 }, bed, "3mf").file.filename
  ).toContain("-entrada1-")
  const open = {
    ...p,
    profile: "open",
    fill: "solid",
    mount: "screws",
  } as const
  expect(buildExport(wasm, open, bed, "stl").file.filename).toBe(
    "porta-cabos-3x8mm-u-macico-vao5.2-alt20-ext0-parafusos4.2.stl"
  )
})

it("orients a nominal 220 mm width on an exact-fit bed", () => {
  const p = { ...screwed, count: 10, diameter: 14.8, opening: 13, web: 4.4 }
  const bed = { bedWidth: 180, bedDepth: 220 }
  expect(layout(p, bed)).toMatchObject({
    width: 220,
    turned: true,
    overflows: false,
  })
  expect(layout(p, { bedWidth: 220, bedDepth: 250 })).toMatchObject({
    turned: false,
    overflows: false,
  })
  expect(layout(p, { bedWidth: 219.9, bedDepth: 219.9 }).overflows).toBe(true)
  const { file } = buildExport(wasm, p, bed, "3mf")
  const [{ mesh, transform }] = readThreeMf(file.data).items
  const box = placedBounds(mesh, transform)
  expect(box.max[0] - box.min[0]).toBeCloseTo(19.6532, 3)
  expect(box.max[1] - box.min[1]).toBe(220)
})

it("refuses invalid active measures before building and retains inactive settings", () => {
  for (const count of [-1, 0, 2.5, 17, 1e12, NaN]) {
    expect(() => preview(wasm, { ...defaults, count })).toThrow()
  }
  expect(validate({ ...defaults, wall: 1.6, web: 4.1 }).web).toBeDefined()
  expect(validate({ ...defaults, wall: 1.6, web: 4.2 }).web).toBeDefined()
  expect(validate({ ...defaults, wall: 1.6, web: 3, fill: "solid" })).toEqual(
    {}
  )
  const p = { ...defaults, opening: 9, bore: 8 }
  expect(messageText(validate(p).opening!)).toBe(
    "Reduza a abertura para até 8 mm ou aumente o diâmetro do canal."
  )
  expect(validate({ ...p, profile: "open" })).toEqual({})
  expect(validate({ ...p, mount: "screws" }).bore).toBeDefined()
  expect(
    Object.keys(
      validate({
        ...defaults,
        height: 10,
        extension: -1,
        web: 2,
        diameter: 5.55,
      })
    ).sort()
  ).toEqual(["diameter", "extension", "height", "web"])
  expect(layout(screwed, { bedWidth: 70, bedDepth: 70 }).overflows).toBe(true)
})

it(
  "preserves topology across extreme dimensions and matching entry widths",
  { tags: ["deep"] },
  () => {
    for (const profile of ["round", "bevel", "open"] as const)
      for (const mount of ["tape", "screws"] as const)
        for (const fill of ["solid", "hollow"] as const)
          for (const diameter of [3, 16])
            for (const opening of [1, diameter - 0.1, diameter])
              for (const resolution of ["preview", "export"] as const)
                scoped((s) => {
                  const p = {
                    ...defaults,
                    profile,
                    mount,
                    fill,
                    count: 16,
                    diameter,
                    opening,
                    extension: 0,
                    height: 12,
                    web: 3.6,
                    bore: 6,
                  }
                  const m = s.own(buildHolder(wasm, p, resolution))
                  expect(m.status()).toBe("NoError")
                  expect(m.genus()).toBe(
                    (fill === "solid" ? 0 : 17) + (mount === "screws" ? 2 : 0)
                  )
                })
  }
)
