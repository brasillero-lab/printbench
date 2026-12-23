import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { cleanPath, exportMesh, isClosedManifold, manifoldRebuilder, toMeshData } from "@/shared/geometry/mesh"
import { xorVolume } from "@/shared/test/geometry"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "./resolution"
import {
  DEFAULT_BIN,
  binAdvisories,
  binChecks,
  binExtent,
  binPatternCounts,
  binPatternPlan,
  binTall,
  buildBin,
  cavityContext,
  setWallMode,
  tallContext,
  vaseModeChecks,
  withDividerCutout,
  withWallCutout,
  type BinParams,
} from "./bin"
import { canFileSorter, fileSorterIssue, withFileSorter } from "./fileSorter"
import { DEFAULT_POCKET_ITEM } from "./pockets"
import { splitLeaf, walls, withIds, type Layout } from "./layout"
import { applyPatch } from "./project/diagnostics"
import { vaseActivation } from "./project/modes"
import { decodeBinParams } from "./project/schema"
import { DEFAULT_FLOOR_PATTERN, DEFAULT_WALL_PATTERN } from "./patterns"
import { raisedBottom } from "./tall"
import { buildBinParts } from "./vase"

// 2 × 3 × 3, lip: outer 83.5 × 125.5 (spec: 42·n − 0.5), wall 0.95, body top 21, lip 4.4 − 0.6 truncation → rim 24.8.
// Quick start: divider 3, Y split in 3 → cavity 123.6, slots (123.6 − 2·3) / 3 = 39.2, walls
// at y = −61.8 + 39.2 + 1.5 = −21.1 and +21.1. Blades end 0.475 − 0.02 inside the outer wall: x ∈ ±41.255 (82.51 long),
// 3 − 2·0.02 = 2.96 thick. Raised sides: x ∈ ±(41.75 − 3.75 − 0.475) = ±37.525 (75.05 long), 3 thick.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = (m: Manifold) => {
  owned.push(m)
  return m
}

const CUP: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 3 }
const SORTER = withFileSorter(CUP)
const tall = (p: BinParams, patch: Partial<NonNullable<BinParams["tall"]>>): BinParams => ({ ...p, tall: { ...p.tall!, ...patch } })
const noSides = (p: BinParams) => tall(p, { sides: { front: false, back: false, left: false, right: false } })
function fixedOf(p: BinParams): BinParams {
  const { tall: _t, ...rest } = p
  void _t
  return { ...rest, wallModes: {} }
}
const texts = (p: BinParams) => binChecks(p).map((c) => messageText(c.message))
const area = (m: Manifold, z: number) => {
  const cs = m.slice(z)
  const a = cs.area()
  cs.delete()
  return a
}
const below = (m: Manifold, z: number) => own(m.trimByPlane([0, 0, -1], -z))

describe("quick start (Organizador de pastas)", () => {
  it("one slot per cell along Y, all walls tall, front and back raised, divider 3", () => {
    expect(canFileSorter(CUP)).toBe(true)
    expect(canFileSorter(SORTER)).toBe(false)
    expect(SORTER.dividerThickness).toBe(3)
    const ws = walls(SORTER.layout, cavityContext(SORTER))
    expect(ws.map((w) => [w.axis, w.pos])).toEqual([
      ["y", expect.closeTo(-21.1, 9)],
      ["y", expect.closeTo(21.1, 9)],
    ])
    expect(ws.map((w) => SORTER.wallModes[w.id])).toEqual(["tall", "tall"])
    expect(SORTER.tall?.sides).toEqual({ front: true, back: true, left: false, right: false })
    expect(texts(SORTER)).toEqual([])
  })

  it("the plan: pivot at the rim, blades into the outer walls, both ends free", () => {
    const plan = binTall(SORTER)
    expect(plan.pivot).toBeCloseTo(24.8, 9)
    expect(plan.blades.map((b) => [b.u0, b.u1, b.ends])).toEqual([
      [expect.closeTo(-41.255, 9), expect.closeTo(41.255, 9), ["free", "free"]],
      [expect.closeTo(-41.255, 9), expect.closeTo(41.255, 9), ["free", "free"]],
    ])
    expect(plan.raised.map((r) => [r.side, r.u0, r.u1])).toEqual([
      ["front", expect.closeTo(-37.525, 9), expect.closeTo(37.525, 9)],
      ["back", expect.closeTo(-37.525, 9), expect.closeTo(37.525, 9)],
    ])
    expect(binExtent(SORTER)).toEqual({ x: 83.5, y: 125.5, z: 70 })
  })

  it("notes: nothing stacks; free height 70 − 24.8 = 45.2 over 3 mm is under 50 / 3", () => {
    const notes = binAdvisories(SORTER).filter((c) => c.rule === "bin.tall")
    expect(notes.map((c) => c.instance)).toEqual(["stack"])
    const thin = binAdvisories({ ...SORTER, dividerThickness: 2 }).find((c) => c.instance === "stiffness")
    expect(thin && messageText(thin.message)).toBe("Placas de 2 mm subindo 45,2 mm acima da borda dobram com facilidade (3 mm aguentam 50 mm).")
    expect(thin && messageText(thin.message, "en")).toBe("2 mm plates rising 45,2 mm above the rim bend easily (3 mm holds up to 50 mm).")
  })
})

