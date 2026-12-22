import { readFileSync } from "node:fs"
import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { segmentDistance } from "@/shared/geometry/planar"
import { loadAllFonts } from "@/shared/text/fonts"
import { cleanPath, exportMesh, isClosedManifold, toMeshData, zeroAreaCount } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binNotes,
  binParamErrors,
  binPockets,
  buildBin,
  buildSlidingLid,
  freePocketSpot,
  cavityContext,
  pocketSurface,
  pruneCompartmentOverrides,
  seatedFootZOnBin,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { LEAF, compartments, splitEqual, splitLeaf, walls, withIds } from "./layout"
import { CATALOG, CATALOG_GROUPS, POSE_LABELS, catalogGroupLabel, catalogItem, catalogItemErrors, catalogItemLabel, decodeCatalog, pocketFromCatalog, type CatalogItem, type ItemPose } from "./pocketCatalog"
import {
  DEFAULT_POCKET_FILL,
  DEFAULT_POCKET_ITEM,
  normalizeCore,
  placedIssues,
  pocketCutters,
  pocketItemSolid,
  shapeErrors,
  shapeOf,
  type PocketFill,
  type PocketItem,
} from "./pockets"
import { buildBinParts } from "./vase"

// Not in the spec. Item holder: clearance 0.25 per dimension, mouth
// chamfer 1, spacing 2. Minimum wall 0.9 (two 0.45 perimeters). Feet reach 4.75 (spec): pocket bottom ≥ 5.65.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadAllFonts()
})
const owned: (Manifold | CrossSection)[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends Manifold | CrossSection>(m: T): T => {
  owned.push(m)
  return m
}

const item = (patch: Partial<PocketItem> = {}): PocketItem => ({ ...DEFAULT_POCKET_ITEM, ...patch })
const fill = (patch: Partial<PocketFill> = {}): PocketFill => ({ ...DEFAULT_POCKET_FILL, ...patch })
const bin = (p: BinParams, res: Resolution = EXPORT_RESOLUTION) => own(buildBin(wasm, p, res))

function contourAround(m: Manifold, z: number, x: number, y: number): Vec2[] | null {
  const polys = own(m.slice(z)).toPolygons()
  const inside = (poly: Vec2[]) => {
    let c = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]
      const [xj, yj] = poly[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
    }
    return c
  }
  const area = (poly: Vec2[]) => Math.abs(poly.reduce((a, p, i) => a + p[0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * p[1], 0) / 2)
  const hits = polys.filter(inside).sort((a, b) => area(a) - area(b))
  return hits.length > 1 ? hits[0] : null
}
function inradius(poly: Vec2[], x: number, y: number): number {
  let d = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)))
    d = Math.min(d, Math.hypot(a[0] + t * (b[0] - a[0]) - x, a[1] + t * (b[1] - a[1]) - y))
  }
  return d
}
const bbox = (poly: Vec2[]) => {
  const xs = poly.map((p) => p[0])
  const ys = poly.map((p) => p[1])
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
}
function erodedContours(m: Manifold, z: number, d: number): number {
  return own(own(m.slice(z)).offset(-d, "Round")).toPolygons().length
}

const BASE: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorTop: 21 }

