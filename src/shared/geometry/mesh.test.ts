import { describe, expect, it } from "vitest"

import { IntegrityError, certifySurface, checkWatertight, finalizeMesh, signedVolume, verifySeamPairing, weld } from "./mesh"
import type { MeshData } from "./stl"

/** Not index-closed. */
function finnedTetra(reach: number): MeshData {
  return {
    positions: new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0, 0, 0.1, 0.05, -reach, 0, 0.05, -reach, 0]),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3, 0, 1, 4, 1, 0, 5]),
  }
}

// Index-closed, sides triangulated along different diagonals so no pair cancels: by position a zero-thickness fin, as the reduced lip with notches leaves.
function flappedTetra(reach: number): MeshData {
  return {
    positions: new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0, 0.1, -reach, 0, 0, -reach, 0]),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3, 4, 5, 6, 4, 6, 7, 5, 4, 7, 5, 7, 6]),
  }
}

describe("mesh certification fin policy", () => {
  it("refuses zero-thickness fins by default (strict) and accepts them only up to caller-supplied finMax", () => {
    const small = finnedTetra(0.1)
    const large = finnedTetra(0.5)
    expect(() => checkWatertight(small)).toThrow(IntegrityError)
    expect(() => checkWatertight(small, { finMax: 0 })).toThrow(IntegrityError)
    expect(checkWatertight(small, { finMax: 0.35 })).toEqual({ pinched: 0, fins: 1 })
    expect(() => checkWatertight(large, { finMax: 0.35 })).toThrow(IntegrityError)
  })

  it("forwards the caller's policy through certifySurface and finalizeMesh", () => {
    const fin = flappedTetra(0.1)
    const volume = signedVolume(fin)
    expect(() => certifySurface(fin, volume, undefined, false, { finMax: 0.35 })).not.toThrow()
    expect(() => finalizeMesh(fin, undefined, volume, false, { finMax: 0.35 })).not.toThrow()
    expect(() => certifySurface(fin, volume, undefined, false)).toThrow(IntegrityError)
    expect(() => finalizeMesh(fin, undefined, volume, false)).toThrow(IntegrityError)
    const wide = flappedTetra(0.5)
    expect(() => finalizeMesh(wide, undefined, signedVolume(wide), false, { finMax: 0.35 })).toThrow(IntegrityError)
  })
})

describe("weld", () => {
  it("merges exact copies (0 and −0 alike) into the first one, in first-occurrence order", () => {
    const welded = weld({
      positions: new Float32Array([1, 2, 3, 0, -0, 0, 1, 2, 3, 4, 5, 6.5, -0, 0, 0, 4, 5, 6.5, 1, 2, 3.0000002]),
      indices: new Uint32Array([0, 1, 2, 3, 4, 5, 6, 0, 3]),
    })
    expect([...welded.positions]).toEqual([1, 2, 3, 0, -0, 0, 4, 5, 6.5, 1, 2, Math.fround(3.0000002)])
    expect([...welded.indices]).toEqual([0, 1, 0, 2, 1, 2, 3, 0, 2])
  })
})

describe("verifySeamPairing", () => {
  it("accepts paired opposite seam half-edges and rejects open, duplicate or degenerate seam edges", () => {
    const seam = new Uint8Array([1, 1, 0, 0])
    // Two triangles sharing seam edge 0→1 and 1→0 cleanly.
    expect(verifySeamPairing(new Uint32Array([0, 1, 2, 1, 0, 3]), seam)).toBe(true)
    // Missing twin (open seam).
    expect(verifySeamPairing(new Uint32Array([0, 1, 2]), seam)).toBe(false)
    // Duplicate directed seam edge (non-manifold / flipped twin).
    expect(verifySeamPairing(new Uint32Array([0, 1, 2, 0, 1, 3]), seam)).toBe(false)
    // Degenerate zero-length seam edge.
    expect(verifySeamPairing(new Uint32Array([0, 0, 2, 0, 0, 3]), seam)).toBe(false)
  })
})