describe("quick start on every bin size", () => {
  it("1 to 4 cells each way, 2 to 6 u: enabled, and the result has no error", () => {
    for (const cellsX of [1, 2, 3, 4]) {
      for (const cellsY of [1, 2, 3, 4]) {
        for (const heightUnits of [2, 3, 4, 5, 6]) {
          const p: BinParams = { ...DEFAULT_BIN, cellsX, cellsY, heightUnits }
          expect(canFileSorter(p)).toBe(true)
          expect([cellsX, cellsY, heightUnits, fileSorterIssue(p)]).toEqual([cellsX, cellsY, heightUnits, null])
          expect(binChecks(withFileSorter(p)).filter((c) => (c.severity ?? "error") === "error")).toEqual([])
        }
      }
    }
  })

  it("1 cell wide: the top inset shrinks to a third of the raised side, 41.5 − 2·4.225 = 33.05 → 11", () => {
    expect(withFileSorter({ ...CUP, cellsX: 1 }).tall?.topInset).toBe(11)
    expect(SORTER.tall?.topInset).toBe(20)
  })

  it("a taller cup raises the top 45 above the rim: 6 u → 42 + 3.8 + 45 = 90.8 → 91", () => {
    expect(withFileSorter({ ...CUP, heightUnits: 6 }).tall?.top).toBe(91)
    expect(SORTER.tall?.top).toBe(70)
  })

  it("no fit: disabled with the reason (1 u: no room for walls above the floor)", () => {
    const issue = fileSorterIssue({ ...CUP, heightUnits: 1 })
    expect(issue?.map((m) => messageText(m))).toEqual(["Não há altura para divisórias acima do piso."])
  })

  it("no room for the divider fillet: the reason comes with its advice", () => {
    const issue = fileSorterIssue({ ...DEFAULT_BIN, cellsX: 1, dividerFilletMode: "custom", pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: -13, depth: 6 }] })
    expect(issue?.map((m) => messageText(m)).at(-1)).toMatch(/^Desligue o filete/)
    expect(issue?.map((m) => messageText(m, "en")).join(" ")).toMatch(/fillet/)
    expect(issue).toHaveLength(2)
  })
})