describe("pocket catalog: versioned data, every entry sourced", () => {
  it("the file decodes; every entry has a source (https, a kind)", () => {
    const raw: unknown = JSON.parse(readFileSync(new URL("./pocketCatalog.json", import.meta.url), "utf8"))
    const c = decodeCatalog(raw)
    expect(c.version).toBe(1)
    expect(c.items.length).toBeGreaterThanOrEqual(40)
    for (const it of c.items) {
      expect(catalogItemErrors(it)).toEqual([])
      expect(it.source.url).toMatch(/^https:\/\//)
    }
    const ids = new Set(c.items.map((i) => i.id))
    for (const id of ["battery-aa", "battery-aaa", "battery-c", "battery-d", "battery-9v", "cell-18650", "cell-21700", "coin-cr2032", "card-sd", "card-microsd", "card-sim-4ff", "usb-a-plug", "usb-c-plug", "bit-hex-c63", "socket-6.3-10", "socket-10-13", "socket-in-12", "glue-pritt-22", "marker-sharpie-fine"]) {
      expect(ids.has(id), id).toBe(true)
    }
  })

  it("a malformed entry (no source, a non-https link, a duplicate id) refuses the whole file", () => {
    const raw = JSON.parse(readFileSync(new URL("./pocketCatalog.json", import.meta.url), "utf8")) as { items: CatalogItem[] }
    const noSource = structuredClone(raw)
    delete (noSource.items[0] as Partial<CatalogItem>).source
    expect(() => decodeCatalog(noSource)).toThrow(/fonte ausente/)
    const http = structuredClone(raw)
    http.items[0].source.url = "http://example.com"
    expect(() => decodeCatalog(http)).toThrow(/https/)
    const dup = structuredClone(raw)
    dup.items[1].id = dup.items[0].id
    expect(() => decodeCatalog(dup)).toThrow(/repetidos/)
  })

  it("values from the sources: AA Ø14.5 × 50.5 (IEC 60086-2 LR6, Energizer E91); 18650 Ø18.55 × 65.25 (Samsung 35E); 4FF 12.4 × 8.9 × 0.7 (ETSI TS 102 221); 1/4\" hex 6.35 (ISO 1173); 13 mm socket Ø18.5 (ISO 2725-1 Table 1)", () => {
    expect(catalogItem("battery-aa")).toMatchObject({ d: 14.5, h: 50.5 })
    expect(catalogItem("cell-18650")).toMatchObject({ d: 18.55, h: 65.25 })
    expect(catalogItem("card-sim-4ff")).toMatchObject({ x: 8.9, y: 0.7, h: 12.4 })
    expect(catalogItem("bit-hex-c63")).toMatchObject({ af: 6.35 })
    expect(catalogItem("socket-6.3-13")).toMatchObject({ d: 18.5, h: 26 })
  })

  it("picking an item fills the shape: upright = its section, a quarter of the height deep; flat = lying, its thickness deep, with a notch", () => {
    const aa = pocketFromCatalog(catalogItem("battery-aa")!, "upright", { chamfer: 1 })
    expect(aa).toMatchObject({ shape: "circle", width: 14.5, depth: 50.5 / 4, itemHeight: 50.5, catalogId: "battery-aa", chamfer: 1 })
    const sd = pocketFromCatalog(catalogItem("card-sd")!, "flat", { chamfer: 1 })
    expect(sd).toMatchObject({ shape: "rect", width: 24, length: 32, depth: 2.1, finger: "notch", chamfer: 1 })
    expect(pocketFromCatalog(catalogItem("card-microsd")!, "flat", { chamfer: 1 })).toMatchObject({ width: 11.1, length: 15.1, depth: 1.1, chamfer: 0.55 })
    const coin = pocketFromCatalog(catalogItem("coin-cr2032")!, "flat", { chamfer: 0.5 })
    expect(coin).toMatchObject({ shape: "circle", width: 20, depth: 3.2, finger: "notch", chamfer: 0.5 })
    const usb = pocketFromCatalog(catalogItem("usb-a-plug")!, "upright", { chamfer: 1 })
    expect(usb).toMatchObject({ shape: "rect", width: 12.1, length: 4.6, depth: 12 })
    expect(pocketFromCatalog(catalogItem("bit-hex-c63")!, "upright", { chamfer: 1 })).toMatchObject({ shape: "polygon", sides: 6, width: 6.35 })
  })
})

describe("pocket dimensions and clearance (slices of the real solid)", () => {
  it("circle: inradius = (14.5 + 0.25) / 2 = 7.375 along the depth; the 45° chamfer adds 0.5 halfway up it; bottom at 21 − 12.625", () => {
    const aa = { ...pocketFromCatalog(catalogItem("battery-aa")!, "upright", { chamfer: 1 }), x: -10, y: 0 }
    const p = { ...BASE, pocketItems: [item(aa)] }
    expect(binParamErrors(p)).toEqual([])
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const b = bin(p, res)
      expect(b.status()).toBe("NoError")
      expect(b.genus()).toBe(0)
      for (const z of [8.4, 14, 19.9]) expect(inradius(contourAround(b, z, -10, 0)!, -10, 0)).toBeCloseTo(7.375, 4)
      expect(inradius(contourAround(b, 20.5, -10, 0)!, -10, 0)).toBeCloseTo(7.875, 4)
      expect(contourAround(b, 21 - 12.625 - 0.01, -10, 0)).toBeNull()
      expect(contourAround(b, 21 - 12.625 + 0.01, -10, 0)).not.toBeNull()
    }
  })

  it("rectangle (SD card lying flat): 24.25 × 32.25 hole; hexagon (1/4\" bit): 6.6 across flats; rounded: 20.25 × 10.25", () => {
    const p = {
      ...BASE,
      pocketItems: [
        item({ id: "a", shape: "rect", width: 24, length: 32, depth: 3, chamfer: 0, x: -20, y: 0 }),
        item({ id: "b", shape: "polygon", sides: 6, width: 6.35, depth: 6, chamfer: 0, x: 5, y: 0 }),
        item({ id: "c", shape: "rounded", width: 20, length: 10, radius: 2, depth: 4, chamfer: 0, x: 25, y: 5 }),
      ],
    }
    expect(binParamErrors(p)).toEqual([])
    const b = bin(p)
    const rect = bbox(contourAround(b, 19.5, -20, 0)!)
    expect(rect.w).toBeCloseTo(24.25, 5)
    expect(rect.h).toBeCloseTo(32.25, 5)
    expect(inradius(contourAround(b, 18, 5, 0)!, 5, 0)).toBeCloseTo(6.6 / 2, 5)
    const rounded = contourAround(b, 19, 25, 5)!
    // Corner arcs are circumscribed (never inside the clearance).
    expect(inradius(rounded, 25, 5)).toBeCloseTo(10.25 / 2, 5)
  })
})

describe("minimum walls on real solids", () => {
  const cases: [string, ItemPose, Partial<PocketFill>][] = [
    ["battery-aa", "upright", {}],
    ["cell-18650", "flat", {}],
    ["coin-cr2032", "flat", {}],
    ["coin-cr2032", "flat", { finger: "scoop", fingerWidth: 10 }],
    ["battery-9v", "upright", { rotation: 90 }],
    ["card-microsd", "flat", {}],
    ["bit-hex-c63", "upright", { rotation: 30 }],
    ["socket-10-13", "upright", {}],
  ]
  for (const [id, pose, extra] of cases) {
    it(`${id} (${pose}${extra.finger ? `, ${extra.finger}` : ""}), auto fill at the minimum spacing 0.9: walls ≥ 0.9 between mouths and to the bin wall, and no more`, () => {
      const shape = pocketFromCatalog(catalogItem(id)!, pose, { chamfer: 0.5 })
      const depth = shape.depth!
      const p: BinParams = { ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 6, floorTop: 5.65 + depth, pocketFills: { c1: fill({ ...shape, ...extra, spacing: 0.9 }) } }
      const q = { ...p, layout: withIds(LEAF) }
      expect(binParamErrors(q)).toEqual([])
      const placed = binPockets(q)
      expect(placed.length).toBeGreaterThan(1)
      const b = bin(q, PREVIEW_RESOLUTION)
      expect(b.genus()).toBe(0)
      // eroding 0.449 per side keeps every wall (≥ 0.898)
      const z = pocketSurface(q) - 1e-4
      const n = own(b.slice(z)).toPolygons().length
      expect(n).toBe(placed.length + 1)
      expect(erodedContours(b, z, 0.449)).toBe(n)
      // battery-aa walls are 0.9..1.0, so eroding 0.5 per side opens them.
      if (id === "battery-aa") expect(erodedContours(b, z, 0.5)).toBeLessThan(n)
    })
  }

  it("validation refuses walls under 0.9 between pockets, to the wall, to a divider, a spacing under 0.9", () => {
    const close = { ...BASE, pocketItems: [item({ id: "a", x: -6 }), item({ id: "b", x: 6 })] }
    // Ø10 + 0.25, 1 mm chamfer: mouths Ø12.25, centres 12 apart
    expect(binParamErrors(close).map((m) => messageText(m)).join(" ")).toMatch(/bolsão livre 1 e o bolsão livre 2 ficam a 0 mm/)
    const ok = { ...BASE, pocketItems: [item({ id: "a", x: -7 }), item({ id: "b", x: 7 })] }
    expect(binParamErrors(ok)).toEqual([])
    const wall = { ...BASE, pocketItems: [item({ x: 34 })] }
    expect(binParamErrors(wall).map((m) => messageText(m)).join(" ")).toMatch(/parede da caixa/)
    const split = { ...BASE, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(BASE)), pocketItems: [item({ x: 0 })] }
    expect(binParamErrors(split).map((m) => messageText(m)).join(" ")).toMatch(/de uma divisória/)
    expect(binParamErrors({ ...BASE, pocketFills: { c1: fill({ spacing: 0.5 }) }, layout: withIds(LEAF) }).map((m) => messageText(m)).join(" ")).toMatch(/pelo menos a parede mínima/)
  })
})

