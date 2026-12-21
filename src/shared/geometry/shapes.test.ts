import type { ManifoldToplevel, Vec3 } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "./kernel"
import { certifySurface, toMeshData } from "./mesh"
import { scoped } from "./scope"
import { loftConvex, loftOutlines, provenConvexStack } from "./shapes"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function regularHex(r: number, z: number, shift = 0): Vec3[] {
  return Array.from({ length: 6 }, (_, i): Vec3 => {
    const a = (2 * Math.PI * ((i + shift) % 6)) / 6
    return [r * Math.cos(a), r * Math.sin(a), z]
  })
}

describe("loftConvex and provenConvexStack", () => {
  it("rejects twisted parallel rings in provenConvexStack and falls back to a certified hull", () => {
    // Counterexample: two regular CCW hexagons in parallel planes with the upper ring rotated 2 vertices ahead.
    const rings = [regularHex(1, 0, 0), regularHex(1, 1, 2)]
    const verts = new Float32Array(rings.flat().flat())
    const ids = [
      [0, 1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10, 11],
    ]
    expect(provenConvexStack(verts, ids, 6)).toBe(false)

    scoped((s) => {
      const solid = s.own(loftConvex(wasm, rings))
      const ref = s.own(loftOutlines(wasm, rings))
      expect(solid.status()).toBe("NoError")
      expect(solid.genus()).toBe(0)
      expect(solid.volume()).toBeCloseTo(ref.volume(), 5)
      // Must pass full self-intersection certification (no twisted self-crossing surface).
      expect(() => certifySurface(toMeshData(solid), solid.volume(), undefined, true)).not.toThrow()
    })
  })

  it("proves aligned convex stacks along Z, point caps, tilted pins and Y-axis segment caps", () => {
    const zStack = [regularHex(1, 0, 0), regularHex(1.4, 2, 0)]
    const zVerts = new Float32Array(zStack.flat().flat())
    expect(
      provenConvexStack(
        zVerts,
        [
          [0, 1, 2, 3, 4, 5],
          [6, 7, 8, 9, 10, 11],
        ],
        6
      )
    ).toBe(true)

    // Point-capped bottom (like a round plug tip) tilted laterally.
    const pointCap: Vec3[][] = [
      Array.from({ length: 6 }, (): Vec3 => [0.5, 0, -2]),
      regularHex(1, 0, 0),
    ]
    const pcVerts = new Float32Array([0.5, 0, -2, ...pointCap[1].flat()])
    expect(
      provenConvexStack(
        pcVerts,
        [
          [0, 0, 0, 0, 0, 0],
          [1, 2, 3, 4, 5, 6],
        ],
        6
      )
    ).toBe(true)

    // Segment-capped Y-axis stack (like openGrid edge connector slots).
    const yStack: Vec3[][] = [
      [
        [-2, 0, 4],
        [2, 0, 4],
        [2, 0, 2],
        [-2, 0, 2],
      ],
      [
        [0, 5, 4],
        [0, 5, 4],
        [0, 5, 2],
        [0, 5, 2],
      ],
    ]
    const yVerts = new Float32Array([...yStack[0].flat(), 0, 5, 4, 0, 5, 2])
    expect(
      provenConvexStack(
        yVerts,
        [
          [0, 1, 2, 3],
          [4, 4, 5, 5],
        ],
        4
      )
    ).toBe(true)

    for (const rings of [zStack, pointCap, yStack]) {
      scoped((s) => {
        const solid = s.own(loftConvex(wasm, rings))
        expect(solid.status()).toBe("NoError")
        expect(solid.genus()).toBe(0)
        expect(() => certifySurface(toMeshData(solid), solid.volume(), undefined, true)).not.toThrow()
      })
    }
  })

  it("rejects non-monotonic or clockwise rings in provenConvexStack", () => {
    const reversed = [regularHex(1, 1, 0), regularHex(1, 0, 0)]
    expect(
      provenConvexStack(
        new Float32Array(reversed.flat().flat()),
        [
          [0, 1, 2, 3, 4, 5],
          [6, 7, 8, 9, 10, 11],
        ],
        6
      )
    ).toBe(false)

    const cw = [[...regularHex(1, 0, 0)].reverse(), [...regularHex(1, 1, 0)].reverse()]
    expect(
      provenConvexStack(
        new Float32Array(cw.flat().flat()),
        [
          [0, 1, 2, 3, 4, 5],
          [6, 7, 8, 9, 10, 11],
        ],
        6
      )
    ).toBe(false)
  })
})
