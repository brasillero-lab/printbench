import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { cleanPath, exportMesh, meshDefects, toMeshData } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { toThreeMf } from "@/shared/geometry/threemf"
import type { MeshData } from "@/shared/geometry/stl"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { xorVolume } from "@/shared/test/geometry"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { buildChain, chainLayoutX } from "./chain"
import { buildCollarBlankTemplate, buildOpenTopBox, buildPinTemplate, buildPinWithCollarsTemplate } from "./hinge"
import { planSetLayout } from "./layout"
import { chainDims, DEFAULT_CHAIN as DEFAULT_SETTINGS_CHAIN, DEFAULT_TRAY, type ChainParams } from "./params"

import { buildTray } from "./tray"

// Collar style here; the sketch style is in sketchHinge.test.ts.
const DEFAULT_CHAIN: ChainParams = { ...DEFAULT_SETTINGS_CHAIN, hingeStyle: "collar" }

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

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

/** Positive closes the joint toward the chamfered +Z side for a link right of the axis; pass `-angleDeg` for a left link. */
function rotateAboutAxisY(m: Manifold, axisX: number, axisZ: number, angleDeg: number): Manifold {
  return scoped((s) => {
    const toOrigin = s.own(m.translate([-axisX, 0, -axisZ]))
    const turned = s.own(toOrigin.rotate([0, angleDeg, 0]))
    const back = s.own(turned.translate([axisX, 0, axisZ]))
    return s.keep(back)
  })
}

/** Point-to-triangle both ways: exact minimum clearance for coaxial polygonal hinge surfaces. */
function exactPointToTriDistSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz

  const bpx = px - bx, bpy = py - by, bpz = pz - bz
  const d3 = abx * bpx + aby * bpy + abz * bpz
  const d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz

  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    const dx = px - (ax + v * abx)
    const dy = py - (ay + v * aby)
    const dz = pz - (az + v * abz)
    return dx * dx + dy * dy + dz * dz
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz
  const d5 = abx * cpx + aby * cpy + abz * cpz
  const d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz

  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    const dx = px - (ax + w * acx)
    const dy = py - (ay + w * acy)
    const dz = pz - (az + w * acz)
    return dx * dx + dy * dy + dz * dz
  }

  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    const dx = px - (bx + w * (cx - bx))
    const dy = py - (by + w * (cy - by))
    const dz = pz - (bz + w * (cz - bz))
    return dx * dx + dy * dy + dz * dz
  }

  const denom = 1 / (va + vb + vc)
  const v = vb * denom
  const w = vc * denom
  const dx = px - (ax + abx * v + acx * w)
  const dy = py - (ay + aby * v + acy * w)
  const dz = pz - (az + abz * v + acz * w)
  return dx * dx + dy * dy + dz * dz
}

function minMeshDistance(a: MeshData, b: MeshData): number {
  const oneWay = (src: MeshData, dst: MeshData): number => {
    const sp = src.positions
    const dp = dst.positions
    const di = dst.indices
    const nVerts = sp.length / 3
    const nTris = di.length / 3
    const tMinX = new Float32Array(nTris)
    const tMaxX = new Float32Array(nTris)
    const tMinY = new Float32Array(nTris)
    const tMaxY = new Float32Array(nTris)
    const tMinZ = new Float32Array(nTris)
    const tMaxZ = new Float32Array(nTris)
    for (let t = 0; t < nTris; t++) {
      const ia = 3 * di[3 * t], ib = 3 * di[3 * t + 1], ic = 3 * di[3 * t + 2]
      tMinX[t] = Math.min(dp[ia], dp[ib], dp[ic])
      tMaxX[t] = Math.max(dp[ia], dp[ib], dp[ic])
      tMinY[t] = Math.min(dp[ia + 1], dp[ib + 1], dp[ic + 1])
      tMaxY[t] = Math.max(dp[ia + 1], dp[ib + 1], dp[ic + 1])
      tMinZ[t] = Math.min(dp[ia + 2], dp[ib + 2], dp[ic + 2])
      tMaxZ[t] = Math.max(dp[ia + 2], dp[ib + 2], dp[ic + 2])
    }
    let bestSq = Infinity
    for (let v = 0; v < nVerts; v++) {
      const px = sp[3 * v], py = sp[3 * v + 1], pz = sp[3 * v + 2]
      for (let t = 0; t < nTris; t++) {
        const dx = px < tMinX[t] ? tMinX[t] - px : px > tMaxX[t] ? px - tMaxX[t] : 0
        const dy = py < tMinY[t] ? tMinY[t] - py : py > tMaxY[t] ? py - tMaxY[t] : 0
        const dz = pz < tMinZ[t] ? tMinZ[t] - pz : pz > tMaxZ[t] ? pz - tMaxZ[t] : 0
        if (dx * dx + dy * dy + dz * dz >= bestSq) continue
        const ia = 3 * di[3 * t], ib = 3 * di[3 * t + 1], ic = 3 * di[3 * t + 2]
        const dSq = exactPointToTriDistSq(
          px, py, pz,
          dp[ia], dp[ia + 1], dp[ia + 2],
          dp[ib], dp[ib + 1], dp[ib + 2],
          dp[ic], dp[ic + 1], dp[ic + 2]
        )
        if (dSq < bestSq) bestSq = dSq
      }
    }
    return Math.sqrt(bestSq)
  }
  return Math.min(oneWay(a, b), oneWay(b, a))
}