describe("pockets stay out of the feet, the holes and the stacking zone", () => {
  it("bottom ≥ 4.75 + 0.9 = 5.65 (above the feet); over a magnet+screw hole ≥ 6 + 0.9 = 6.9, elsewhere 5.65 still", () => {
    const one: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorTop: 15, holes: "magnet+screw" }
    expect(binParamErrors({ ...one, pocketItems: [item({ depth: 15 - 5.65, chamfer: 0 })] })).toEqual([])
    expect(binParamErrors({ ...one, pocketItems: [item({ depth: 15 - 5.6, chamfer: 0 })] }).map((m) => messageText(m)).join(" ")).toMatch(/abaixo de z = 5,65 mm/)
    const over = (depth: number) => ({ ...one, pocketItems: [item({ x: 12, y: 12, depth, chamfer: 0, width: 6 })] })
    expect(binParamErrors(over(15 - 6.9))).toEqual([])
    expect(binParamErrors(over(15 - 6.8)).map((m) => messageText(m)).join(" ")).toMatch(/furo do pé \(até z = 6 mm\).*z ≥ 6,9 mm/)
    const plain = bin(one)
    const cut = bin(over(15 - 6.9))
    const removed = own(plain.subtract(cut))
    const bb = removed.boundingBox()
    expect(bb.min[2]).toBeCloseTo(6.9, 6)
    expect(bb.max[2]).toBeLessThanOrEqual(15 + 1e-9)
  })

  it("floor at the top (7N) with a lip: the mouths keep 0.9 from the lip's lower edge (inset 2.6 − 0.01 just above), nothing above the surface changes, a stacked bin still seats", () => {
    const one: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorTop: 21 }
    const square = (x: number) => ({ ...one, pocketItems: [item({ shape: "rect", width: 10, length: 10, clearance: 0, chamfer: 0, depth: 5, x })] })
    // Edge 20.75 − 2.59 = 18.16; centre ≤ 18.16 − 0.9 − 5 = 12.26.
    expect(binParamErrors(square(12.25))).toEqual([])
    expect(binParamErrors(square(12.28)).map((m) => messageText(m)).join(" ")).toMatch(/parede da caixa/)
    const plain = bin(one)
    const cut = bin(square(12.25))
    const removed = own(plain.subtract(cut))
    expect(removed.boundingBox().max[2]).toBeLessThanOrEqual(21 + 1e-9)
    expect(removed.boundingBox().min[2]).toBeCloseTo(16, 6)
    expect(seatedFootZOnBin(square(12.25))).toBeCloseTo(seatedFootZOnBin(one), 9)
    const top = own(cut.translate([0, 0, seatedFootZOnBin(one)]))
    expect(own(cut.intersect(top)).volume()).toBeLessThan(1e-6)
  })

  it("a tall item standing near the wall would hit the support chamfer / lip: refused; the auto fill keeps clear of it", () => {
    // chamfer narrows from inset 0.95 at 26.35 to 2.6 at 28
    const aa = pocketFromCatalog(catalogItem("battery-aa")!, "upright", { chamfer: 0.5 })
    // Mouth edge 31.9 + 7.875 within 40.8 − 0.9; item (r 7.375) past the lip's edge 41.75 − 2.6 = 39.15.
    const near = { ...BASE, pocketItems: [item({ ...aa, x: 31.9 })] }
    expect(binParamErrors(near).map((m) => messageText(m)).join(" ")).toMatch(/bate no chanfro de apoio, no lip/)
    const filled = { ...BASE, layout: withIds(LEAF), pocketFills: { c1: fill({ ...aa }) } }
    expect(binParamErrors(filled)).toEqual([])
    const b = bin(filled)
    for (const q of binPockets(filled)) {
      const it = own(own(pocketItemSolid(wasm, q, pocketSurface(filled), EXPORT_RESOLUTION)).translate([0, 0, 1e-4]))
      expect(own(b.intersect(it)).volume()).toBeLessThan(1e-6)
    }
  })

  it("lite floor and vase mode refuse pockets; the sliding lid needs the item's headroom", () => {
    expect(binParamErrors({ ...BASE, floorTop: 7, floorStyle: "lite", pocketItems: [item({ depth: 1 })] }).map((m) => messageText(m)).join(" ")).toMatch(/piso leve/)
    expect(binParamErrors({ ...BASE, vaseMode: true, pocketItems: [item()] }).map((m) => messageText(m)).join(" ")).toMatch(/modo vaso não suporta bolsões/)
    const lid = { ...BASE, slidingLid: true, pocketItems: [item({ itemHeight: 20 })] }
    // 28 − 0.8 − 1.9 = 25.3; item top 21 − 5 + 20 = 36
    expect(binParamErrors(lid).map((m) => messageText(m)).join(" ")).toMatch(/tampa deslizante passa em z = 25,3 mm/)
    expect(binParamErrors({ ...lid, pocketItems: [item({ itemHeight: 9 })] })).toEqual([])
  })

  it("an item above a stacked foot is a note, not an error", () => {
    const p = { ...BASE, pocketItems: [item({ itemHeight: 20 })] }
    expect(binParamErrors(p)).toEqual([])
    expect(binNotes(p).map((m) => messageText(m)).join(" ")).toMatch(/acima de onde desce o pé/)
  })
})

