import { unzipSync } from "fflate"
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold, signedVolume } from "@/shared/geometry/mesh"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_BOARD, type BoardParams, type OpenGridPart } from "../core/params"
import { buildAndEncodeExport, buildLayout, buildPieceMesh, loadLabelFont } from "./build"
import { failureMessages } from "./failure"

let wasm: ManifoldToplevel

beforeAll(async () => {
  ;[wasm] = await Promise.all([loadKernel(), loadLabelFont()])
})

describe("3MF export", () => {
  it("round-trips one named, closed board flat on z = 0", () => {
    const part: BoardParams = { ...DEFAULT_BOARD, variant: "lite", columns: 3, rows: 2, screws: "cantos" }
    const { file, triangles, warning } = buildAndEncodeExport(wasm, { part, bed: [260, 260] })
    expect(warning).toBeUndefined()
    expect(file.filename).toBe("opengrid-lite-3x2.3mf")
    expect(file.mime).toBe("model/3mf")
    const pkg = readThreeMf(file.data)
    expect(pkg.objects.map((o) => o.name)).toEqual(["Placa openGrid Lite 3×2"])
    expect(pkg.items).toHaveLength(1)
    const [item] = pkg.items
    expect(item.mesh.indices.length / 3).toBe(triangles)
    expect(isClosedManifold(item.mesh)).toBe(true)
    const b = placedBounds(item.mesh, item.transform)
    // 3 × 28 by 2 × 28 by 4 (Lite), centred.
    expect(b.min[2]).toBeCloseTo(0, 5)
    expect(b.max[2]).toBeCloseTo(4, 5)
    expect(b.max[0] - b.min[0]).toBeCloseTo(84, 4)
    expect(b.max[1] - b.min[1]).toBeCloseTo(56, 4)
    expect(b.min[0]).toBeCloseTo(-42, 4)
  })

  it("turns a board that only fits the bed turned 90°", () => {
    const part: BoardParams = { ...DEFAULT_BOARD, columns: 8, rows: 3 }
    const pkg = readThreeMf(buildAndEncodeExport(wasm, { part, bed: [100, 250] }).file.data)
    const b = placedBounds(pkg.items[0].mesh, pkg.items[0].transform)
    // 224 × 84 drawn, 84 × 224 turned.
    expect(b.max[0] - b.min[0]).toBeCloseTo(84, 4)
    expect(b.max[1] - b.min[1]).toBeCloseTo(224, 4)
  })

  it("centres and rotates a trimmed board when automatic division needs no cut", () => {
    const offCells = Array.from({ length: 12 }, (_, i): [number, number] => [i % 4, Math.floor(i / 4)])
    const part: BoardParams = { ...DEFAULT_BOARD, columns: 12, rows: 3, offCells, autoSplit: true }
    const { items } = placedItems(part, [100, 250])
    expect(items).toHaveLength(1)
    expectLaidOut(items, [100, 250])
    expect(items[0].box.min[0]).toBeCloseTo(-42, 4)
    expect(items[0].box.min[1]).toBeCloseTo(-112, 4)
  })

  it("refuses a geometrically invalid board, yet exports an oversized valid board", () => {
    const refusal = (() => {
      try {
        buildAndEncodeExport(wasm, { part: { ...DEFAULT_BOARD, columns: 0 }, bed: [260, 260] })
      } catch (err) {
        return failureMessages(err)
      }
    })()
    expect(refusal?.map((m) => messageText(m))).toEqual(["Colunas: use um número inteiro de 1 a 20."])
    expect(refusal?.map((m) => messageText(m, "en"))).toEqual(["Columns: use a whole number from 1 to 20."])
    const oversized = buildAndEncodeExport(wasm, { part: { ...DEFAULT_BOARD, columns: 10 }, bed: [260, 260] })
    expect(oversized.file.filename).toBe("opengrid-full-10x4.3mf")
    expect(readThreeMf(oversized.file.data).items).toHaveLength(1)
  })

  it("exports an irregular board closed, flat on z = 0 and centred on its active footprint", () => {
    const part: BoardParams = {
      ...DEFAULT_BOARD,
      columns: 3,
      rows: 2,
      offCells: [
        [2, 0],
        [2, 1],
      ],
    }
    const { file, warning } = buildAndEncodeExport(wasm, { part, bed: [260, 260] })
    expect(warning).toBeUndefined()
    const pkg = readThreeMf(file.data)
    const [item] = pkg.items
    expect(isClosedManifold(item.mesh)).toBe(true)
    const b = placedBounds(item.mesh, item.transform)
    expect(b.min[2]).toBeCloseTo(0, 5)
    expect(b.max[2]).toBeCloseTo(6.8, 5)
    expect(b.min[0]).toBeCloseTo(-28, 4)
    expect(b.max[0]).toBeCloseTo(28, 4)
    expect(b.min[1]).toBeCloseTo(-28, 4)
    expect(b.max[1]).toBeCloseTo(28, 4)
  })
})

