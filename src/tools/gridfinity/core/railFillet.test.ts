import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binNotes as binNoteMessages, binParamErrors as binParamMessages, binRemovable, cavityContext, plateTop, railFillet, withWallMode, type BinParams } from "./bin"
import { DEFAULT_POCKET_ITEM } from "./pockets"
import { walls, withIds, type Layout } from "./layout"
import { removablePlan } from "./removable"
import { buildBinParts, type BinPart } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))
const binNotes = (...args: Parameters<typeof binNoteMessages>) => binNoteMessages(...args).map((m) => messageText(m))

// Radius: a multiple of the inner corner radius, R3.75 (spec) − wall 0.95 = 2.8; with a 1.5 wall 2.25. A rail's outer
// face is 0.6 + 0.15 + 1.2 = 1.95 off the plate's middle plane. Along the diagonal the arc is R(√2 − 1) from the corner.
const d = 1.2
const c = 0.15
const RAIL_OUT = d / 2 + c + d
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends { delete(): void }>(m: T): T => {
  owned.push(m as unknown as Manifold)
  return m
}
const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({
  kind: "split",
  axis,
  weights,
  children: children ?? weights.map(() => ({ kind: "leaf" as const })),
})
const leaf: Layout = { kind: "leaf" }
function bin(layout: Layout, patch: Partial<BinParams> = {}): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, ...patch, layout: withIds(layout) }
  for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
  return p
}
const parts = (p: BinParams): BinPart[] => {
  const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
  for (const part of ps) owned.push(part.solid)
  return ps
}
/** A 2 µm probe square: reads boundaries ≤ 1.5 µm late. */
function solidAt(m: Manifold, z: number): (x: number, y: number) => boolean {
  const slice = own(m.slice(z))
  return (x, y) => {
    const sq = wasm.CrossSection.square([2e-6, 2e-6], true)
    const at = sq.translate([x, y])
    const hit = slice.intersect(at)
    const a = hit.area()
    for (const k of [sq, at, hit]) k.delete()
    return a > 1e-16
  }
}
function arcDistance(has: (x: number, y: number) => boolean, x: number, y: number, ux: number, uy: number, max: number): number {
  let lo = 0.003
  let hi = max
  expect(has(x + ux * lo, y + uy * lo)).toBe(true)
  expect(has(x + ux * hi, y + uy * hi)).toBe(false)
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2
    if (has(x + ux * mid, y + uy * mid)) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  own(own(wasm.Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0]))
const volume = (m: Manifold) => own(m).volume()