describe("catalog items fit their pockets", () => {
  // The probe is built from the item's source dimensions, not from the planned pocket shape, so a wrong catalog
  // projection moves the cavity but not the probe.
  type Nominal =
    | { kind: "cylinder"; d: number; h: number }
    | { kind: "box"; x: number; y: number; h: number }
    | { kind: "hex"; af: number; h: number }
    | { kind: "lying"; d: number; length: number }
  const ITEMS: [string, ItemPose, Nominal][] = [
    // IEC 60086-2 LR6 / Energizer E91
    ["battery-aa", "upright", { kind: "cylinder", d: 14.5, h: 50.5 }],
    // IEC 60086-2 6LR61 / Energizer 522
    ["battery-9v", "upright", { kind: "box", x: 26.5, y: 17.5, h: 48.5 }],
    // IEC 60086-2 CR2032 / Energizer
    ["coin-cr2032", "flat", { kind: "cylinder", d: 20, h: 3.2 }],
    // SD Association microSD (lying: thickness up)
    ["card-microsd", "flat", { kind: "box", x: 11.1, y: 15.1, h: 1.1 }],
    // SD Association SD (standing on its 24 × 2.1 edge)
    ["card-sd", "upright", { kind: "box", x: 24, y: 2.1, h: 32 }],
    // ISO 1173 table 3, form C 6.3
    ["bit-hex-c63", "upright", { kind: "hex", af: 6.35, h: 25 }],
    // ISO 2725-1 table 2 (drive 10, s = 13): d2 Ø20, l 32
    ["socket-10-13", "upright", { kind: "cylinder", d: 20, h: 32 }],
    // Samsung INR21700-50E, lying along the pocket's width
    ["cell-21700", "flat", { kind: "lying", d: 21.25, length: 70.8 }],
  ]
  function nominalItem(n: Nominal, bottom: number, rotation: number, g: number): Manifold {
    const { Manifold } = wasm
    const z0 = bottom + 1e-4
    return scoped((s) => {
      let m: Manifold
      if (n.kind === "cylinder") m = s.own(Manifold.cylinder(n.h, n.d / 2 + g, n.d / 2 + g, 360)).translate([0, 0, z0])
      else if (n.kind === "box") m = s.own(Manifold.cube([n.x + 2 * g, n.y + 2 * g, n.h], true)).translate([0, 0, z0 + n.h / 2])
      else if (n.kind === "hex") {
        // Manifold's 6-gon puts a vertex on +X: turn 30° for a flat there.
        const R = (n.af / 2 + g) / Math.cos(Math.PI / 6)
        m = s.own(s.own(Manifold.cylinder(n.h, R, R, 6)).rotate([0, 0, 30])).translate([0, 0, z0])
      } else {
        const r = n.d / 2 + g
        m = s.own(s.own(Manifold.cylinder(n.length + 2 * g, r, r, 360, true)).rotate([0, 90, 0])).translate([0, 0, z0 + r])
      }
      return s.keep(s.own(s.own(m).rotate([0, 0, rotation])))
    })
  }
  for (const [id, pose, nominal] of ITEMS) {
    it(`${id} ${pose}: the nominal item (source dimensions) seated in its pocket clears it (≈ 0); 0.02 past the clearance it collides`, () => {
      const c = catalogItem(id)!
      if (nominal.kind === "box") expect([c.x, c.h]).toEqual(pose === "upright" ? [nominal.x, nominal.h] : [nominal.x, nominal.y])
      else if (nominal.kind === "hex") expect([c.af, c.h]).toEqual([nominal.af, nominal.h])
      else expect(c.d).toBe(nominal.d)
      const shape = pocketFromCatalog(c, pose, { chamfer: 0.5 })
      const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 8, floorTop: 5.65 + shape.depth! + 1, pocketItems: [item({ ...shape, id: "a", x: 0, y: 0, rotation: 20 })] }
      expect(binParamErrors(p)).toEqual([])
      const bottom = pocketSurface(p) - shape.depth!
      for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
        const b = bin(p, res)
        const hit = (g: number) => own(b.intersect(own(nominalItem(nominal, bottom, 20, g)))).volume()
        // Clearance 0.25: 0.125 per side.
        expect(hit(0), `${res.arcStepDeg}°`).toBeLessThan(1e-6)
        expect(hit(0.125 - 0.02), `${res.arcStepDeg}°`).toBeLessThan(1e-6)
        expect(hit(0.125 + 0.02), `${res.arcStepDeg}°`).toBeGreaterThan(1e-3)
      }
    })
  }
})

