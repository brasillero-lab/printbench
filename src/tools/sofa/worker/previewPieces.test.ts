import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { cleanMesh, meshDefects, signedVolume } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { buildPiecesJob } from "./build"
import { buildChain } from "../core/chain"
import { DEFAULT_CHAIN, DEFAULT_TRAY } from "../core/params"
import { assemblePieces, piecePlacements, piecesJobs, piecesKey, type PieceMeshes, type PiecePart } from "../core/previewPieces"
import { buildTray } from "../core/tray"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

/** Merged as the editor merges the workers' replies. */
const allPieces = (part: PiecePart): PieceMeshes => Object.assign({}, ...piecesJobs(part).map((job) => buildPiecesJob(wasm, job)))

describe("preview pieces between the workers and the editor", () => {
  it.each<[string, PiecePart]>([
    ["tray, 2 cups", { kind: "tray", params: DEFAULT_TRAY }],
    ["flap, Original, 3 bars", { kind: "chain", params: DEFAULT_CHAIN }],
    ["flap, collars, 12 bars, 9 hinges, 200 mm", { kind: "chain", params: { ...DEFAULT_CHAIN, hingeStyle: "collar", linkCount: 12, hingesPerLink: 9, length: 200 } }],
    ["flap, 2 bars (no interior template)", { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 2 } }],
  ])("%s: the jobs' pieces lay out the part", (_name, part) => {
    const laid = assemblePieces(piecePlacements(part)!, allPieces(part))!
    scoped((s) => {
      const solid = s.own(part.kind === "tray" ? buildTray(wasm, part.params, "preview") : buildChain(wasm, part.params, "preview"))
      expect(signedVolume(laid.mesh)).toBeCloseTo(solid.volume(), 1)
    })
    // Float32 slivers aside, no crack along the seams.
    expect(meshDefects(cleanMesh(laid.mesh))).toEqual({ zeroArea: 0, badEdges: 0 })
  })

  it("every job's pieces have their own buffers (the worker transfers them; one listed twice fails the message)", () => {
    for (const part of [{ kind: "tray", params: DEFAULT_TRAY }, { kind: "chain", params: DEFAULT_CHAIN }] as PiecePart[]) {
      for (const job of piecesJobs(part)) {
        const buffers = Object.values(buildPiecesJob(wasm, job)).flatMap((p) => [p!.mesh.positions.buffer, p!.mesh.indices.buffer, p!.lo.buffer, p!.hi.buffer])
        expect(new Set(buffers).size).toBe(buffers.length)
        // As the worker posts them: DataCloneError on a duplicate.
        expect(() => structuredClone(buffers, { transfer: buffers })).not.toThrow()
      }
    }
  })

  it("re-places the pieces for length and count edits; a new shape needs new pieces", () => {
    const tray = { kind: "tray", params: DEFAULT_TRAY } as const
    const flap = { kind: "chain", params: DEFAULT_CHAIN } as const
    expect(piecesKey({ kind: "tray", params: { ...DEFAULT_TRAY, length: 300, cupCount: 3 } })).toBe(piecesKey(tray))
    expect(piecesKey({ kind: "chain", params: { ...DEFAULT_CHAIN, length: 120, linkCount: 9, hingesPerLink: 5 } })).toBe(piecesKey(flap))
    expect(piecesKey({ kind: "tray", params: { ...DEFAULT_TRAY, width: 140 } })).not.toBe(piecesKey(tray))
    expect(piecesKey({ kind: "chain", params: { ...DEFAULT_CHAIN, maxBendDeg: 60 } })).not.toBe(piecesKey(flap))
    expect(piecesKey({ kind: "chain", params: { ...DEFAULT_CHAIN, hingeStyle: "collar" } })).not.toBe(piecesKey(flap))
    expect(piecesJobs(flap).map((j) => (j.kind === "chain" ? j.template : -1))).toEqual([0, 1, 2])
    expect(piecesJobs(tray)).toHaveLength(1)
    const partial = buildPiecesJob(wasm, piecesJobs(flap)[0])
    expect(assemblePieces(piecePlacements(flap)!, partial)).toBeNull()
  })
})