/** Rotates -90° about X (`y -> z`) and slices at `yPlane`. */
function sliceXZAtY(m: Manifold, yPlane: number) {
  return scoped((s) => {
    // rotate([-90, 0, 0]) maps (x, y, z) -> (x, z, -y): slice at z = -yPlane.
    const turned = s.own(m.rotate([-90, 0, 0]))
    const cs = s.own(turned.slice(-yPlane))
    return s.keep(cs)
  })
}

describe("sofa chain & hinge geometry", () => {
  it("builds the default 3-link chain with 3 shells, genus 3/6/3, exact slices, 0.32 clearance, analytic stop angles and axial capture", () => {
    scoped((s) => {
      const chain = s.own(buildChain(wasm, DEFAULT_CHAIN, "export"))
      expect(chain.status()).toBe("NoError")

      const bb = chain.boundingBox()
      expect(bb.min[0]).toBeCloseTo(-15.75, 4) // design: -14.4 - 1.35
      expect(bb.max[0]).toBeCloseTo(14.4, 4) // design
      expect(bb.min[1]).toBeCloseTo(-25, 4) // sketch: L = 50
      expect(bb.max[1]).toBeCloseTo(25, 4) // sketch: L = 50
      expect(bb.min[2]).toBeCloseTo(0, 4) // design
      expect(bb.max[2]).toBeCloseTo(8, 4) // sketch: H = 8

      const rawLinks = chain.decompose()
      for (const l of rawLinks) s.own(l)
      expect(rawLinks.length).toBe(3) // design: 3 shells

      const links = [...rawLinks].sort((a, b) => {
        const ba = a.boundingBox()
        const bbb = b.boundingBox()
        return (ba.min[0] + ba.max[0]) - (bbb.min[0] + bbb.max[0])
      })

      // Rail end 3, interior 6, groove end 3 (design).
      for (const l of links) expect(l.status()).toBe("NoError")
      expect(links.map((l) => l.genus())).toEqual([3, 6, 3]) // design

      const [leftLink, midLink, rightLink] = links

      const layout = chainLayoutX(DEFAULT_CHAIN)
      expect(layout.axisX[0]).toBeCloseTo(-7.2, 6) // design
      expect(layout.axisX[1]).toBeCloseTo(7.2, 6) // design

      // At Y = -12.5: leftLink has a socket (pin Ø2.86), midLink a knuckle (OD 6, bore Ø3.5).
      const pinSlice = s.own(sliceXZAtY(leftLink, -12.5))
      // Circle R2 around the axis: the pin alone, π·1.43² ≈ 6.414 mm² at n = 64.
      const boreDisk = s.own(wasm.CrossSection.circle(1.75, 64))
      const boreAtAxis = s.own(boreDisk.translate([-7.2, 5.0]))
      const pinInBore = s.own(pinSlice.intersect(boreAtAxis))
      expect(pinInBore.area()).toBeCloseTo(6.414, 2) // design: pin section 6.414 mm² at n=64

      const knuckleSlice = s.own(sliceXZAtY(midLink, -12.5))
      const stockInBore = s.own(knuckleSlice.intersect(boreAtAxis))
      expect(stockInBore.area()).toBeLessThan(1e-6) // design: 0 mm² of stock inside nominal bore
      const knuckleDisk = s.own(wasm.CrossSection.circle(3.01, 64))
      const knuckleAtAxis = s.own(knuckleDisk.translate([-7.2, 5.0]))
      const sleeveSection = s.own(knuckleSlice.intersect(knuckleAtAxis))
      // Annulus R3 − R1.75 at n = 64 ≈ 18.62 mm².
      expect(sleeveSection.area()).toBeGreaterThan(18.0) // design: full sleeve wall

      // Relief band at Y = -12.5 + 3.45 (inside 2.50..4.39): leftLink's Ø6 collar against midLink's relief box (axis ± 3.32, z ≥ 1.68).
      const collarSlice = s.own(sliceXZAtY(leftLink, -9.05))
      const collarArea = s.own(collarSlice.intersect(knuckleAtAxis)).area()
      expect(collarArea).toBeCloseTo(Math.PI * 9, 0) // design: solid Ø6 collar (~28.23 mm²)
      const reliefSlice = s.own(sliceXZAtY(midLink, -9.05))
      const midInCollar = s.own(reliefSlice.intersect(knuckleAtAxis)).area()
      expect(midInCollar).toBeLessThan(1e-6) // design: knuckle-side relief clears Ø6 collar

      // Built collar roots vs the chamfered stock beside them (design: 8.428 mm² per root at the sketch bend, 8.422 at 102.5°).
      const collarRoots: Array<{ link: Manifold; axisX: number; protrudeDir: 1 | -1; yStation: number; sign: 1 | -1 }> = []
      for (const yStation of [-12.5, 12.5]) {
        for (const sign of [-1, 1] as const) {
          collarRoots.push({ link: leftLink, axisX: -7.2, protrudeDir: 1, yStation, sign })
          collarRoots.push({ link: midLink, axisX: 7.2, protrudeDir: 1, yStation, sign })
        }
      }
      for (const sign of [-1, 1] as const) {
        collarRoots.push({ link: midLink, axisX: -7.2, protrudeDir: -1, yStation: 0, sign })
        collarRoots.push({ link: rightLink, axisX: 7.2, protrudeDir: -1, yStation: 0, sign })
      }
      expect(collarRoots).toHaveLength(12) // design: 12 collar roots on 3-link chain
      for (const r of collarRoots) {
        const stockSlice = s.own(sliceXZAtY(r.link, r.yStation + r.sign * 4.17))
        const midCollarSlice = s.own(sliceXZAtY(r.link, r.yStation + r.sign * 3.45))
        const protrusion = s.own(midCollarSlice.subtract(stockSlice))
        expect(protrusion.isEmpty()).toBe(false)
        const pb = protrusion.bounds()
        const builtCollarR = r.protrudeDir === 1 ? pb.max[0] - r.axisX : r.axisX - pb.min[0]
        expect(builtCollarR).toBeCloseTo(3.0, 2) // design: Ø6 collar (R = 3.00 mm)
        const builtDisk = s.own(wasm.CrossSection.circle(builtCollarR, 64))
        const diskAtAxis = s.own(builtDisk.translate([r.axisX, 5.0]))
        const collarSection = s.own(midCollarSlice.intersect(diskAtAxis))
        expect(collarSection.area()).toBeCloseTo(28.23, 1) // design: full Ø6 collar at n=64
        const rootOverlap = s.own(collarSection.intersect(stockSlice))
        expect(rootOverlap.area()).toBeCloseTo(8.422, 2) // design: collar-to-stock root overlap with chamfer leg 3.5379
      }

      expect(s.own(leftLink.intersect(midLink)).volume()).toBe(0) // design
      expect(s.own(midLink.intersect(rightLink)).volume()).toBe(0) // design

      const leftMesh = toMeshData(leftLink)
      const midMesh = toMeshData(midLink)
      const rightMesh = toMeshData(rightLink)
      const gapLeft = minMeshDistance(leftMesh, midMesh)
      const gapRight = minMeshDistance(midMesh, rightMesh)
      expect(gapLeft).toBeGreaterThanOrEqual(0.315) // design: minGap ≈ 0.320
      expect(gapLeft).toBeLessThanOrEqual(0.325) // design
      expect(gapRight).toBeGreaterThanOrEqual(0.315) // design: minGap ≈ 0.320
      expect(gapRight).toBeLessThanOrEqual(0.325) // design

      // Rotating rightLink (x > axisX) by -θ lifts it toward the chamfer side.
      const fwdFree = s.own(rotateAboutAxisY(rightLink, 7.2, 5.0, -102.4))
      expect(s.own(midLink.intersect(fwdFree)).volume()).toBeLessThan(1e-6) // design: free at +102.4°

      const fwdHit = s.own(rotateAboutAxisY(rightLink, 7.2, 5.0, -102.6))
      expect(s.own(midLink.intersect(fwdHit)).volume()).toBeGreaterThan(1e-4) // design: collides at +102.6°

      const revFree = s.own(rotateAboutAxisY(rightLink, 7.2, 5.0, 4.5))
      expect(s.own(midLink.intersect(revFree)).volume()).toBeLessThan(1e-6) // design: free at -4.5°

      const revHit = s.own(rotateAboutAxisY(rightLink, 7.2, 5.0, 4.7))
      expect(s.own(midLink.intersect(revHit)).volume()).toBeGreaterThan(1e-4) // design: collides at -4.7°

      // leftLink is at x < axisX, so +θ lifts it.
      const leftFwdFree = s.own(rotateAboutAxisY(leftLink, -7.2, 5.0, 102.4))
      expect(s.own(midLink.intersect(leftFwdFree)).volume()).toBeLessThan(1e-6) // design
      const leftFwdHit = s.own(rotateAboutAxisY(leftLink, -7.2, 5.0, 102.6))
      expect(s.own(midLink.intersect(leftFwdHit)).volume()).toBeGreaterThan(1e-4) // design
      const leftRevFree = s.own(rotateAboutAxisY(leftLink, -7.2, 5.0, -4.5))
      expect(s.own(midLink.intersect(leftRevFree)).volume()).toBeLessThan(1e-6) // design
      const leftRevHit = s.own(rotateAboutAxisY(leftLink, -7.2, 5.0, -4.7))
      expect(s.own(midLink.intersect(leftRevHit)).volume()).toBeGreaterThan(1e-4) // design

      const shiftPlusY = s.own(rightLink.translate([0, 0.45, 0]))
      expect(s.own(midLink.intersect(shiftPlusY)).volume()).toBeGreaterThan(0.1) // design: captured by shoulders
      const shiftMinusY = s.own(rightLink.translate([0, -0.45, 0]))
      expect(s.own(midLink.intersect(shiftMinusY)).volume()).toBeGreaterThan(0.1) // design

      const raw = toMeshData(chain)
      expect(cleanPath(raw, chain.volume())).toBe("fast")
      const exported = exportMesh(chain, wasm, "operations", true)
      expect(exported.warning).toBeUndefined()
      expect(meshDefects(exported.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
      expect(countMeshShells(exported.mesh)).toBe(3) // design: 3 shells preserved through exportMesh

      const bytes = toThreeMf([{ name: "Aba articulada", mesh: exported.mesh }])
      const pkg = readThreeMf(bytes)
      expect(pkg.objects.length).toBe(1)
      expect(pkg.objects[0].name).toBe("Aba articulada")
      expect(meshDefects(pkg.objects[0].mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
      expect(countMeshShells(pkg.objects[0].mesh)).toBe(3) // design: 3 shells preserved through 3MF
    })
  })

  it("exports Conjunto (1 tray + 2 chains) into one 3MF laid flat on z = 0 without overlap", () => {
    scoped((s) => {
      const tray = s.own(buildTray(wasm, DEFAULT_TRAY, "preview"))
      const chain = s.own(buildChain(wasm, DEFAULT_CHAIN, "preview"))
      const trayExp = exportMesh(tray, wasm, "operations", true)
      const chainExp = exportMesh(chain, wasm, "operations", true)
      const layout = planSetLayout(DEFAULT_TRAY, DEFAULT_CHAIN, DEFAULT_BED_AREA)
      expect(layout.ok).toBe(true)
      if (!layout.ok) return

      const bytes = toThreeMf(
        layout.items.map((item) => ({
          name: item.name,
          mesh: item.kind === "tray" ? trayExp.mesh : chainExp.mesh,
          transform: item.transform,
        })),
        { title: "Suporte de braço de sofá — Conjunto" }
      )
      const pkg = readThreeMf(bytes)
      expect(pkg.items.map((i) => i.name)).toEqual(["Bandeja", "Aba articulada 1", "Aba articulada 2"])

      const boxes = pkg.items.map((item) => {
        const b = placedBounds(item.mesh, item.transform)
        expect(b.min[2]).toBeCloseTo(0, 4) // flat on z = 0
        expect(b.max[2]).toBeCloseTo(8, 4)
        return b
      })

      // ≥ 6 mm apart in XY.
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]
          const b = boxes[j]
          const sepX = Math.max(b.min[0] - a.max[0], a.min[0] - b.max[0])
          const sepY = Math.max(b.min[1] - a.max[1], a.min[1] - b.max[1])
          expect(Math.max(sepX, sepY)).toBeGreaterThanOrEqual(6 - 1e-3)
        }
      }

      // 260 × 260 bed.
      const totalX = Math.max(...boxes.map((b) => b.max[0])) - Math.min(...boxes.map((b) => b.min[0]))
      const totalY = Math.max(...boxes.map((b) => b.max[1])) - Math.min(...boxes.map((b) => b.min[1]))
      expect(totalX).toBeLessThanOrEqual(260 + 1e-3)
      expect(totalY).toBeLessThanOrEqual(260 + 1e-3)

      // Tray 1 shell, each chain copy 3.
      expect(pkg.objects.length).toBe(3)
      expect(pkg.items.map((i) => countMeshShells(i.mesh))).toEqual([1, 3, 3])
    })
  })

  it("proves collar-blank + pocket + embedded pin equals the revolved stepped pin+collar solid", () => {
    scoped((s) => {
      const d = chainDims(DEFAULT_CHAIN)
      const stepped = s.own(buildPinWithCollarsTemplate(wasm, d, 64))
      const shiftedStepped = s.own(stepped.translate([0, 0, 5]))
      const blank = s.own(buildCollarBlankTemplate(wasm, d, 64))
      const shiftedBlank = s.own(blank.translate([0, 0, 5]))
      const pocket = s.own(buildOpenTopBox(wasm, d, 0, 0, 2.82)) // design: socket half-length 2.5 + 0.32
      const cutCollars = s.own(shiftedBlank.subtract(pocket))
      const pin = s.own(buildPinTemplate(wasm, d, 64))
      const shiftedPin = s.own(pin.translate([0, 0, 5]))
      const built = s.own(cutCollars.add(shiftedPin))

      expect(xorVolume(shiftedStepped, built)).toBeLessThan(1e-6)
      expect(built.genus()).toBe(shiftedStepped.genus())
    })
  })

  it("deep: link count sweep 2–12 and length sweep 40–400 at both resolutions", { tags: ["deep"] }, () => {
    for (const q of ["preview", "export"] as const) {
      for (let n = 2; n <= 12; n++) {
        scoped((s) => {
          const m = s.own(buildChain(wasm, { ...DEFAULT_CHAIN, linkCount: n }, q))
          expect(m.status()).toBe("NoError")
          const parts = m.decompose()
          for (const p of parts) s.own(p)
          expect(parts.length).toBe(n)
          const sorted = [...parts].sort((a, b) => a.boundingBox().min[0] - b.boundingBox().min[0])
          const expectedGenus = Array.from({ length: n }, (_, i) => (i === 0 || i === n - 1 ? 3 : 6))
          expect(sorted.map((p) => p.genus())).toEqual(expectedGenus)
          const exp = exportMesh(m, wasm, "operations", true)
          expect(exp.warning).toBeUndefined()
          expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
          expect(countMeshShells(exp.mesh)).toBe(n)

          // All 11 joints at export resolution (design: +102.465° / -4.582°).
          if (q === "export" && n === 12) {
            const { axisX } = chainLayoutX({ ...DEFAULT_CHAIN, linkCount: 12 })
            expect(axisX).toHaveLength(11)
            for (let j = 0; j < axisX.length; j++) {
              const left = sorted[j]
              const right = sorted[j + 1]
              const ax = axisX[j]
              expect(s.own(left.intersect(right)).volume()).toBe(0)
              const fwdFree = s.own(rotateAboutAxisY(right, ax, 5.0, -102.4))
              expect(s.own(left.intersect(fwdFree)).volume()).toBeLessThan(1e-6)
              const fwdHit = s.own(rotateAboutAxisY(right, ax, 5.0, -102.6))
              expect(s.own(left.intersect(fwdHit)).volume()).toBeGreaterThan(1e-4)
              const revFree = s.own(rotateAboutAxisY(right, ax, 5.0, 4.5))
              expect(s.own(left.intersect(revFree)).volume()).toBeLessThan(1e-6)
              const revHit = s.own(rotateAboutAxisY(right, ax, 5.0, 4.7))
              expect(s.own(left.intersect(revHit)).volume()).toBeGreaterThan(1e-4)
            }
          }
        })
      }
      for (const length of [40, 100, 200, 400]) {
        scoped((s) => {
          const m = s.own(buildChain(wasm, { ...DEFAULT_CHAIN, length }, q))
          expect(m.status()).toBe("NoError")
          const parts = m.decompose()
          for (const p of parts) s.own(p)
          expect(parts.length).toBe(3)
          const exp = exportMesh(m, wasm, "operations", true)
          expect(exp.warning).toBeUndefined()
          expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
        })
      }
    }
  })
})