describe("tray: rounded floor in every compartment", () => {
  // Tray radius 2. Cavity 41.5 − 2 × 0.95 = 39.6; at h above the floor the air is
  // inset by r − √(r² − (r − h)²).
  const tray: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorFillet: 2 }
  it("the fillet profile: inset r − √(r² − (r − h)²) from each wall, none above r", () => {
    expect(binParamErrors(tray)).toEqual([])
    const b = bin(tray)
    expect(b.genus()).toBe(0)
    for (const h of [0.2, 0.6, 1, 1.5, 1.9]) {
      const inset = 2 - Math.sqrt(4 - (2 - h) ** 2)
      const box = bbox(contourAround(b, 7 + h, 0, 0)!)
      expect(box.w).toBeCloseTo(39.6 - 2 * inset, 1)
      expect(Math.abs(box.w - (39.6 - 2 * inset))).toBeLessThan(0.01)
    }
    expect(bbox(contourAround(b, 9.5, 0, 0)!).w).toBeCloseTo(39.6, 4)
  })

  function cornerSeam(b: Manifold, top: number, x: number, y: number, sx: number, sy: number) {
    const lower = own(b.slice(top - 0.05))
    const upper = own(b.slice(top + 0.05))
    const corner = own(own(wasm.CrossSection.square([5, 5], true)).translate([x + 2.5 * sx, y + 2.5 * sy]))
    return own(own(lower.subtract(upper)).intersect(corner)).area()
  }

  it.each([2, 2.8, 3, 4, 5, 8])("joins the R2.8 outer wall at floor radius %s without a ledge", (floorFillet) => {
    const b = bin({ ...tray, floorFillet })
    // Spec: 41.5 / 2 − 0.95 = 19.8
    expect(cornerSeam(b, 7 + floorFillet, 19.8, 19.8, -1, -1)).toBeLessThan(0.025)
  })

  function expectFastTray(b: Manifold) {
    expect(b.status()).toBe("NoError")
    expect(b.genus()).toBe(0)
    expect(cleanPath(toMeshData(b), b.volume())).toBe("fast")
    const { mesh, warning } = exportMesh(b, wasm, "operations")
    expect(warning).toBeUndefined()
    expect(isClosedManifold(mesh)).toBe(true)
    expect(zeroAreaCount(mesh)).toBe(0)
  }

  it.each(["quarter", "off", "full"] as const)("joins the divider corners in %s mode and exports on the fast weld path", (dividerFilletMode) => {
    const p = { ...tray, cellsX: 2, dividerFilletMode }
    const layout = splitEqual(withIds(LEAF), [], "x", 2, cavityContext(p))
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const b = bin({ ...p, layout }, res)
      const tolerance = res === PREVIEW_RESOLUTION ? 0.05 : 0.025
      for (const y of [-19.8, 19.8]) {
        expect(cornerSeam(b, 9, 0.6, y, 1, -Math.sign(y))).toBeLessThan(tolerance)
        expect(cornerSeam(b, 9, -0.6, y, -1, -Math.sign(y))).toBeLessThan(tolerance)
      }
      for (let z = 7.05; z < 9.1; z += 0.1) {
        const lower = own(b.slice(z))
        const upper = own(b.slice(z + 0.1))
        expect(own(upper.subtract(lower)).area()).toBeLessThan(1e-3)
      }
      expectFastTray(b)
    }
  })

  it("joins all four walls of asymmetric compartments, with mixed outer and divider corner radii", () => {
    const p: BinParams = { ...tray, cellsX: 2, floorFillet: 5, dividerFilletMode: "quarter" }
    const b = bin({ ...p, layout: splitLeaf(withIds(LEAF), [], "x", 10, cavityContext(p)) })
    for (const [x, sx, radius, insideX] of [[-40.8, 1, 2.8, -20], [9.4, -1, 0.7, -20], [10.6, 1, 0.7, 25], [40.8, -1, 2.8, 25]]) {
      for (const [y, sy] of [[-19.8, 1], [19.8, -1]]) {
        expect(cornerSeam(b, 12, x, y, sx, sy)).toBeLessThan(0.025)
        for (const h of [0.2, 2.5, 4.8]) {
          const inset = 5 - Math.sqrt(25 - (5 - h) ** 2)
          const arc = Math.max(0, radius - inset)
          const distance = Math.SQRT2 * (inset + arc) - arc
          expect(Math.abs(inradius(contourAround(b, 7 + h, insideX, 0)!, x, y) - distance)).toBeLessThan(0.012)
        }
      }
    }
  })

  it("clips the lower air slices when a rounded corner would cross the opposite wall", () => {
    const p: BinParams = { ...tray, cellsX: 2, floorFillet: 2.4, dividerFilletMode: "full" }
    // Left compartment [-40.8, -35.8]: 0.2 mm of air at the floor, narrower than the residual 2.8 − 2.4 = 0.4 corner radius.
    const b = bin({ ...p, layout: splitLeaf(withIds(LEAF), [], "x", -35.2, cavityContext(p)) })
    const air = bbox(contourAround(b, 7.001, -38.3, 0)!)
    expect(air.w).toBeGreaterThan(0.2)
    expect(air.w).toBeLessThan(0.35)
    expect(cornerSeam(b, 9.4, -40.8, 19.8, 1, -1)).toBeLessThan(0.025)
    expectFastTray(b)
  })

  it("does not restore a vertical junction that a deep wall notch removes", () => {
    const p: BinParams = { ...tray, cellsX: 2, lip: false, dividerFilletMode: "full" }
    const layout = splitLeaf(withIds(LEAF), [], "x", 10, cavityContext(p))
    const front = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 10, widthUnit: "mm" as const, depth: 0.98, offset: 10 }
    const b = bin({ ...p, layout, wallCutouts: { ...p.wallCutouts, front } })
    expect(cornerSeam(b, 9, 10.6, -19.8, 1, 1)).toBeLessThan(0.025)
    expect(cornerSeam(b, 9, 9.4, -19.8, -1, 1)).toBeLessThan(0.025)
    expectFastTray(b)
  })

  it("keeps a removable plate seated and clear of the tray and its rail fillets", () => {
    const p = { ...tray, cellsX: 2, railFilletMode: "full" as const }
    const ctx = cavityContext(p)
    const layout = splitLeaf(withIds(LEAF), [], "x", 10, ctx)
    const [wall] = walls(layout, ctx)
    const [body, plate] = buildBinParts(wasm, withWallMode({ ...p, layout }, wall.id, true), EXPORT_RESOLUTION)
    own(body.solid)
    own(plate.solid)
    expect(own(body.solid.intersect(plate.solid)).volume()).toBeLessThan(1e-6)
    expectFastTray(body.solid)
  })

  it("keeps the sliding lid clear with a tray and fixed dividers", () => {
    const p = { ...tray, cellsX: 2, slidingLid: true }
    const lidded = { ...p, layout: splitLeaf(withIds(LEAF), [], "x", 10, cavityContext(p)) }
    const lid = own(buildSlidingLid(wasm, lidded, EXPORT_RESOLUTION)!)
    const b = bin(lidded)
    expect(own(b.intersect(lid)).volume()).toBeLessThan(1e-6)
    expectFastTray(b)
  })

  it("joins every mode at larger floor radii", { tags: ["deep"] }, () => {
    const p = { ...tray, cellsX: 2, dividerFilletRadius: 2 }
    const layout = splitLeaf(withIds(LEAF), [], "x", 10, cavityContext(p))
    for (const dividerFilletMode of ["off", "quarter", "half", "full", "custom"] as const) {
      for (const floorFillet of [2, 3, 5, 8]) {
        scoped((s) => {
          const b = s.own(buildBin(wasm, { ...p, layout, dividerFilletMode, floorFillet }, EXPORT_RESOLUTION))
          const z = 7 + floorFillet
          expect(cornerSeam(b, z, 10.6, 19.8, 1, -1)).toBeLessThan(0.025)
          expect(cornerSeam(b, z, 40.8, 19.8, -1, -1)).toBeLessThan(0.025)
          expectFastTray(b)
        })
      }
    }
  })

  it("refused when it does not fit a compartment, with the lite floor or a solid bin", () => {
    expect(binParamErrors({ ...tray, floorFillet: 20 }).map((m) => messageText(m)).join(" ")).toMatch(/não cabe no compartimento 1/)
    expect(binParamErrors({ ...tray, floorStyle: "lite" }).map((m) => messageText(m)).join(" ")).toMatch(/piso leve/)
    expect(binParamErrors({ ...tray, solid: true }).map((m) => messageText(m)).join(" ")).toMatch(/caixa sólida/)
  })

  it("a pocket under the fillet stays open to the top (the fillet is cut above it)", () => {
    // Ø12 + 0.25 at x = 12.6: edge at 18.725, inside the fillet band 17.8 … 19.8.
    const p = { ...tray, floorTop: 12, pocketItems: [item({ x: 12.6, y: 0, width: 12, depth: 5, chamfer: 0 })] }
    expect(binParamErrors(p)).toEqual([])
    const b = bin(p)
    expect(b.genus()).toBe(0)
    for (const z of [8, 11.5, 12.1, 12.5, 13.8]) expect(contourAround(b, z, 18.6, 0)).not.toBeNull()
    // at 12.1 the air reaches 19.8 − (2 − √(4 − 1.9²)) = 18.42
    const plain = bin({ ...p, pocketItems: [] })
    expect(contourAround(plain, 12.1, 18.6, 0)).toBeNull()
  })
})

