import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import {
  DEGENERATE_WARNING,
  cleanMesh,
  exportMesh,
  finalizeMesh,
  isClosedManifold,
  manifoldRebuilder,
  meshDefects,
  toMeshData,
  zeroAreaCount,
} from "@/shared/geometry/mesh"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { duplicateVertices } from "@/shared/test/threemf"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, type BaseplateBuild } from "./baseplate"
import { DEFAULT_BIN, buildBin, cavityContext } from "./bin"
import { LEAF, splitEqual, splitLeaf } from "./layout"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

/** 3 fresh vertices per triangle. */
function parseStl(buf: ArrayBuffer): MeshData {
  const view = new DataView(buf)
  const n = view.getUint32(80, true)
  const positions = new Float32Array(n * 9)
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12 // skip the normal
    for (let k = 0; k < 9; k++) positions[t * 9 + k] = view.getFloat32(o + 4 * k, true)
  }
  return { positions, indices: Uint32Array.from({ length: n * 3 }, (_, i) => i) }
}

function meshVolume({ positions: p, indices: idx }: MeshData): number {
  let v = 0
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [3 * idx[t], 3 * idx[t + 1], 3 * idx[t + 2]]
    v +=
      (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
        p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
      6
  }
  return v
}

function checkExport(m: Manifold) {
  const raw = toMeshData(m)
  const result = exportMesh(m, wasm, "operations")
  expect(result.warning).toBeUndefined()
  expect(isClosedManifold(result.mesh)).toBe(true)
  // The touching-component case below is the exception exportMesh repairs.
  expect(duplicateVertices(result.mesh)).toBe(0)
  const stl = parseStl(toBinaryStl(result.mesh))
  const defects = meshDefects(stl)
  expect(defects).toEqual({ zeroArea: 0, badEdges: 0 })
  expect(meshVolume(stl)).toBeCloseTo(m.volume(), 0)
  expect(meshVolume(stl) / m.volume()).toBeCloseTo(1, 5)
  m.delete()
  return { raw, stl }
}

const plate = (patch: Partial<BaseplateBuild>, res: Resolution) =>
  buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, ...patch }, res)

describe("exported triangles (STL path)", () => {
  for (const [name, res] of [
    ["export", EXPORT_RESOLUTION],
    ["preview", PREVIEW_RESOLUTION],
  ] as const) {
    describe(`${name} resolution`, () => {
      it("unpadded 1×1 baseplate: no zero-area triangles, closed 2-manifold", () => {
        const { raw } = checkExport(plate({ cellsX: 1, cellsY: 1 }, res))
        if (res === EXPORT_RESOLUTION) expect(meshDefects(raw).zeroArea).toBeGreaterThan(0)
      })

      it("padded plates aligned start and end", () => {
        for (const align of ["start", "end", "center"] as const) {
          checkExport(plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100, alignX: align, alignY: align }, res))
        }
      })

      it("bins: holes, dividers, no lip", () => {
        const base = { ...DEFAULT_BIN, holes: "magnet+screw" as const }
        const ctx = cavityContext(base)
        const layout = splitLeaf(splitEqual(LEAF, [], "x", 3, ctx), [1], "y", 0, ctx)
        checkExport(buildBin(wasm, base, res))
        checkExport(buildBin(wasm, { ...base, layout }, res))
        checkExport(buildBin(wasm, { ...base, lip: false, solid: true }, res))
      })
    })
  }
})

/**
 * Two cubes touching along an edge: the weld makes a 4-triangle edge, so the fast path stays open and the
 * fallbacks run. Volume 8/6 + 2.
 */
const cube = (ox: number, oy: number): { positions: number[]; indices: number[] } => ({
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1].map((v, i) => v + (i % 3 === 0 ? ox : i % 3 === 1 ? oy : 0)),
  indices: [0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
})
const withPinch = (base: { positions: Float32Array; indices: Uint32Array }) => {
  const positions = [...base.positions]
  const indices = [...base.indices]
  for (const c of [cube(10, 0), cube(11, 1)]) {
    const n = positions.length / 3
    positions.push(...c.positions)
    indices.push(...c.indices.map((i) => i + n))
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
}

describe("export topology guarantee", () => {
  it("two components touching along an edge: welding would make a 4-triangle edge", () => {
    const { Manifold } = wasm
    const a = Manifold.cube([1, 1, 1])
    const b0 = Manifold.cube([1, 1, 1])
    const b = b0.translate([1 + 1e-8, 1 + 1e-8, 0]) // equal to 1 once rounded to float32
    const m = Manifold.union(a, b)
    for (const x of [a, b0, b]) x.delete()
    expect(m.status()).toBe("NoError")
    const raw = toMeshData(m)
    expect(isClosedManifold(raw)).toBe(true)
    expect(isClosedManifold(cleanMesh(raw))).toBe(false) // the fast path alone would be invalid
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(zeroAreaCount(mesh)).toBe(0)
    expect(warning).toBeUndefined()
    expect(meshVolume(mesh)).toBeCloseTo(2, 5)
    m.delete()
  })

  // Face ABD split at M (midpoint of AB), closed by the zero-area triangle M-A-B: dropping it would open the surface.
  const collinear = () => ({
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 1, 0, 0]),
    indices: new Uint32Array([0, 2, 1, 0, 4, 3, 4, 1, 3, 4, 0, 1, 0, 3, 2, 1, 2, 3]),
  })

  it("a collinear triangle (a needle): split into its neighbour, closed on the fast path (P2 bin)", () => {
    const raw = collinear()
    expect(isClosedManifold(raw)).toBe(true)
    expect(zeroAreaCount(raw)).toBe(1)
    expect(isClosedManifold(cleanMesh(raw))).toBe(true)
    const { mesh, warning } = finalizeMesh(raw, () => null)
    expect(isClosedManifold(mesh)).toBe(true)
    expect(zeroAreaCount(mesh)).toBe(0)
    expect(warning).toBeUndefined()
    expect(meshVolume(mesh)).toBeCloseTo(8 / 6, 5)
  })

  it("a collinear triangle where the cleanup still opens the surface (a weld pinch beside it): rebuilt through Manifold", () => {
    const raw = withPinch(collinear())
    expect(isClosedManifold(raw)).toBe(true)
    expect(zeroAreaCount(raw)).toBe(1)
    expect(isClosedManifold(cleanMesh(raw))).toBe(false)
    const { mesh, warning } = finalizeMesh(raw, manifoldRebuilder(wasm))
    expect(isClosedManifold(mesh)).toBe(true)
    expect(zeroAreaCount(mesh)).toBe(0)
    expect(warning).toBeUndefined()
    expect(meshVolume(mesh)).toBeCloseTo(8 / 6 + 2, 5)
  })

  it("no repair available: falls back to the valid raw mesh with a warning", () => {
    const raw = withPinch(collinear())
    const { mesh, warning } = finalizeMesh(raw, () => null)
    expect(mesh).toBe(raw)
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBe(DEGENERATE_WARNING)
  })
})