describe("preview mesh", () => {
  it("is the coarse closed board", () => {
    const preview = buildLayout(wasm, { ...DEFAULT_BOARD, screws: "todos" }, "preview").meshes[0]
    const exported = buildLayout(wasm, { ...DEFAULT_BOARD, screws: "todos" }, "export").meshes[0]
    expect(isClosedManifold(preview.mesh)).toBe(true)
    expect(preview.triangles).toBeLessThan(exported.triangles)
    // Coarser circles leave a little more material; openings are exact at both qualities.
    const ratio = signedVolume(preview.mesh) / signedVolume(exported.mesh)
    expect(ratio).toBeGreaterThan(1)
    expect(ratio).toBeLessThan(1.002)
  })
})

type Box = { min: number[]; max: number[] }

function placedItems(part: OpenGridPart, bed: [number, number] = [260, 260]) {
  const { file, triangles, warning } = buildAndEncodeExport(wasm, { part, bed })
  expect(warning).toBeUndefined()
  const pkg = readThreeMf(file.data)
  const items = pkg.items.map((item) => ({ name: item.name, mesh: item.mesh, box: placedBounds(item.mesh, item.transform) as Box }))
  expect(items.reduce((n, i) => n + i.mesh.indices.length / 3, 0)).toBe(triangles)
  return { file, items }
}

/** Every item closed, flat on z = 0, inside the bed centred on the origin, and no two footprints touching. */
function expectLaidOut(items: { mesh: Parameters<typeof isClosedManifold>[0]; box: Box }[], bed: [number, number]) {
  for (const { mesh, box } of items) {
    expect(isClosedManifold(mesh)).toBe(true)
    expect(box.min[2]).toBeCloseTo(0, 5)
    expect(box.min[0]).toBeGreaterThanOrEqual(-bed[0] / 2)
    expect(box.max[0]).toBeLessThanOrEqual(bed[0] / 2)
    expect(box.min[1]).toBeGreaterThanOrEqual(-bed[1] / 2)
    expect(box.max[1]).toBeLessThanOrEqual(bed[1] / 2)
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const [a, b] = [items[i].box, items[j].box]
      const apart = a.max[0] < b.min[0] || b.max[0] < a.min[0] || a.max[1] < b.min[1] || b.max[1] < a.min[1]
      expect(apart).toBe(true)
    }
  }
}