describe("construction, export and the editor", () => {
  it("one template per shape gives the same solid as each pocket cut on its own (step by step)", () => {
    const p: BinParams = { ...BASE, layout: withIds(LEAF), pocketFills: { c1: fill({ shape: "polygon", width: 8, depth: 6, finger: "notch", fingerWidth: 5, rotation: 15 }) } }
    const placed = binPockets(p)
    expect(placed.length).toBeGreaterThan(4)
    const res = PREVIEW_RESOLUTION
    const fast = bin(p, res)
    let slow = bin({ ...p, pocketFills: {} }, res)
    for (const q of placed) {
      const cut = own(pocketCutters(wasm, [q], pocketSurface(p), res)!)
      slow = own(slow.subtract(cut))
    }
    const diff = own(own(fast.subtract(slow)).add(own(slow.subtract(fast))))
    expect(diff.volume()).toBeLessThan(1e-6)
    expect(fast.genus()).toBe(slow.genus())
  })

  it("export topology: a 4×3 with 48 battery pockets, notches, a scoop pocket, a hexagon and a tray fillet is closed and welded", () => {
    const aaa = pocketFromCatalog(catalogItem("battery-aaa")!, "upright", { chamfer: 0.5 })
    const ctx: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6 }
    const layout = splitEqual(withIds(LEAF), [], "x", 2, cavityContext(ctx))
    const [c1, c2] = compartments(withIds(layout), cavityContext(ctx)).map((c) => c.id)
    const p: BinParams = {
      ...ctx,
      layout,
      floorTop: 5.65 + aaa.depth!,
      holes: "magnet",
      floorFillet: 1,
      pocketFills: { [c1]: fill({ ...aaa, finger: "notch", fingerWidth: 6, spacing: 1.2 }) },
      pocketItems: [item({ id: "s", x: 0, y: 0, depth: 4, finger: "scoop", fingerWidth: 8 }), item({ id: "h", shape: "polygon", width: 6.35, depth: 5, x: 0, y: 0 })],
    }
    void c2
    const q = { ...p, pocketItems: [{ ...p.pocketItems[0], x: 42, y: -30 }, { ...p.pocketItems[1], x: 42, y: 30 }] }
    expect(binParamErrors(q)).toEqual([])
    expect(binPockets(q).length).toBeGreaterThanOrEqual(40)
    const b = bin(q)
    expect(b.status()).toBe("NoError")
    expect(b.genus()).toBe(0)
    const { mesh, warning } = exportMesh(b, wasm, "operations")
    expect(warning).toBeUndefined()
    expect(isClosedManifold(mesh)).toBe(true)
    expect(zeroAreaCount(mesh)).toBe(0)
  })

  it("removing a compartment drops its grid fill in the same change", () => {
    const layout = splitEqual(withIds(LEAF), [], "x", 2, cavityContext(BASE))
    const [a, b] = compartments(withIds(layout), cavityContext(BASE)).map((c) => c.id)
    const p = { ...BASE, layout, pocketFills: { [a]: fill(), [b]: fill() } }
    expect(pruneCompartmentOverrides(p)).toBe(p)
    const merged = pruneCompartmentOverrides({ ...p, layout: withIds(LEAF) })
    expect(Object.keys(merged.pocketFills)).toEqual([a])
  })
})