describe("fillet at the rail roots", () => {
  it("radius: a multiple of the inner corner radius (3.75 − wall), ½ by default; follows the wall", () => {
    expect(DEFAULT_BIN.railFilletMode).toBe("half")
    expect(railFillet(DEFAULT_BIN)).toBeCloseTo(1.4, 12)
    expect(railFillet({ ...DEFAULT_BIN, railFilletMode: "full" })).toBeCloseTo(2.8, 12)
    expect(railFillet({ ...DEFAULT_BIN, railFilletMode: "quarter" })).toBeCloseTo(0.7, 12)
    expect(railFillet({ ...DEFAULT_BIN, railFilletMode: "off" })).toBe(0)
    expect(railFillet({ ...DEFAULT_BIN, railFilletMode: "custom", railFilletRadius: 0.9 })).toBe(0.9)
    expect(railFillet({ ...DEFAULT_BIN, wallThickness: 1.5 })).toBeCloseTo(1.125, 12)
  })

  // Plate at x = 0 from the front wall to the back; the front wall's face at −(83.5/2 − t).
  const cases: [string, Partial<BinParams>, number][] = [
    ["1× (2.8)", { railFilletMode: "full" }, 2.8],
    ["½× (1.4, default)", {}, 1.4],
    ["¼× (0.7)", { railFilletMode: "quarter" }, 0.7],
    ["½× with a 1.5 wall (1.125)", { wallThickness: 1.5 }, 1.125],
  ]
  it.each(cases)("slice at mid-height shows the quarter circle on both rails, front and back: %s", (_, patch, R) => {
    const p = bin(split("x", [1, 1]), patch)
    expect(binParamErrors(p)).toEqual([])
    const [body] = parts(p)
    const t = p.wallThickness
    const face = 83.5 / 2 - t
    const z = (p.floorTop + plateTop(p)) / 2
    const has = solidAt(body.solid, z)
    for (const sy of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const [x, y] = [sx * RAIL_OUT, sy * face]
        const s = arcDistance(has, x, y, sx / Math.SQRT2, -sy / Math.SQRT2, R)
        expect(s).toBeCloseTo(R * (Math.SQRT2 - 1), 4)
        expect(s / Math.SQRT2).toBeCloseTo(R * (1 - 1 / Math.SQRT2), 4)
        expect(has(x + sx * (R + 0.02), y - sy * 0.02)).toBe(false)
        expect(has(x + sx * 0.02, y - sy * (R + 0.02))).toBe(false)
        // Halfway out the fillet stands R(1 − √3/2) ≈ 0.134R high.
        expect(has(x + sx * (R / 2), y - sy * 0.12 * R)).toBe(true)
        expect(has(x + sx * (R / 2), y - sy * 0.15 * R)).toBe(false)
      }
    }
    const above = solidAt(body.solid, plateTop(p) + 0.05)
    expect(above(RAIL_OUT + 0.1, -face + 0.1)).toBe(false)
  })

  it("the channel is unchanged: inside every channel box the bin is the same with or without the fillet", () => {
    // 1× at the T junction is refused (rails 2.5 long from the crossing plate's face).
    for (const [layout, modes] of [
      [split("x", [1, 1]), ["full", "half", "quarter"]],
      [split("x", [1, 1], [split("y", [1, 1]), leaf]), ["half", "quarter"]],
    ] as const) {
      for (const mode of modes) {
        const p = bin(layout, { railFilletMode: mode, plateNubs: true })
        const q = { ...p, railFilletMode: "off" as const }
        expect(binParamErrors(p)).toEqual([])
        const [a, ...platesA] = parts(p)
        const [b, ...platesB] = parts(q)
        const plan = binRemovable(p)
        expect(plan.channels.length).toBeGreaterThan(0)
        for (const ch of plan.channels) {
          const across: [number, number] = [ch.pos - d / 2 - c, ch.pos + d / 2 + c]
          const [x0, x1, y0, y1] = ch.axis === "x" ? [...across, ...ch.along] : [...ch.along, ...across]
          const k = box(x0, x1, y0, y1, p.floorTop - 1, plateTop(p) + 1)
          const [m, n] = ch.owner === null ? [a.solid, b.solid] : [platesA[ch.owner - 1].solid, platesB[ch.owner - 1].solid]
          const ma = own(m.intersect(k))
          const nb = own(n.intersect(k))
          expect(volume(ma.subtract(nb)) + volume(nb.subtract(ma))).toBeLessThan(1e-6)
        }
        for (let i = 0; i < platesA.length; i++) {
          if (plan.fillets.some((f) => f.owner === i + 1)) continue
          expect(volume(platesA[i].solid.subtract(platesB[i].solid)) + volume(platesB[i].solid.subtract(platesA[i].solid))).toBeLessThan(1e-6)
        }
      }
    }
  })

  it("what it adds is the fillets and nothing else: (1 − π/4)·R² per fillet over the rail's height above the floor", () => {
    // Below the floor top the profile is inside the solid floor; behind the face, in the wall.
    for (const [mode, R] of [["full", 2.8], ["half", 1.4], ["quarter", 0.7]] as const) {
      const p = bin(split("x", [1, 1]), { railFilletMode: mode })
      const [a] = parts(p)
      const [b] = parts({ ...p, railFilletMode: "off" })
      expect(volume(b.solid.subtract(a.solid))).toBeLessThan(1e-6)
      const added = volume(a.solid.subtract(b.solid))
      const exact = 4 * (1 - Math.PI / 4) * R * R * (plateTop(p) - p.floorTop)
      // The inscribed polygon adds a little more than the exact quarter circle.
      expect(added).toBeGreaterThan(exact)
      expect(added).toBeLessThan(exact * 1.02)
    }
  })

  it("T junction: the crossing plate carries the fillets at its rails' roots, a vertical concave corner when it lies flat", () => {
    const p = bin(split("x", [1, 1], [split("y", [1, 1]), leaf]))
    expect(binParamErrors(p)).toEqual([])
    const [, bar] = parts(p)
    const has = solidAt(bar.solid, (p.floorTop + plateTop(p)) / 2)
    // Stem rails on the bar's −x face (x = −0.6), outer faces at y = ±1.95.
    for (const sy of [-1, 1]) {
      const s = arcDistance(has, -d / 2, sy * RAIL_OUT, -1 / Math.SQRT2, sy / Math.SQRT2, 1.4)
      expect(s).toBeCloseTo(1.4 * (Math.SQRT2 - 1), 4)
    }
    const plan = binRemovable(p)
    const tees = plan.fillets.filter((f) => f.owner !== null)
    expect(tees).toHaveLength(2)
    for (const f of tees) {
      const y1 = f.across + f.out * 1.4
      expect(plan.teeKeepOut.some((t) => t.rect.y0 <= Math.min(f.across, y1) - c + 1e-9 && t.rect.y1 >= Math.max(f.across, y1) + c - 1e-9)).toBe(true)
    }
  })

  it("every part exports closed, the body is one solid, at every multiple and with nubs", () => {
    for (const [layout, mode] of [
      [split("x", [1, 1]), "full"],
      [split("x", [1, 1], [split("y", [1, 1]), leaf]), "half"],
      [split("x", [1, 1], [split("y", [1, 1]), leaf]), "quarter"],
    ] as const) {
      const ps = parts(bin(layout, { railFilletMode: mode, plateNubs: true }))
      const comps = ps[0].solid.decompose()
      expect(comps).toHaveLength(1)
      for (const q of comps) q.delete()
      for (const part of ps) {
        expect(part.solid.status()).toBe("NoError")
        const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
    }
  })

  it("a label tab beside a T fillet keeps at least the minimum wall (0.9) at its tip, or loses the sliver", () => {
    // 2 × 2: the back half split at x = 0 by a stem ending on the crossing plate at y = 0 (rails on its back face);
    // a left tab 2.95 wide, 38.75 deep, 10° in the back-right compartment: x 0.6 … 3.55, front edge at 40.8 − 38.75 = 2.05.
    const tee = (tabWidth: number) => {
      let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, tabStyle: "left", tabWidth, tabDepth: 38.75, tabAngle: 10, layout: withIds(split("y", [1, 1], [leaf, split("x", [1, 1])])) }
      for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
      return p
    }
    const tip = (p: BinParams, x1: number, y: [number, number] = [2.05, 3.25]) => {
      expect(binParamErrors(p)).toEqual([])
      const [body] = parts(p)
      const k = own(own(wasm.Manifold.cube([x1 - 0.6, y[1] - y[0], 30])).translate([0.6, y[0], p.floorTop + 1]))
      const pieces = own(body.solid.intersect(k)).decompose()
      const widths = pieces.map((m) => {
        const b = m.boundingBox()
        m.delete()
        return b.max[0] - b.min[0]
      })
      return widths
    }
    // 2.95 wide: the keep-out follows the fillet, ≥ 0.9 everywhere.
    const wide = tip(tee(2.95), 3.55)
    expect(wide.length).toBeGreaterThan(0)
    for (const w of wide) expect(w).toBeGreaterThanOrEqual(0.9)
    expect(Math.min(...wide)).toBeGreaterThan(1.3)
    // Beside the fillet (y 2.05 … 2.15) the tab keeps ~1.42: the keep-out follows the arc.
    const beside = tip(tee(2.95), 3.55, [2.06, 2.14])
    expect(beside).toHaveLength(1)
    expect(beside[0]).toBeGreaterThan(1.3)
    // 2.2 wide: beside the rails' keep-out only 0.7 would stay; that sliver goes.
    for (const w of tip(tee(2.2), 2.8)) expect(w).toBeGreaterThanOrEqual(0.9)
    // Fillet off: 1.45 beside the rails.
    const off = tip({ ...tee(2.95), railFilletMode: "off" }, 3.55)
    expect(Math.min(...off)).toBeCloseTo(1.45, 6)
  })

  describe("where the radius doesn't fit: the multiples are reduced (a note), a custom radius is refused (the largest that fits, rounded down)", () => {
    // 2 × 1 bin (cavity x ±40.8, inner corner R2.8, flat from −38.0): a plate whose rail's outer face stands
    // 1.0 from the corner's start: x = −38 + 1 + 1.95 = −35.05, so the first compartment is 40.8 − 35.05 − 0.6 = 5.15.
    const row = (layout: Layout, patch: Partial<BinParams> = {}) => {
      let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(layout) }
      for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
      return p
    }
    const near = (patch: Partial<BinParams>) => row(split("x", [5.15, 80.4 - 5.15]), patch)
    const radii = (p: BinParams) => binRemovable(p).fillets.map((f) => f.radius)

    it("½ (1.4) and 1× are built at 1.0 on the cramped side, with a note; a custom 1.01 is refused, the 1 it names validates", () => {
      expect(binRemovable(near({})).plates[0].pos).toBeCloseTo(-35.05, 9)
      for (const mode of ["half", "full"] as const) {
        const p = near({ railFilletMode: mode })
        expect(binParamErrors(p)).toEqual([])
        // 4 fillets reduced to 1.0 (the left plate's left rail, front and back); the rest at the full radius.
        const rs = radii(p)
        expect(rs.filter((r) => Math.abs(r - 1) < 1e-6)).toHaveLength(2)
        expect(rs.filter((r) => Math.abs(r - (mode === "half" ? 1.4 : 2.8)) < 1e-9)).toHaveLength(rs.length - 2)
        expect(binNotes(p)).toContain(`Divisória removível 1: filete na raiz dos trilhos reduzido para 1 mm em 2 cantos (falta espaço ao lado do trilho para ${mode === "half" ? "1,4" : "2,8"} mm).`)
      }
      expect(binNotes(near({ railFilletMode: "quarter" })).join(" ")).not.toMatch(/filete/)
      expect(binParamErrors(near({ railFilletMode: "custom", railFilletRadius: 1 }))).toEqual([])
      expect(binParamErrors(near({ railFilletMode: "custom", railFilletRadius: 1.01 })).join(" ")).toMatch(
        /Divisória removível 1: o filete na raiz dos trilhos \(1,01 mm\) não cabe em 2 trilhos .*; cabe no máximo 1 mm ali\. Escolha "um quarto do canto da caixa" \(0,7 mm\), um raio personalizado até 1 mm \(o que cabe em toda a caixa\)/
      )
    })

    it("the limit shown is rounded down, so the radius it suggests validates (5.006 compartment: 0.856 → 0,85)", () => {
      for (const w of [5.006, 5.0049, 5.15, 4.3]) {
        const p = (r: number) => row(split("x", [w, 80.4 - w]), { railFilletMode: "custom", railFilletRadius: r })
        const msg = binParamErrors(p(2.8)).join(" ")
        const m = /cabe no máximo ([\d,]+) mm/.exec(msg)
        expect(m).not.toBeNull()
        const shown = Number(m![1].replace(",", "."))
        expect(binParamErrors(p(shown))).toEqual([])
        expect(/até ([\d,]+) mm/.exec(msg)![1]).toBe(m![1])
      }
      expect(binParamErrors(row(split("x", [5.006, 80.4 - 5.006]), { railFilletMode: "custom", railFilletRadius: 2.8 })).join(" ")).toMatch(/cabe no máximo 0,85 mm/)
    })

    it("the editor's minimum compartment (5) beside an outer wall: ½ reduced to 3.65 − 2.8 = 0.85", () => {
      const p = row(split("x", [5, 75.4]))
      expect(binParamErrors(p)).toEqual([])
      expect(Math.min(...radii(p))).toBeCloseTo(0.85, 6)
      expect(binNotes(p).join(" ")).toMatch(/reduzido para 0,85 mm em 2 cantos/)
    })

    it("rails too short for the radius: reduced to the rail's length (the fillet runs along the rail)", () => {
      // Rail depth 0.1: plate end 1.65 + 0.1 off the wall, rails 0.1 + 0.1 past it: 1.95 from the wall.
      const p = bin(split("x", [1, 1]), { railDepth: 0.1, railFilletMode: "full" })
      expect(binParamErrors(p)).toEqual([])
      for (const r of radii(p)) expect(r).toBeCloseTo(1.95, 6)
      expect(binParamErrors({ ...p, railFilletMode: "custom", railFilletRadius: 2.8 }).join(" ")).toMatch(/cabe no máximo 1,95 mm/)
    })

    it("1× at a default T junction: the stem's rails stand 0.25 + 2.25 = 2.5 off the crossing plate, so its T fillets are 2.5", () => {
      const p = bin(split("x", [1, 1], [split("y", [1, 1]), leaf]), { railFilletMode: "full" })
      expect(binParamErrors(p)).toEqual([])
      const tee = binRemovable(p).fillets.filter((f) => f.owner !== null)
      for (const f of tee) expect(f.radius).toBeCloseTo(2.5, 6)
      expect(binNotes(p).join(" ")).toMatch(/Divisória removível 2: filete na raiz dos trilhos reduzido para 2,5 mm em 2 cantos/)
    })

    it("a plate too near the corner for any fillet: omitted there", () => {
      const p = row(split("x", [1, 30]))
      expect(binParamErrors(p)).toEqual([])
      expect(radii(p).filter((r) => r === 0).length).toBeGreaterThan(0)
      expect(binNotes(p).join(" ")).toMatch(/filete na raiz dos trilhos omitido em 2 cantos/)
      expect(binParamErrors({ ...p, railFilletMode: "custom", railFilletRadius: 1 }).join(" ")).toMatch(/não há espaço para filete ali\. Desligue o filete/)
    })

    it("two plates side by side share the gap between their rails (2.3 apart: 1.15 each)", () => {
      // A 5 compartment between two plates (81.6 − 2 × 1.2 = 79.2 shared 37.1 : 5 : 37.1).
      const p = row(split("x", [37.1, 5, 37.1]))
      expect(binParamErrors(p)).toEqual([])
      expect(Math.min(...radii(p))).toBeCloseTo(1.15, 6)
      expect(binParamErrors(row(split("x", [37.1, 5, 37.1]), { railFilletMode: "custom", railFilletRadius: 1.4 })).join(" ")).toMatch(/cabe no máximo 1,15 mm/)
    })

    it("layouts valid without the fillet stay valid at every multiple (near-edge and near-plate sweep)", () => {
      let checked = 0
      for (const w of [1.6, 2, 2.6, 3, 3.5, 4, 4.5, 5, 5.5, 6, 8]) {
        for (const layout of [split("x", [w, 80.4 - w]), split("x", [w, 5, 79.2 - w - 5]), split("x", [37.1, w, 79.2 - 37.1 - w]), split("y", [w, 38.4 - w])]) {
          const base = row(layout, { railFilletMode: "off" })
          if (binParamErrors(base).length) continue
          checked++
          for (const mode of ["full", "half", "quarter"] as const) expect(binParamErrors({ ...base, railFilletMode: mode })).toEqual([])
        }
      }
      expect(checked).toBeGreaterThan(30)
    })

    it("a custom radius under 0.1 (the export's shortest curve segment) is none, with a note; a multiple never is", () => {
      const p = bin(split("x", [1, 1]), { railFilletMode: "custom", railFilletRadius: 1e-7 })
      expect(binParamErrors(p)).toEqual([])
      expect(binRemovable(p).fillets).toEqual([])
      expect(binNotes(p)).toContain("Filete na raiz dos trilhos: um raio abaixo de 0,1 mm (o menor segmento de curva do export) não faz filete.")
      // The note doesn't repeat the (rounded) input: 0.099 would read "0,1 mm é menos que 0,1 mm".
      expect(binNotes({ ...p, railFilletRadius: 0.099 }).join(" ")).not.toMatch(/0,1 mm é menos/)
      expect(railFillet({ ...p, railFilletRadius: 0.1 })).toBe(0.1)
      // Tabs and scoops with a tiny radius, and 0.1 itself: clean exports.
      for (const r of [1e-7, 0.1]) {
        const [b] = parts(bin(split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])]), { railFilletMode: "custom", railFilletRadius: r, tabStyle: "full", scoopStyle: "rounded" }))
        const { mesh, warning } = exportMesh(b.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
    })

    it("custom radius and mode checked", () => {
      for (const r of [-1, Number.NaN]) {
        expect(binParamErrors(bin(split("x", [1, 1]), { railFilletMode: "custom", railFilletRadius: r })).join(" ")).toMatch(/raio personalizado deve ser um número ≥ 0/)
      }
      expect(binParamErrors(bin(split("x", [1, 1]), { railFilletMode: "dome" as never })).join(" ")).toMatch(/opção inválida/)
      expect(binParamErrors(bin(split("x", [1, 1]), { railFilletRadius: -1 }))).toEqual([])
    })

    it("obstacles (wall cutouts) keep it off: the plan reports the room left", () => {
      const p = bin(split("x", [1, 1]))
      const ctx = cavityContext(p)
      const modes = p.wallModes
      const base = { opening: { hx: 83.5 / 2 - 2.6, hy: 83.5 / 2 - 2.6, r: 1.15 }, wallThickness: 0.95, widthClearance: 0.3, lengthClearance: 0.2, railDepth: 2, cavityRadius: 2.8, railFilletRadius: 1.4 }
      const free = removablePlan(withIds(p.layout), ctx, modes, base)
      expect(free.fillets.every((f) => f.fit === 1.4)).toBe(true)
      // A cutout region from x 2.5 on the front wall: the +x front fillet has 2.5 − 1.95 = 0.55.
      const cut = removablePlan(withIds(p.layout), ctx, modes, { ...base, obstacles: [{ x0: 2.5, x1: 20, y0: -50, y1: -40.8 + 2.6 }] })
      const fits = cut.fillets.map((f) => f.fit).sort((a, b) => a - b)
      expect(fits[0]).toBeCloseTo(0.55, 6)
      expect(fits.slice(1).every((f) => f === 1.4)).toBe(true)
    })

    it("pockets keep clear of the fillet as of the rails: the fillet is reduced to keep the 0.9 wall, never the pocket refused", () => {
      // Left rail's front fillet: corner (−1.95, −40.8), ½ reaches x −3.35. A 2 × 2 pocket at (−5.05, −38.4) is 2.1 from the
      // rail; the fillet keeps the pocket's 0.9 wall (measured corner to corner, diagonally): radius 1.2185.
      const p = bin(split("x", [1, 1]), { floorTop: 12 })
      const at = (x: number, y: number, patch: Partial<BinParams> = {}) => ({ ...p, ...patch, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", shape: "rect" as const, width: 2, length: 2, clearance: 0, chamfer: 0, depth: 3, x, y }] })
      for (const mode of ["off", "quarter", "half", "full"] as const) expect(binParamErrors(at(-5.05, -38.4, { railFilletMode: mode }))).toEqual([])
      const near = binRemovable(at(-5.05, -38.4)).fillets.filter((f) => f.across < 0 && f.along < 0)
      expect(near).toHaveLength(1)
      const r = near[0].radius
      // hypot(−4.05 − (−1.95 − r), (−40.8 + r) − (−39.4)) = 0.9.
      expect(Math.hypot(-4.05 + 1.95 + r, -40.8 + r + 39.4)).toBeCloseTo(0.9, 6)
      expect(binNotes(at(-5.05, -38.4))).toContain("Divisória removível 1: filete na raiz dos trilhos reduzido para 1,21 mm em um canto (falta espaço ao lado do trilho para 1,4 mm).")
      expect(binParamErrors(at(-5.05, -38.4, { railFilletMode: "custom", railFilletRadius: 1.4 })).join(" ")).toMatch(/cabe no máximo 1,21 mm ali/)
      expect(binParamErrors(at(-5.05, -38.4, { railFilletMode: "custom", railFilletRadius: 1.21 }))).toEqual([])
      expect(Math.min(...binRemovable(at(-3.35 - 0.95 - 1, -38.4)).fillets.map((f) => f.radius))).toBeCloseTo(1.4, 9)
    })
  })
})