describe("fit-test kit export", () => {
  it("holds two 2 × 1 boards, four labeled calibration snaps and one peg, named, closed, flat and apart on the default bed", () => {
    const { file, items } = placedItems({ kind: "kit", variant: "full", pegOffset: 0 })
    expect(file.filename).toBe("opengrid-teste-encaixe-full.3mf")
    expect(items.map((i) => i.name)).toEqual([
      "Placa openGrid Full 2×1 A",
      "Placa openGrid Full 2×1 B",
      "Snap openGrid Full 0,10 mm",
      "Snap openGrid Full 0,06 mm",
      "Snap openGrid Full 0,04 mm",
      "Snap openGrid Full 0,02 mm",
      "Pino de borda openGrid",
    ])
    expectLaidOut(items, [260, 260])
    const size = (b: Box) => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]].map((v) => Number(v.toFixed(4)))
    expect(size(items[0].box)).toEqual([56, 28, 6.8])
    expect(size(items[1].box)).toEqual([56, 28, 6.8])
    for (let i = 2; i <= 5; i++) expect(size(items[i].box)).toEqual([25.6, 25.6, 6.8])
    expect(size(items[6].box)[0]).toBe(5)
    expect(size(items[6].box)[2]).toBe(2.2)
  })

  it("uses the variant and the peg fit setting", () => {
    const { items } = placedItems({ kind: "kit", variant: "lite", pegOffset: -0.1 })
    expect(items[0].box.max[2]).toBeCloseTo(4, 5)
    expect(items[2].box.max[2]).toBeCloseTo(3.4, 5)
    expect(items[6].box.max[0] - items[6].box.min[0]).toBeCloseTo(4.8, 3)
  })

  it("is turned 90° on a bed that only takes it turned", () => {
    // 56 + 5 + 56.2 + 5 + 5 = 127.2 wide, 28 + 5 + 28 = 61 deep.
    const { items } = placedItems({ kind: "kit", variant: "full", pegOffset: 0 }, [70, 140])
    expectLaidOut(items, [70, 140])
    expect(items[0].box.max[1] - items[0].box.min[1]).toBeCloseTo(56, 4)
  })

  it("exports only the enabled kit groups (e.g. snaps only, or peg only)", () => {
    const snapsOnly = placedItems({ kind: "kit", variant: "full", pegOffset: 0, boards: false, snaps: true, peg: false })
    expect(snapsOnly.items.map((i) => i.name)).toEqual([
      "Snap openGrid Full 0,10 mm",
      "Snap openGrid Full 0,06 mm",
      "Snap openGrid Full 0,04 mm",
      "Snap openGrid Full 0,02 mm",
    ])
    expectLaidOut(snapsOnly.items, [60, 60])

    const pegOnly = placedItems({ kind: "kit", variant: "full", pegOffset: 0, boards: false, snaps: false, peg: true })
    expect(pegOnly.items.map((i) => i.name)).toEqual(["Pino de borda openGrid"])
    expectLaidOut(pegOnly.items, [20, 20])
  })
})

describe("peg batch export", () => {
  it("lays out the count without overlap, six to a row", () => {
    const { file, items } = placedItems({ kind: "peg", count: 8, offset: 0 })
    expect(file.filename).toBe("opengrid-pinos-8.3mf")
    expect(items).toHaveLength(8)
    expect(items[7].name).toBe("Pino de borda openGrid 8")
    expectLaidOut(items, [260, 260])
    const xs = items.flatMap((i) => [i.box.min[0], i.box.max[0]])
    const ys = items.flatMap((i) => [i.box.min[1], i.box.max[1]])
    // 6 · 5 + 5 · 5 wide, 2 · 9.922715 + 5 deep.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(55, 4)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(24.84543, 3)
  })
})

describe("snap export", () => {
  it("is one closed snap, front face down", () => {
    const { file, items } = placedItems({ kind: "snap", variant: "lite", clearance: 0.1 })
    expect(file.filename).toBe("opengrid-snap-lite.3mf")
    expect(items.map((i) => i.name)).toEqual(["Snap openGrid Lite"])
    expectLaidOut(items, [260, 260])
    expect(items[0].box.max[2]).toBeCloseTo(3.4, 5)
  })
})

describe("peg offsets", () => {
  it("build a closed peg at the smallest accepted steps, both signs and qualities", () => {
    for (const offset of [-0.001, 0.001]) {
      for (const quality of ["preview", "export"] as const) {
        expect(buildPieceMesh(wasm, { kind: "peg", offset }, quality).triangles).toBeGreaterThan(0)
      }
    }
  })
})