describe("pockets against the engraving, grid counts, sliding lids and removable rails", () => {
  const gap = (a: Vec2[], b: Vec2[]) => {
    let d = Infinity
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) d = Math.min(d, segmentDistance(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]))
    return d
  }

  it("a pocket over the bottom engraving keeps 0.9 above it: 14 floor, an 8-deep \"I\", an 8-deep pocket over it is refused (it made a through-hole)", () => {
    const one: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorTop: 14, textFree: "I", textDepth: 8, textSize: 5 }
    const over = (depth: number) => ({ ...one, pocketItems: [item({ depth, chamfer: 0 })] })
    expect(binParamErrors(over(8)).map((m) => messageText(m)).join(" ")).toMatch(/texto gravado no fundo \(até z = 8 mm\).*z ≥ 8,9 mm/)
    expect(binParamErrors(over(14 - 8.9))).toEqual([])
    const b = bin(over(14 - 8.9))
    expect(b.genus()).toBe(0)
    expect(binParamErrors({ ...one, pocketItems: [item({ depth: 14 - 5.65, chamfer: 0, width: 4, x: 14, y: 14 })] })).toEqual([])
  })

  it("an impossible grid count is refused in constant time, without placing anything (130 000 × 1 on a 1×1)", () => {
    const one: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorTop: 15, layout: withIds(LEAF) }
    // Counts reads of fill.shape instead of a clock: each placed pocket reads it once. Distinct depths keep the memoized
    // plans apart.
    const run = (countX: number, countY: number, depth: number) => {
      let reads = 0
      const f = new Proxy(fill({ countX, countY, depth }), { get: (t, k, r) => (k === "shape" && reads++, Reflect.get(t, k, r)) })
      const p = { ...one, pocketFills: { c1: f } }
      return { errors: binParamErrors(p), placed: binPockets(p), reads: () => reads }
    }
    const single = run(1, 1, 4.01)
    const four = run(2, 2, 4.02)
    expect([single.errors, four.errors]).toEqual([[], []])
    expect([single.placed.length, four.placed.length]).toEqual([1, 4])
    expect(four.reads() - single.reads()).toBeGreaterThanOrEqual(3)
    // the wording may change
    const huge = run(130000, 1, 4.03)
    expect(huge.errors.map((m) => messageText(m)).join(" ")).toMatch(/2 × 2[^]*130000 × 1/)
    expect(huge.placed).toEqual([])
    const larger = run(1300000, 1, 4.04)
    expect(larger.errors.map((m) => messageText(m)).join(" ")).toMatch(/2 × 2[^]*1300000 × 1/)
    expect(larger.reads()).toBe(huge.reads())
    expect(huge.reads()).toBeLessThan(single.reads())
    expect(binPockets({ ...one, pocketFills: { c1: fill({ width: 1e-6, clearance: 0, chamfer: 0, spacing: 0 }) } }).length).toBeLessThanOrEqual(2000)
  })

  it("an item under a sliding lid clears its guides (rail face 3.0086 with a 4 mm lid, from 34.14 up)", () => {
    // lid 37.2 to 41.2; rails from 37.2 − 1 − (3.0086 − 0.95) = 34.14, 45° to the rail face
    const one: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 6, floorTop: 14, slidingLid: true, slidingLidThickness: 4 }
    const at = (x: number) => ({ ...one, pocketItems: [item({ shape: "rect", width: 10, length: 10, clearance: 0, chamfer: 0, depth: 5, itemHeight: 28, x })] })
    // Mouth edge 18.5 within 19.8 − 0.9; the item (top 37) past 20.75 − 3.0086 = 17.74.
    expect(binParamErrors(at(13.5)).map((m) => messageText(m)).join(" ")).toMatch(/guias da tampa deslizante/)
    expect(binParamErrors(at(12.5))).toEqual([])
    const p = at(12.5)
    const b = bin(p)
    const [q] = binPockets(p)
    expect(own(b.intersect(own(own(pocketItemSolid(wasm, q, 14, EXPORT_RESOLUTION)).translate([0, 0, 1e-4])))).volume()).toBeLessThan(1e-6)
    const bad = at(13.5)
    const [r] = binPockets(bad)
    expect(own(b.intersect(own(pocketItemSolid(wasm, r, 14, EXPORT_RESOLUTION)))).volume()).toBeGreaterThan(1e-3)
  })

  it("the rails and stops of removable dividers are keep-outs too", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorTop: 12 }
    const split = { ...base, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(base)) }
    const [w] = walls(withIds(split.layout), cavityContext(split))
    const p = withWallMode(split, w.id, true)
    // Rail at x −1.95 … −0.75 near the ends (y ±15.95 … 20.275); y −16 is clear of the rail-root fillet (1.4 from the wall).
    const pocket = (x: number) => ({ ...p, pocketItems: [item({ shape: "rect", width: 2, length: 2, clearance: 0, chamfer: 0, depth: 3, x, y: -16 })] })
    expect(binParamErrors(pocket(-1.95 - 0.7 - 1)).map((m) => messageText(m)).join(" ")).toMatch(/trilho de divisória removível/)
    expect(binParamErrors(pocket(-1.95 - 0.95 - 1))).toEqual([])
  })

  it("degenerate cores: a 10×10 R5 rounded pocket is a circle (no false clash with a divider 20 mm off); normalizeCore", () => {
    const split = { ...BASE, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(BASE)) }
    expect(binParamErrors({ ...split, pocketItems: [item({ shape: "rounded", width: 10, length: 10, radius: 5, x: -20 })] })).toEqual([])
    expect(normalizeCore([[0, 0], [0, 0], [0, 0], [0, 0]])).toEqual([[0, 0]])
    expect(normalizeCore([[-1, 0], [1, 0], [1, 0], [-1, 0]])).toHaveLength(2)
    expect(normalizeCore([[0, 0], [1, 0], [1, 1], [0, 1]])).toHaveLength(4)
  })

  it("a corner pocket keeps ≥ 0.9 to the faceted cavity at both resolutions (the area shrinks by the corner arcs' sagitta)", () => {
    const one: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, floorTop: 12 }
    // No slack from its own facets.
    const shape = shapeOf(item({ shape: "rect", width: 8, length: 8, clearance: 0, chamfer: 0, depth: 3 }))
    const at = (t: number) => ({ ...one, pocketItems: [item({ ...shape, x: -t, y: -t })] })
    let lo = 0
    let hi = 20
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (binParamErrors(at(mid)).length) hi = mid
      else lo = mid
    }
    const spot: [number, number] = [-lo, -lo]
    const p = at(lo)
    expect(binParamErrors(p)).toEqual([])
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const b = bin(p, res)
      const pocket = contourAround(b, 12 - 0.01, spot[0], spot[1])!
      const cavity = contourAround(b, 12 + 0.01, 0, 0)!
      expect(gap(pocket, cavity)).toBeGreaterThanOrEqual(0.9 - 1e-4)
    }
  })

  it("a new free pocket lands on the first free spot (valid), even in a filled bin", () => {
    const aa = pocketFromCatalog(catalogItem("battery-aaa")!, "upright", { chamfer: 0.5 })
    const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 6, floorTop: 17, layout: withIds(LEAF), pocketFills: { c1: fill({ ...aa, countX: 3, countY: 2, alignX: "start" }) } }
    const shape = shapeOf(item({ width: 8, depth: 3 }))
    const spot = freePocketSpot(p, shape)!
    expect(spot).not.toBeNull()
    expect(binParamErrors({ ...p, pocketItems: [item({ ...shape, x: spot[0], y: spot[1] })] })).toEqual([])
  })

  it("catalog corrections: SIM 2FF 25.1 × 15.1 and 3FF 15.1 × 12.1 (ETSI figs 4.1/4.2); USB-A 12.10 × 4.60 (USB 2.0 fig 6-9); ID-1 personalized 85.90 × 54.18 (ISO/IEC 7810); bits from ISO 1173 tables 3 and 5", () => {
    expect(catalogItem("card-sim-2ff")).toMatchObject({ x: 15.1, h: 25.1 })
    expect(catalogItem("card-sim-3ff")).toMatchObject({ x: 12.1, h: 15.1 })
    expect(catalogItem("usb-a-plug")).toMatchObject({ x: 12.1, y: 4.6, uprightDepth: 12 })
    expect(catalogItem("usb-a-plug")!.source.note).toMatch(/predefinição/)
    expect(catalogItem("card-id1")).toMatchObject({ x: 54.03, h: 85.72 })
    expect(catalogItem("card-id1-personalized")).toMatchObject({ x: 54.18, h: 85.9 })
    expect(catalogItem("bit-hex-c63")!.source.ref).toMatch(/ISO 1173:2001, tabela 3.*05056510001/)
    expect(catalogItem("bit-hex-e63")!.source.ref).toMatch(/ISO 1173:2001, tabela 5.*05059810001/)
  })

  it("the loader refuses a null entry and a URL without a host, with clear messages", () => {
    const raw = JSON.parse(readFileSync(new URL("./pocketCatalog.json", import.meta.url), "utf8")) as { items: unknown[] }
    const nul = structuredClone(raw)
    nul.items[0] = null
    expect(() => decodeCatalog(nul)).toThrow(/não é um objeto/)
    const bare = structuredClone(raw) as { items: CatalogItem[] }
    bare.items[0].source.url = "https://"
    expect(() => decodeCatalog(bare)).toThrow(/https válido/)
    expect(catalogItemErrors({ ...bare.items[1], source: { ...bare.items[1].source, url: "https://example.org/x.pdf" } })).toEqual([])
  })
})