describe("the solid", () => {
  it("closed, genus 0, 70 tall, inside the bin's footprint; slices at the key heights", () => {
    const m = own(buildBin(wasm, SORTER, EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const bb = m.boundingBox()
    expect(bb.max[2]).toBeCloseTo(70, 6)
    expect([bb.min[0], bb.max[0], bb.min[1], bb.max[1]].map((v) => Math.abs(v))).toEqual([41.75, 41.75, 62.75, 62.75].map((v) => expect.closeTo(v, 6)))
    expect(area(m, 30)).toBeCloseTo(2 * 82.51 * 2.96 + 2 * 75.05 * 3, 6)
    // On the ramps (z_end = 70 − 20·tan 45° = 50): each end 10 shorter at z = 60.
    expect(area(m, 60)).toBeCloseTo(2 * 62.51 * 2.96 + 2 * 55.05 * 3, 6)
    expect(area(m, 70.1)).toBe(0)
  })

  it("the joint: the blade overlaps its wall by volume without changing the cup", () => {
    const p = noSides(SORTER)
    const t = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    const f = own(buildBin(wasm, fixedOf(p), EXPORT_RESOLUTION))
    // Fixed walls end at the stacking seat 21 − 0.35 = 20.65; the blades start 1 lower, inside them.
    expect(binTall(p).bladeBottom).toBeCloseTo(19.65, 6)
    expect(xorVolume(below(t, 20.6), below(f, 20.6))).toBeLessThan(1e-6)
    expect(area(t, 20.6) - area(f, 20.6)).toBeCloseTo(0, 6)
    // Just above it, in the lip's support chamfer (inset 0.95 + (20.7 − 19.35) = 2.3): blades 2 × (83.5 − 2·2.3) × 2.96.
    expect(area(t, 20.7) - area(f, 20.7)).toBeCloseTo(2 * 78.9 * 2.96, 6)
    expect(area(f, 24.81)).toBe(0)
    expect(area(t, 24.81)).toBeCloseTo(2 * 82.51 * 2.96, 6)
  })

  it("leans from the rim: at z = 40 the blade is centred (40 − 24.8)·tan 15° further back", () => {
    const p = tall(noSides(SORTER), { tilt: 15 })
    expect(texts(p)).toEqual([])
    const m = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    expect(m.genus()).toBe(0)
    const cs = m.slice(40)
    const centres = cs.toPolygons().map((poly) => {
      const ys = poly.map((v) => v[1])
      return (Math.min(...ys) + Math.max(...ys)) / 2
    })
    cs.delete()
    expect(centres.sort((a, b) => a - b)).toEqual([-21.1 + 15.2 * Math.tan(Math.PI / 12), 21.1 + 15.2 * Math.tan(Math.PI / 12)].map((v) => expect.closeTo(v, 6)))
    // Below the rim nothing leans; the lean side's kink sits 1.48·tan 7.5° = 0.195 under it. The tilted blade is an
    // intersection, so its vertical part differs from the upright extrusion by float noise only (~4e-6 mm³).
    expect(xorVolume(below(m, 24.6), below(own(buildBin(wasm, noSides(SORTER), EXPORT_RESOLUTION)), 24.6))).toBeLessThan(1e-4)
  })

  it("export integrity, upright and tilted, both qualities: fast path, closed, no warning", () => {
    for (const p of [SORTER, tall(SORTER, { tilt: 15 }), tall(SORTER, { tilt: -30 }), { ...SORTER, lip: false }]) {
      for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
        const m = own(buildBin(wasm, p, res))
        expect(cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))).toBe("fast")
        const { mesh, warning } = exportMesh(m, wasm, "operations")
        expect(warning).toBeUndefined()
        expect(isClosedManifold(mesh)).toBe(true)
      }
    }
  })

  it("a removable plate ending on a tall wall still drops in from above, past the blades' top", () => {
    const p0 = noSides(withFileSorter({ ...CUP, cellsX: 3, cellsY: 2 }))
    const layout = withIds(splitLeaf(p0.layout, [0], "x", 0, cavityContext(p0)))
    const w = walls(layout, cavityContext({ ...p0, layout })).find((x) => x.axis === "x")!
    const p = setWallMode({ ...p0, layout }, w.id, "removable")
    expect(texts(p)).toEqual([])
    const [body, plate] = buildBinParts(wasm, p, PREVIEW_RESOLUTION).map((part) => own(part.solid))
    expect(plate).toBeDefined()
    let worst = 0
    for (let dz = 0; plate.boundingBox().min[2] + dz <= 70.5; dz += 0.5) {
      const moved = own(plate.translate([0, 0, dz]))
      worst = Math.max(worst, own(body.intersect(moved)).volume())
    }
    expect(worst).toBeLessThan(1e-6)
  })

  it("defaults reproduce today's bins: the tall settings alone change nothing", () => {
    const p = fixedOf(SORTER)
    const a = own(buildBin(wasm, p, PREVIEW_RESOLUTION))
    const b = own(buildBin(wasm, { ...p, tall: noSides(SORTER).tall }, PREVIEW_RESOLUTION))
    expect(b.numTri()).toBe(a.numTri())
    expect(xorVolume(a, b)).toBe(0)
  })
})

