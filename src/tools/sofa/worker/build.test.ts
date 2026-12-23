import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { cleanMesh, meshDefects } from "@/shared/geometry/mesh"
import type { MeshData } from "@/shared/geometry/stl"
import { placedBounds, readThreeMf, type ReadItem } from "@/shared/test/threemf"
import { DEFAULT_CHAIN, DEFAULT_TRAY, type ChainParams, type TrayParams } from "../core/params"
import { scoped } from "@/shared/geometry/scope"
import { buildChain } from "../core/chain"
import { buildTray } from "../core/tray"
import { buildAndEncodeExport, buildPartMesh } from "./build"
import { thrown } from "../core/testText"

/** Placed pieces are rounded to Float32 twice, so a sliver a few ulps across can collapse or fold and draws nothing; a real crack is no zero-area triangle and stays a bad edge. */
const seamDefects = (mesh: MeshData) => meshDefects(cleanMesh(mesh))

function countMeshShells(mesh: MeshData): number {
  const idx = mesh.indices
  const T = idx.length / 3
  const n = mesh.positions.length / 3
  const parent = Uint32Array.from({ length: T }, (_, i) => i)
  const find = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]]
    return a
  }
  const edgeOwner = new Map<number, number>()
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < 3; k++) {
      const u = idx[3 * t + k]
      const v = idx[3 * t + ((k + 1) % 3)]
      const key = u < v ? u * n + v : v * n + u
      const prev = edgeOwner.get(key)
      if (prev === undefined) edgeOwner.set(key, t)
      else parent[find(t)] = find(prev)
    }
  }
  const roots = new Set<number>()
  for (let t = 0; t < T; t++) roots.add(find(t))
  return roots.size
}

/** Rotation about Z only, never flipped: the chain prints chamfers up. */
function expectOnBed(item: ReadItem, bed: readonly [number, number]) {
  const t = item.transform
  // Row-vector affine: rows are the images of X, Y, Z.
  expect([t[2], t[5], t[6], t[7], t[8]]).toEqual([0, 0, 0, 0, 1])
  const b = placedBounds(item.mesh, t)
  expect(b.min[2]).toBeCloseTo(0, 4)
  expect(b.max[2]).toBeCloseTo(8, 4) // H = 8 (design)
  expect(b.min[0]).toBeGreaterThanOrEqual(-bed[0] / 2 - 1e-3)
  expect(b.max[0]).toBeLessThanOrEqual(bed[0] / 2 + 1e-3)
  expect(b.min[1]).toBeGreaterThanOrEqual(-bed[1] / 2 - 1e-3)
  expect(b.max[1]).toBeLessThanOrEqual(bed[1] / 2 + 1e-3)
  return b
}

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