describe("pocket messages", () => {
  it("shape errors name the pocket being edited, a fill or a free pocket", () => {
    const bad = { ...DEFAULT_POCKET_ITEM, clearance: -1 }
    expect(shapeErrors(bad).map((m) => messageText(m))).toEqual(["A folga do bolsão não pode ser negativa."])
    expect(shapeErrors(bad, { kind: "fill", compartment: "2" }).map((m) => messageText(m))).toEqual(["A folga do bolsão do compartimento 2 não pode ser negativa."])
    expect(shapeErrors(bad, { kind: "item", number: 3 }).map((m) => messageText(m, "en"))).toEqual(["The clearance of free pocket 3 can't be negative."])
  })

  it("placed issues name each pocket, the holes and the keep-outs", () => {
    const area = { hx: 20, hy: 20, radius: 0 }
    const placed = (index: number, x: number) => ({ shape: shapeOf(DEFAULT_POCKET_ITEM), x, y: 0, rotation: 0, source: { kind: "item" as const, id: `p${index}`, index } })
    const ctx = { surface: 20, area, minBottom: 0, keepOut: [], holes: [{ part: { core: [[0, 0]] as [number, number][], r: 3 }, top: 18, kind: "thumbscrew" as const }], lidBottom: null, itemArea: () => area }
    const issues = placedIssues([placed(0, 0), placed(1, 0)], ctx)
    expect(issues.map((x) => messageText(x.message))).toEqual([
      "O bolsão livre 1 passa sobre o furo do thumbscrew (até z = 18 mm): o fundo precisa ficar em z ≥ 18,9 mm.",
      "O bolsão livre 1 e o bolsão livre 2 ficam a 0 mm um do outro (mínimo 0,9 mm).",
      "O bolsão livre 2 passa sobre o furo do thumbscrew (até z = 18 mm): o fundo precisa ficar em z ≥ 18,9 mm.",
    ])
    expect(messageText(issues[1].message, "en")).toBe("Free pocket 1 and free pocket 2 are 0 mm apart (minimum 0,9 mm).")
  })

  it("every catalog group, item and pose has a label in both languages", () => {
    for (const locale of ["pt-BR", "en"] as const) {
      for (const g of CATALOG_GROUPS) expect(messageText({ key: catalogGroupLabel(g) }, locale)).not.toMatch(/^gridfinity\./)
      for (const it of CATALOG.items) expect(messageText({ key: catalogItemLabel(it.id) }, locale)).not.toMatch(/^gridfinity\./)
    }
    expect(CATALOG.items.map((it) => messageText({ key: catalogItemLabel(it.id) }))).toEqual(CATALOG.items.map((it) => it.name))
    expect(messageText({ key: catalogGroupLabel("Cartões") }, "en")).toBe("Cards")
    expect(messageText({ key: POSE_LABELS.flat })).toBe("Deitado")
    expect(messageText({ key: POSE_LABELS.flat }, "en")).toBe("Flat")
  })
})