describe("refusals", () => {
  const raisedBack = "Divisória alta em Y = 82,9 mm inclinada encosta na parede alta trás."
  it.each<[string, BinParams, string]>([
    ["solid", { ...SORTER, solid: true }, "Caixa sólida não tem divisórias altas."],
    ["rounded floor", { ...SORTER, floorFillet: 2 }, "Divisórias altas ainda não combinam com o fundo arredondado."],
    ["sliding lid", { ...SORTER, slidingLid: true }, "A tampa deslizante passa por cima da caixa; as divisórias altas a bloqueiam."],
    ["top at the rim", tall(SORTER, { top: 24.8 }), "As divisórias altas precisam passar da borda da caixa (24,8 mm)."],
    // 40 − 20·tan 45° = 20 < 24.8.
    ["ramp below the rim", tall(SORTER, { top: 40 }), "O topo das divisórias altas desce abaixo da borda nas pontas: reduza o recuo ou o ângulo, ou aumente a altura."],
    // End corner: (50 − 24.8) / tan 22.5° = 60.8; ramp 20√2 / (2·tan 22.5°) = 34.1; flat 42.51 / (2·tan 22.5°) = 51.3; raised 35.05 / … = 42.3.
    ["radius", tall(SORTER, { topRadius: 40 }), "Raio do topo grande demais para a parte acima da borda (máx. 34,14 mm)."],
    ["tilt", tall(SORTER, { tilt: 46 }), "Inclinação acima de 45° imprime com balanço demais."],
    ["thin", { ...SORTER, dividerThickness: 0.8 }, "Divisórias altas precisam de pelo menos 0,9 mm de espessura."],
    // 21.1 + 45.2·tan 45° + 1.48/cos 45° = 68.39 > 62.75 − 3.475.
    ["lean onto the raised back", tall(SORTER, { tilt: 45 }), raisedBack],
  ])("%s", (_name, p, text) => {
    expect(texts(p)).toContain(text)
  })

  it("lean out of the footprint: 21.1 + 45.2 + 1.48 / cos 45° = 68.393 past 62.75 − 3.75 − 0.475 = 58.525", () => {
    const p = tall(noSides(SORTER), { tilt: 45 })
    expect(texts(p)).toEqual(["Divisória alta em Y = 82,9 mm inclinada sai da caixa no topo (9,87 mm além)."])
  })

  it("an upright plate against a raised side", () => {
    // 2 × 2 quick start, divider 6, the wall dragged back: slots 70.6 / 5, wall at y = −40.8 + 70.6 + 3 = 32.8, its back
    // face at 35.8, past the raised back's inner face 41.75 − 0.475 − 6 = 35.275.
    const s = { ...withFileSorter({ ...CUP, cellsY: 2 }), dividerThickness: 6 }
    const p: BinParams = { ...s, layout: { ...s.layout, weights: [70.6, 5] } as Layout }
    expect(walls(p.layout, cavityContext(p))[0].pos).toBeCloseTo(32.8, 9)
    expect(texts(p)).toEqual(["Divisória alta em Y = 73,6 mm encosta na parede alta trás."])
    const q: BinParams = { ...s, layout: { ...s.layout, weights: [5, 70.6] } as Layout }
    expect(texts(q)).toEqual(["Divisória alta em Y = 8 mm encosta na parede alta frente."])
    // A slot of 6 leaves 0.025 between the faces: accepted.
    expect(texts({ ...s, layout: { ...s.layout, weights: [69.6, 6] } as Layout })).toEqual([])
  })

  it("near a corner: a 2 mm slot puts the plate on the rounded corner", () => {
    const p0: BinParams = { ...CUP, dividerThickness: 3 }
    const layout: Layout = withIds({ kind: "split", axis: "y", weights: [2, 118.6], children: [{ kind: "leaf" }, { kind: "leaf" }] })
    const w = walls(layout, cavityContext({ ...p0, layout }))[0]
    const p = setWallMode({ ...p0, layout }, w.id, "tall")
    expect(texts(p)).toEqual(["Divisória alta em Y = 3,5 mm perto demais da parede: cai no canto arredondado."])
  })

  it("a tall wall ending on another tall wall, or on a removable one", () => {
    let layout = splitLeaf(withIds(CUP.layout), [], "y", 0, cavityContext(SORTER))
    layout = splitLeaf(layout, [1], "x", 0, cavityContext(SORTER))
    const p0: BinParams = { ...CUP, dividerThickness: 3, layout }
    const [a, b] = walls(layout, cavityContext(p0))
    const both = setWallMode(setWallMode(p0, a.id, "tall"), b.id, "tall")
    expect(texts(both)).toEqual(["Uma divisória alta não pode terminar em outra divisória alta."])
    const onPlate = setWallMode(setWallMode(p0, a.id, "removable"), b.id, "tall")
    expect(texts(onPlate)).toContain("Uma divisória alta não pode terminar numa divisória removível.")
  })

  it("removable walls: refused with a tilt, and ending on a raised side", () => {
    let layout = splitLeaf(withIds(SORTER.layout), [0], "x", 0, cavityContext(SORTER))
    const p0 = { ...SORTER, layout: withIds(layout) }
    const plate = walls(p0.layout, cavityContext(p0)).find((w) => w.axis === "x")!
    const p = setWallMode(p0, plate.id, "removable")
    expect(texts(p)).toContain("Uma divisória removível não pode terminar na parede alta frente.")
    layout = p.layout
    expect(texts(tall({ ...noSides(p), layout }, { tilt: 10 }))).toContain("Com divisórias altas inclinadas as placas removíveis não entram por cima.")
  })

  it("cutouts: on a raised side, under a blade's end, and in a tall wall", () => {
    expect(texts(withWallCutout(SORTER, "front", { enabled: true }))).toContain("O recorte da parede frente corta a parede alta.")
    // Left cutout: a third of 123.6 centred, y ∈ ±20.6, under the blade at y ∈ 21.1 ± 1.5.
    expect(texts(withWallCutout(SORTER, "left", { enabled: true }))).toContain(
      "O recorte da parede esquerda passa sob a ponta da divisória alta em y = 82,9 mm (ela ficaria sem apoio)."
    )
    const w = walls(SORTER.layout, cavityContext(SORTER))[0]
    expect(texts(withDividerCutout(SORTER, w.id, { enabled: true }))).toContain("Recorte em divisória alta ainda não é suportado.")
  })

  it("vase mode, and its repair turns the walls fixed and the raised sides off in one patch", () => {
    expect(vaseModeChecks({ ...SORTER, vaseMode: true }).map((c) => messageText(c.message))).toContain("O modo vaso não suporta divisórias altas.")
    const act = vaseActivation(SORTER)
    expect(act.blockers).toEqual([])
    expect(act.changes.map((c) => `${messageText(c.label)}: ${messageText(c.from)} → ${messageText(c.to)}`)).toEqual(["Paredes altas: frente, trás → nenhuma", "Divisória 1: alta → fixa", "Divisória 2: alta → fixa"])
    expect(act.changes.map((c) => `${messageText(c.label, "en")}: ${messageText(c.from, "en")} → ${messageText(c.to, "en")}`)).toEqual(["Tall walls: front, back → none", "Divider 1: tall → fixed", "Divider 2: tall → fixed"])
    const on = applyPatch({ kind: "bin", params: SORTER }, act.patch).params as BinParams
    expect(on.vaseMode).toBe(true)
    expect(on.wallModes).toEqual({})
    expect(on.tall?.sides).toEqual({ front: false, back: false, left: false, right: false })
    expect(vaseModeChecks(on)).toEqual([])
  })
})

