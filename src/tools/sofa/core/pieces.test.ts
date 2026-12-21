import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { cleanMesh, exportMesh, meshDefects, signedVolume } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped, type Scope } from "@/shared/geometry/scope"
import type { MeshData } from "@/shared/geometry/stl"
import { xorVolume } from "@/shared/test/geometry"
import { buildChain, buildChainTemplates } from "./chain"
import { barCuts, BAR_PIECES, buildChainPieces, chainPieceFrame, chainPlacements, chainReferenceParams } from "./chainPieces"
import { DEFAULT_CHAIN, DEFAULT_TRAY, type ChainParams, type TrayParams } from "./params"
import { assemble, cutPiece, layAlongY, type Placement } from "./pieces"
import { buildTray } from "./tray"
import { buildTrayPieces, trayCuts, trayPieceFrame, trayPlacements, trayReferenceParams } from "./trayPieces"

let wasm: ManifoldToplevel

/** Placed pieces are rounded to Float32 twice, so a sliver a few ulps across can collapse or fold and draws nothing; a real crack is no zero-area triangle and stays a bad edge. */
const seamDefects = (mesh: MeshData) => meshDefects(cleanMesh(mesh))

/** On the mesh as sent: cleanMesh could split a face across a T-junction and hide a crack from `seamDefects`. */
function unpairedSeamEdges(mesh: MeshData, placements: readonly Placement[]): number {
  const ys = placements.flatMap((pl) => [pl.lo, pl.hi]).map(Math.fround)
  const ends = [Math.min(...ys), Math.max(...ys)]
  const seams = new Set(ys.filter((y) => !ends.includes(y)))
  const p = mesh.positions
  const at = (v: number) => `${p[3 * v]},${p[3 * v + 1]},${p[3 * v + 2]}`
  const edges = new Map<string, number>()
  const idx = mesh.indices
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = idx[t + k]
      const b = idx[t + ((k + 1) % 3)]
      const y = p[3 * a + 1]
      if (y !== p[3 * b + 1] || !seams.has(y)) continue
      const key = `${at(a)}>${at(b)}`
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  let unpaired = 0
  for (const [key, n] of edges) {
    const [a, b] = key.split(">")
    if (n !== 1 || edges.get(`${b}>${a}`) !== 1) unpaired++
  }
  return unpaired
}

beforeAll(async () => {
  wasm = await loadKernel()
})

/** The pieces touch and stay separate shells. */
function placedUnion(s: Scope, solids: Record<string, Manifold>, placements: Placement[]): Manifold {
  const placed = placements.map((p) =>
    s.own(solids[p.piece].transform([1, 0, 0, 0, 0, p.scaleY, 0, 0, 0, 0, 1, 0, p.x, p.y, 0, 1]))
  )
  return s.own(wasm.Manifold.union(placed))
}

const FLAPS: [string, ChainParams][] = [
  ["default (Original)", DEFAULT_CHAIN],
  ["200 mm, 12 bars, 9 hinges, Original", { ...DEFAULT_CHAIN, length: 200, linkCount: 12, hingesPerLink: 9 }],
  ["200 mm, 12 bars, 9 hinges, collars", { ...DEFAULT_CHAIN, length: 200, linkCount: 12, hingesPerLink: 9, hingeStyle: "collar" }],
  ["2 bars, groove and plain ends, 4 hinges", { ...DEFAULT_CHAIN, linkCount: 2, startConnector: "groove", endConnector: "none", hingesPerLink: 4, length: 60 }],
  ["rails at both ends, 60°, collars, 0.4 rail clearance", { ...DEFAULT_CHAIN, endConnector: "rail", maxBendDeg: 60, linkWidth: 16, hingeStyle: "collar", railClearance: 0.4 }],
  // The Original pocket ends at the station's reach: the cut goes past it.
  ["15 mm thick, 90°, Original", { ...DEFAULT_CHAIN, thickness: 15, maxBendDeg: 90 }],
  // A station sliver folds a few ulps once moved to x = −36: drawn as nothing.
  ["6 bars, 15 mm, 90°, collars, plain free end", { ...DEFAULT_CHAIN, linkCount: 6, thickness: 15, maxBendDeg: 90, hingeStyle: "collar", endConnector: "none" }],
]

const TRAYS: [string, TrayParams][] = [
  ["default (2 cups)", DEFAULT_TRAY],
  ["no cups", { ...DEFAULT_TRAY, cupCount: 0 }],
  ["4 cups, 390 mm", { ...DEFAULT_TRAY, cupCount: 4, length: 390 }],
  ["thick, R8 corners, sharp rim", { ...DEFAULT_TRAY, thickness: 12, cupDepth: 5, cornerRadius: 8, cupRimRadius: 0 }],
  // Narrower than a cup: the reference has no cup either.
  ["no cups, 40 mm wide", { ...DEFAULT_TRAY, cupCount: 0, width: 40 }],
]