describe("sofa worker build & export encoding", () => {
  it("builds preview meshes and encodes certified 3MF and STL exports", () => {
    const trayPrev = buildPartMesh(wasm, { kind: "tray", params: DEFAULT_TRAY }, "preview")
    expect(trayPrev.stats.triangles).toBeGreaterThan(1000)
    expect(trayPrev.warning).toBeUndefined()

    const chainPrev = buildPartMesh(wasm, { kind: "chain", params: DEFAULT_CHAIN }, "preview")
    expect(chainPrev.stats.triangles).toBeGreaterThan(2000)
    expect(chainPrev.warning).toBeUndefined()

    const tray3mf = buildAndEncodeExport(wasm, { kind: "tray", params: DEFAULT_TRAY, format: "3mf" })
    expect(tray3mf.file.filename).toBe("bandeja-sofa-120x200-2copos.3mf")
    const pkgTray = readThreeMf(tray3mf.file.data)
    expect(pkgTray.objects.map((o) => o.name)).toEqual(["Bandeja"])
    expect(meshDefects(pkgTray.objects[0].mesh)).toEqual({ zeroArea: 0, badEdges: 0 })

    const chainStl = buildAndEncodeExport(wasm, { kind: "chain", params: DEFAULT_CHAIN, format: "stl" })
    expect(chainStl.file.filename).toBe("aba-sofa-3ripas-50mm.stl")
    // 84-byte header + 50 bytes per triangle.
    expect(chainStl.file.data.byteLength).toBe(84 + chainStl.triangles * 50)

    const set3mf = buildAndEncodeExport(wasm, {
      kind: "set",
      tray: DEFAULT_TRAY,
      chain: DEFAULT_CHAIN,
      bed: [260, 260],
    })
    expect(set3mf.file.filename).toBe("conjunto-sofa-120x200-3ripas.3mf")
    const pkgSet = readThreeMf(set3mf.file.data)
    expect(pkgSet.objects.length).toBe(3)
    expect(pkgSet.items.map((i) => i.name)).toEqual(["Bandeja", "Aba articulada 1", "Aba articulada 2"])
    expect(pkgSet.items.map((i) => countMeshShells(i.mesh))).toEqual([1, 3, 3])
    for (const obj of pkgSet.objects) {
      expect(meshDefects(obj.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
    }
    const boxes = pkgSet.items.map((item) => expectOnBed(item, [260, 260]))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const sepX = Math.max(b.min[0] - a.max[0], a.min[0] - b.max[0])
        const sepY = Math.max(b.min[1] - a.max[1], a.min[1] - b.max[1])
        expect(Math.max(sepX, sepY)).toBeGreaterThanOrEqual(6 - 1e-3)
      }
    }
    const totalX = Math.max(...boxes.map((b) => b.max[0])) - Math.min(...boxes.map((b) => b.min[0]))
    const totalY = Math.max(...boxes.map((b) => b.max[1])) - Math.min(...boxes.map((b) => b.min[1]))
    expect(totalX).toBeLessThanOrEqual(260 + 1e-3)
    expect(totalY).toBeLessThanOrEqual(260 + 1e-3)
  })

  it("exports an L-packed Conjunto 3MF (90×165 tray + two 7-link 165 mm chains) within 260×260 with 6 mm separation", () => {
    const set3mf = buildAndEncodeExport(wasm, {
      kind: "set",
      tray: { ...DEFAULT_TRAY, width: 90, length: 165, cupCount: 1, cupDiameter: 85, cupDepth: 2 },
      chain: { ...DEFAULT_CHAIN, length: 165, linkCount: 7 },
      bed: [260, 260],
    })
    const pkgSet = readThreeMf(set3mf.file.data)
    expect(pkgSet.objects.length).toBe(3)
    expect(pkgSet.items.map((i) => countMeshShells(i.mesh))).toEqual([1, 7, 7])
    const boxes = pkgSet.items.map((item) => expectOnBed(item, [260, 260]))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const sepX = Math.max(b.min[0] - a.max[0], a.min[0] - b.max[0])
        const sepY = Math.max(b.min[1] - a.max[1], a.min[1] - b.max[1])
        expect(Math.max(sepX, sepY)).toBeGreaterThanOrEqual(6 - 1e-3)
      }
    }
    const totalX = Math.max(...boxes.map((b) => b.max[0])) - Math.min(...boxes.map((b) => b.min[0]))
    const totalY = Math.max(...boxes.map((b) => b.max[1])) - Math.min(...boxes.map((b) => b.min[1]))
    expect(totalX).toBeLessThanOrEqual(260 + 1e-3)
    expect(totalY).toBeLessThanOrEqual(260 + 1e-3)
  })

  it("previews a flap from its cached pieces: watertight, the flap's volume and extent", () => {
    // pieces.test.ts proves the placed pieces are the flap's solid.
    for (const params of [
      DEFAULT_CHAIN,
      { ...DEFAULT_CHAIN, linkCount: 6, startConnector: "groove" as const, endConnector: "none" as const, hingesPerLink: 4 },
      { ...DEFAULT_CHAIN, linkCount: 5, hingeStyle: "collar" as const },
    ]) {
      scoped((s) => {
        const preview = buildPartMesh(wasm, { kind: "chain", params }, "preview")
        // Exports still build and certify the solid.
        expect(seamDefects(preview.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
        const flap = s.own(buildChain(wasm, params, "preview"))
        expect(preview.stats.volume).toBeCloseTo(flap.volume(), 1)
        const b = flap.boundingBox()
        const p = preview.mesh.positions
        for (let axis = 0; axis < 3; axis++) {
          let lo = Infinity
          let hi = -Infinity
          for (let i = axis; i < p.length; i += 3) {
            lo = Math.min(lo, p[i])
            hi = Math.max(hi, p[i])
          }
          expect(lo).toBeCloseTo(b.min[axis], 4)
          expect(hi).toBeCloseTo(b.max[axis], 4)
        }
      })
    }
  })

  it("previews follow every edit: cached pieces never go stale, cupless trays and fallbacks build", () => {
    // One worker sequence as the editor sends it, whether each step reuses, recuts or falls back to the direct build.
    const trays: TrayParams[] = [
      DEFAULT_TRAY,
      { ...DEFAULT_TRAY, width: 140 }, // cross-section edit: new pieces
      { ...DEFAULT_TRAY, width: 140, length: 300, cupCount: 3 }, // re-placed
      // Narrower than the disabled Ø85 cup: the reference has no cup.
      { ...DEFAULT_TRAY, cupCount: 0, width: 60 },
      { ...DEFAULT_TRAY, cupCount: 0, width: 60, cupDiameter: 50, length: 20 },
      { ...DEFAULT_TRAY, cornerRadius: 30 }, // cups reach into the end caps: built directly
      // Two cap vertices ~3e-6 apart round to one point at Y −96; end gaps of ~1.1e-6 mm round to one value (no plain piece).
      { ...DEFAULT_TRAY, width: 80.11, cupCount: 0 },
      { ...DEFAULT_TRAY, length: 185.3000033 },
      { ...DEFAULT_TRAY, width: 133.33, length: 359.51, cupCount: 3, cupDiameter: 39.18, cupDepth: 1.77, cornerRadius: 15.22, cupRimRadius: 0.26, thickness: 9.33 },
    ]
    const flaps: ChainParams[] = [
      DEFAULT_CHAIN,
      { ...DEFAULT_CHAIN, hingeStyle: "collar" },
      { ...DEFAULT_CHAIN, hingeStyle: "collar", thickness: 10 },
      { ...DEFAULT_CHAIN, hingeStyle: "collar", thickness: 10, length: 120, linkCount: 7 },
      { ...DEFAULT_CHAIN, maxBendDeg: 60 },
    ]
    for (const t of trays) {
      scoped((s) => {
        const preview = buildPartMesh(wasm, { kind: "tray", params: t }, "preview")
        expect(preview.stats.volume).toBeCloseTo(s.own(buildTray(wasm, t, "preview")).volume(), 1)
        expect(seamDefects(preview.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
      })
    }
    for (const p of flaps) {
      scoped((s) => {
        const preview = buildPartMesh(wasm, { kind: "chain", params: p }, "preview")
        expect(preview.stats.volume).toBeCloseTo(s.own(buildChain(wasm, p, "preview")).volume(), 1)
        expect(seamDefects(preview.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
      })
    }
  })

  it("refuses fractional link and cup counts before building or exporting", () => {
    expect(
      thrown(() => buildAndEncodeExport(wasm, { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 2.0000001 }, format: "3mf" }))
    ).toMatch(/inteiro/)
    expect(
      thrown(() => buildAndEncodeExport(wasm, { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 1.9999999 }, format: "3mf" }))
    ).toMatch(/inteiro/)
    expect(
      thrown(() => buildAndEncodeExport(wasm, { kind: "tray", params: { ...DEFAULT_TRAY, cupCount: 0.9999999 }, format: "3mf" }))
    ).toMatch(/inteiro/)
    expect(
      thrown(() => buildAndEncodeExport(wasm, { kind: "tray", params: { ...DEFAULT_TRAY, cupCount: 1.0000001 }, format: "3mf" }))
    ).toMatch(/inteiro/)
  })

  it("refuses Conjunto export when chain is longer than tray or plate overflows bed", () => {
    expect(
      thrown(() => buildAndEncodeExport(wasm, {
        kind: "set",
        tray: DEFAULT_TRAY,
        chain: { ...DEFAULT_CHAIN, length: 220 },
        bed: [260, 260],
      }))
    ).toMatch(/mais comprido que o canal da bandeja/)

    expect(
      thrown(() => buildAndEncodeExport(wasm, {
        kind: "set",
        tray: { ...DEFAULT_TRAY, width: 250, length: 250 },
        chain: DEFAULT_CHAIN,
        bed: [260, 260],
      }))
    ).toMatch(/não cabe na mesa/)
  })
})