describe("saved format", () => {
  it("a bin saved before the tall dividers decodes unchanged; the new values decode; bad ones are refused", () => {
    const old = JSON.parse(JSON.stringify(DEFAULT_BIN))
    expect(decodeBinParams(old)).toEqual(DEFAULT_BIN)
    const saved = JSON.parse(JSON.stringify(SORTER))
    expect(decodeBinParams(saved)).toEqual(SORTER)
    expect(() => decodeBinParams({ ...saved, tall: { ...saved.tall, top: "70" } })).toThrow()
    expect(() => decodeBinParams({ ...saved, wallModes: { c2: "high" } })).toThrow()
  })
})

describe("sweep (deep)", () => {
  it("every accepted combination builds closed, genus 0, and exports by the fast path in both qualities", { tags: ["deep"], timeout: 1_800_000 }, () => {
    const lips: Partial<BinParams>[] = [
      { lip: true, lipStyle: "normal" },
      { lip: true, lipStyle: "reduced" },
      { lip: true, lipStyle: "minimum" },
      { lip: true, lipStyle: "normal", lipTop: "rounded" },
      { lip: true, lipStyle: "normal", lipNotches: true },
      { lip: false },
    ]
    const sideSets = [
      { front: false, back: false, left: false, right: false },
      { front: true, back: true, left: false, right: false },
      { front: true, back: true, left: true, right: true },
    ]
    const bases: BinParams[] = [SORTER, withFileSorter({ ...CUP, cellsY: 1, heightUnits: 2 })]
    const plated = (() => {
      const p0 = withFileSorter({ ...CUP, cellsX: 3, cellsY: 2 })
      const layout = withIds(splitLeaf(p0.layout, [0], "x", 0, cavityContext(p0)))
      const w = walls(layout, cavityContext({ ...p0, layout })).find((x) => x.axis === "x")!
      return setWallMode({ ...p0, layout }, w.id, "removable")
    })()
    const failures: string[] = []
    let built = 0
    for (const base of [...bases, plated]) {
      for (const lip of lips) {
        for (const floor of [{ floorStyle: "solid" as const }, { floorStyle: "lite" as const }]) {
          for (const tilt of [0, 20, -30]) {
            for (const sides of sideSets) {
              for (const holes of ["none", "magnet+screw"] as const) {
                const p: BinParams = { ...base, ...lip, ...floor, holes, tall: { ...base.tall!, tilt, sides } }
                if (binChecks(p).some((c) => (c.severity ?? "error") === "error")) continue
                const name = JSON.stringify({ base: bases.indexOf(base), lip, floor, tilt, sides, holes })
                for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
                  try {
                    const m = buildBin(wasm, p, res)
                    built++
                    const ok = m.status() === "NoError" && m.genus() === 0
                    const path = cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))
                    const { warning } = exportMesh(m, wasm, "operations")
                    m.delete()
                    // Rounded lip top on the lite floor leaves Float32 needles, fixed walls too; the split path exports them.
                    const known = p.lipTop === "rounded" && p.floorStyle === "lite" && path === "split"
                    if (!ok || (path !== "fast" && !known) || warning) failures.push(`${name} ${res.arcStepDeg}: ok=${ok} path=${path} ${warning ?? ""}`)
                  } catch (e) {
                    failures.push(`${name} ${res.arcStepDeg}: ${String(e)}`)
                  }
                }
              }
            }
          }
        }
      }
    }
    console.log(`tall sweep: ${built} builds`)
    expect(failures).toEqual([])
  })
})