describe("split board export", () => {
  it("exports split sub-boards and exact seam pegs in one 3MF flat on z = 0 without overlap", () => {
    const part: BoardParams = { ...DEFAULT_BOARD, columns: 4, rows: 2, cutsX: [2], pegOffset: 0 }
    const { file, triangles, warning } = buildAndEncodeExport(wasm, { part, bed: [260, 260], format: "3mf" })
    expect(warning).toBeUndefined()
    expect(file.filename).toBe("opengrid-full-4x2.3mf")
    const pkg = readThreeMf(file.data)
    // Two 2 × 2 sub-boards + 1 seam peg.
    expect(pkg.items.map((i) => i.name)).toEqual([
      "Placa openGrid Full 1/2 (2×2)",
      "Placa openGrid Full 2/2 (2×2)",
      "Pino de borda openGrid 1",
    ])
    const items = pkg.items.map((item) => ({ mesh: item.mesh, box: placedBounds(item.mesh, item.transform) as Box }))
    expect(items.reduce((n, i) => n + i.mesh.indices.length / 3, 0)).toBe(triangles)
    expectLaidOut(items, [260, 260])
  })

  it("omits seam pegs when includePegs is false", () => {
    const part: BoardParams = { ...DEFAULT_BOARD, columns: 4, rows: 2, cutsX: [2], includePegs: false }
    const { file } = buildAndEncodeExport(wasm, { part, bed: [260, 260], format: "3mf" })
    const pkg = readThreeMf(file.data)
    expect(pkg.items).toHaveLength(2)
  })

  it("packs split sub-boards and seam pegs into per-bed 3MFs inside a .zip", () => {
    // 10 × 4 auto-split on a 180 × 180 bed → two 5 × 4 sub-boards (140 × 112 mm) + 3 pegs.
    // On a 180 × 180 bed each 140 × 112 sub-board needs its own bed → 2 beds in the zip.
    const part: BoardParams = { ...DEFAULT_BOARD, columns: 10, rows: 4, autoSplit: true, pegOffset: 0 }
    const { file, warning } = buildAndEncodeExport(wasm, { part, bed: [180, 180], format: "beds" })
    expect(warning).toBeUndefined()
    expect(file.filename).toBe("opengrid-full-10x4-por-mesa.zip")
    expect(file.mime).toBe("application/zip")
    const entries = unzipSync(file.data)
    const names = Object.keys(entries).sort()
    expect(names).toEqual(["mesa-1-de-2.3mf", "mesa-2-de-2.3mf"])
    let totalItems = 0
    for (const name of names) {
      const pkg = readThreeMf(entries[name])
      const items = pkg.items.map((item) => ({ mesh: item.mesh, box: placedBounds(item.mesh, item.transform) as Box }))
      expectLaidOut(items, [180, 180])
      totalItems += items.length
    }
    // 2 sub-boards + 3 seam pegs = 5 items total across both beds.
    expect(totalItems).toBe(5)
  })

  it("places rotated sub-boards and pegs strictly inside a rectangular bed without double-rotating translation", () => {
    // 12 × 3 cut at X=6 → two 6 × 3 sub-boards (168 × 84 mm) + 2 seam pegs.
    // On a 100 × 200 bed, each 168 × 84 sub-board fits only rotated 90° (84 × 168 mm).
    const part: BoardParams = { ...DEFAULT_BOARD, columns: 12, rows: 3, cutsX: [6], pegOffset: 0 }
    const { file, warning } = buildAndEncodeExport(wasm, { part, bed: [100, 200], format: "beds" })
    expect(warning).toBeUndefined()
    const entries = unzipSync(file.data)
    const names = Object.keys(entries).sort()
    expect(names).toEqual(["mesa-1-de-2.3mf", "mesa-2-de-2.3mf"])
    let totalItems = 0
    let rotatedBoards = 0
    for (const name of names) {
      const pkg = readThreeMf(entries[name])
      const items = pkg.items.map((item) => ({ name: item.name, mesh: item.mesh, box: placedBounds(item.mesh, item.transform) as Box }))
      expectLaidOut(items, [100, 200])
      for (const it of items) {
        if (it.name.startsWith("Placa")) {
          expect(it.box.max[0] - it.box.min[0]).toBeCloseTo(84, 3)
          expect(it.box.max[1] - it.box.min[1]).toBeCloseTo(168, 3)
          rotatedBoards++
        }
      }
      totalItems += items.length
    }
    expect(rotatedBoards).toBe(2)
    expect(totalItems).toBe(4)
  })
})