describe("sofa preview pieces", () => {
  it.each(FLAPS)("flap %s: the placed pieces are the flap", (_name, p) => {
    scoped((s) => {
      const f = chainPieceFrame(p)
      const placements = chainPlacements(f, p)
      expect(placements).not.toBeNull()
      const { templates } = buildChainTemplates(wasm, chainReferenceParams(p, f), "preview")
      const cuts = barCuts(f)
      const solids: Record<string, Manifold> = {}
      templates.forEach((t, i) => {
        s.own(t)
        for (const k of BAR_PIECES) solids[`${i}:${k}`] = s.own(cutPiece(t, cuts[k]))
      })
      const flap = s.own(buildChain(wasm, p, "preview"))
      expect(xorVolume(placedUnion(s, solids, placements!), flap)).toBeLessThan(1e-4)
      const pieces = buildChainPieces(wasm, p)
      const placed = chainPlacements(pieces, p)!
      const mesh = assemble(pieces.meshes, placed)
      expect(signedVolume(mesh)).toBeCloseTo(flap.volume(), 1)
      expect(unpairedSeamEdges(mesh, placed)).toBe(0)
      expect(seamDefects(mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
      // A wrong half-turn of the interior bar's odd station is mm³ off; noise measured 1.3e-4 mm³ (3 bars) to 4.9e-3 (12 bars).
      const sent = s.own(rawManifold(wasm, mesh, "untrusted", true))
      const rounded = s.own(rawManifold(wasm, exportMesh(flap, wasm, "operations", false).mesh, "untrusted"))
      expect(sent.genus()).toBe(rounded.genus())
      expect(xorVolume(sent, rounded)).toBeLessThan(0.001 + 0.002 * p.linkCount)
    })
  })

  it.each(TRAYS)("tray %s: the placed pieces are the tray", (_name, t) => {
    scoped((s) => {
      const f = trayPieceFrame(t)
      const placements = trayPlacements(f, t)
      expect(placements).not.toBeNull()
      const reference = s.own(buildTray(wasm, trayReferenceParams(t, f), "preview"))
      const cuts = trayCuts(f)
      const solids = Object.fromEntries(Object.entries(cuts).map(([k, c]) => [k, s.own(cutPiece(reference, c))]))
      const tray = s.own(buildTray(wasm, t, "preview"))
      // End faces land ~3e-7 mm apart: ~0.001 mm³ per end on ~170,000 mm³.
      expect(xorVolume(placedUnion(s, solids, placements!), tray)).toBeLessThan(5e-8 * tray.volume())
      const pieces = buildTrayPieces(wasm, t)
      const placed = trayPlacements(pieces, t)!
      const mesh = assemble(pieces.meshes, placed)
      expect(signedVolume(mesh)).toBeCloseTo(tray.volume(), 1)
      expect(unpairedSeamEdges(mesh, placed)).toBe(0)
      expect(seamDefects(mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
    })
  })

  it("lays sections along a part and refuses a section reaching into an end cap", () => {
    const keys = { capStart: "a", capEnd: "b", plain: "p", section: () => "s" }
    // Cap, plain 5, section, plain 14, section, plain 5, cap.
    const lay = layAlongY(50, 2, 3, [-10, 10], keys)!
    expect(lay.map((p) => [p.piece, p.y, p.scaleY, p.lo, p.hi])).toEqual([
      ["a", -25, 1, -25, -23],
      ["p", -23, 10, -23, -13],
      ["s", -10, 1, -13, -7],
      ["p", -7, 14, -7, 7],
      ["s", 10, 1, 7, 13],
      ["p", 13, 10, 13, 23],
      ["b", 25, 1, 23, 25],
    ])
    // Sections back to back: no plain piece between them.
    const tight = layAlongY(50, 2, 3, [-3, 3], keys)!
    expect(tight.map((p) => [p.piece, p.lo, p.hi])).toEqual([
      ["a", -25, -23],
      ["p", -23, -6],
      ["s", -6, 0],
      ["s", 0, 6],
      ["p", 6, 23],
      ["b", 23, 25],
    ])
    expect(layAlongY(50, 2, 3, [-21, 10], keys)).toBeNull()
    // 40 mm Original takes 4 hinges; 7 would overlap.
    const f = chainPieceFrame({ ...DEFAULT_CHAIN, length: 40 })
    expect(chainPlacements(f, { ...DEFAULT_CHAIN, length: 40, hingesPerLink: 4 })).not.toBeNull()
    expect(chainPlacements(f, { ...DEFAULT_CHAIN, length: 40, hingesPerLink: 7 })).toBeNull()
    // R30 leaves a 30 mm cap; Ø85 cups 10 mm from the ends reach into it.
    const big = { ...DEFAULT_TRAY, cornerRadius: 30 }
    expect(trayPlacements(trayPieceFrame(big), big)).toBeNull()
  })
})