describe("with the pattern engine", () => {
  // Raised side's support: 45° from 3t/4 inside the wall, crossing the wall face at 21 − (3.475 − 0.95) = 18.475; its
  // section starts 1 below 18.475 − 0.95/4: z = 17.2375.
  const RAISED_BOTTOM = 17.2375
  const walled = (p: BinParams, patch: Partial<BinParams["wallPattern"]> = {}): BinParams => ({ ...p, wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, ...patch } })

  it("divider patterns skip tall walls and keep the fixed ones", () => {
    const [a, b] = walls(SORTER.layout, cavityContext(SORTER))
    const p = walled(setWallMode(SORTER, a.id, "fixed"), { dividers: true, sides: { front: false, back: false, left: false, right: false } })
    expect(texts(p)).toEqual([])
    const keys = new Set(binPatternPlan(p).filter((f) => f.kind === "divider").map((f) => f.key))
    expect([...keys]).toEqual([a.id])
    expect(keys.has(b.id)).toBe(false)
    expect(binPatternCounts(p).dividers).toBeGreaterThan(0)
  })

  it("a raised side keeps its wall pattern below its support; the plate and the joint are never cut", () => {
    expect(raisedBottom(tallContext(SORTER), 70)).toBeCloseTo(RAISED_BOTTOM, 9)
    // Hex 4 (4.62 point to point) fits the band 7 + 2 … 17.2375 − 2.
    const p = walled(SORTER, { size: 4 })
    expect(texts(p)).toEqual([])
    const front = binPatternPlan(p).filter((f) => f.kind === "wall" && f.key === "front")
    expect(front.reduce((n, f) => n + f.layout.holes.length, 0)).toBeGreaterThan(0)
    for (const v of front.flatMap((f) => f.layout.holes.flat())) expect(v[1]).toBeLessThanOrEqual(RAISED_BOTTOM - 2 + 1e-9)
    const holed = own(buildBin(wasm, p, EXPORT_RESOLUTION))
    const plain = own(buildBin(wasm, SORTER, EXPORT_RESOLUTION))
    expect(holed.volume()).toBeLessThan(plain.volume() - 1)
    const above = (m: Manifold) => own(m.trimByPlane([0, 0, 1], RAISED_BOTTOM))
    expect(xorVolume(above(holed), above(plain))).toBeLessThan(1e-6)
    expect(area(holed, 30)).toBeCloseTo(2 * 82.51 * 2.96 + 2 * 75.05 * 3, 6)
    expect(holed.genus()).toBe(plain.genus() + binPatternCounts(p).walls)
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const m = own(buildBin(wasm, p, res))
      expect(cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))).toBe("fast")
      expect(exportMesh(m, wasm, "operations").warning).toBeUndefined()
    }
  })

  it("tall-wall junctions are keep-outs on the outer walls: holes stay 2 from the walls at y = ±21.1 (3 thick)", () => {
    const p = walled(SORTER)
    const left = binPatternPlan(p).filter((f) => f.kind === "wall" && f.key === "left")
    expect(left.reduce((n, f) => n + f.layout.holes.length, 0)).toBeGreaterThan(0)
    for (const [u] of left.flatMap((f) => f.layout.holes.flat())) {
      for (const pos of [-21.1, 21.1]) expect(Math.abs(u - pos)).toBeGreaterThanOrEqual(1.5 + 2 - 1e-9)
    }
  })

  it("the sieve keeps out of a raised side's support when it reaches the floor holes", () => {
    // 2 u, floor 11: the support starts at 14 − 3.7625 = 10.2375, under the holes' top 11 + 0.5.
    const q: BinParams = { ...withFileSorter({ ...CUP, heightUnits: 2, floorTop: 11 }), floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true } }
    expect(texts(q)).toEqual([])
    const kept = binPatternPlan(q).flatMap((f) => f.face.keepOut)
    const spans = kept.filter((k) => k.kind === "polygon").map((k) => (k.kind === "polygon" ? k.points.map((v) => v[1]) : []))
    expect(spans.some((ys) => Math.abs(Math.min(...ys) + 62.75) < 1e-9 && Math.abs(Math.max(...ys) + 62.75 - 3.475) < 1e-9)).toBe(true)
    expect(spans.some((ys) => Math.abs(Math.max(...ys) - 62.75) < 1e-9 && Math.abs(Math.min(...ys) - 62.75 + 3.475) < 1e-9)).toBe(true)
    const m = own(buildBin(wasm, q, PREVIEW_RESOLUTION))
    expect(m.status()).toBe("NoError")
    // The default 3 u sorter's support (17.2375) is far above the holes: no keep-out.
    const s3 = binPatternPlan({ ...SORTER, floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true } }).flatMap((f) => f.face.keepOut)
    expect(s3.some((k) => k.kind === "polygon" && Math.abs(Math.min(...k.points.map((v) => v[1])) + 62.75) < 1e-9)).toBe(false)
  })
})
