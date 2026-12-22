import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { placedBounds, readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_CUP, DEFAULT_FIT, DEFAULT_HOOK, DEFAULT_SHELF, type Accessory } from "../core/params"
import { buildExport, buildJob, loadLabelFont } from "./build"
import { failureMessages } from "./failure"
import { previewJobs } from "./jobs"
import type { Bed } from "./protocol"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadLabelFont()
})

const BED: Bed = [260, 260]

/** The text the editor shows for what `run` throws, in `locale`. */
function failureText(run: () => unknown, locale: "pt-BR" | "en" = "pt-BR"): string {
  try {
    run()
  } catch (err) {
    return failureMessages(err).map((m) => messageText(m, locale)).join(" ")
  }
  throw new Error("did not throw")
}

function shells(mesh: { positions: Float32Array; indices: Uint32Array }): number {
  const m = rawManifold(wasm, mesh, "untrusted", true)
  try {
    const parts = m.decompose()
    const n = parts.length
    parts.forEach((p) => p.delete())
    return n
  } finally {
    m.delete()
  }
}

describe("export", () => {
  const cases: [Accessory, string, string][] = [
    [{ kind: "hook", fit: DEFAULT_FIT, hook: DEFAULT_HOOK }, "Gancho compatível com SKÅDIS", "gancho-compativel-skadis-35mm.3mf"],
    [{ kind: "cup", fit: DEFAULT_FIT, cup: DEFAULT_CUP }, "Pote compatível com SKÅDIS", "pote-compativel-skadis-75x60x70.3mf"],
    [{ kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }, "Prateleira compatível com SKÅDIS", "prateleira-compativel-skadis-110x65.3mf"],
    [
      { kind: "test", fit: DEFAULT_FIT },
      "Corpo de prova L4,5 F0,3 (língua 4,5 mm, folga 0,3 mm)",
      "corpo-de-prova-skadis-l4_5-f0_3.3mf",
    ],
  ]
  for (const [acc, name, file] of cases) {
    it(`${acc.kind}: one named, closed shell, laid on z = 0 in print orientation`, () => {
      const out = buildExport(wasm, { kind: "part", acc, format: "3mf", bed: BED })
      expect(out.file.filename).toBe(file)
      expect(out.warning).toBeUndefined()
      const pkg = readThreeMf(out.file.data)
      expect(pkg.items).toHaveLength(1)
      expect(pkg.items[0].name).toBe(name)
      const mesh = pkg.items[0].mesh
      expect(isClosedManifold(mesh)).toBe(true)
      expect(shells(mesh)).toBe(1)
      const b = placedBounds(mesh, pkg.items[0].transform)
      expect(b.min[2]).toBeCloseTo(0, 4)
      if (acc.kind === "hook" || acc.kind === "test") expect(b.max[2]).toBeCloseTo(4.5, 4)
      expect(out.triangles).toBe(mesh.indices.length / 3)
    })
  }

  it("STL of the hook", () => {
    const out = buildExport(wasm, { kind: "part", acc: cases[0][0], format: "stl", bed: BED })
    expect(out.file.filename).toBe("gancho-compativel-skadis-35mm.stl")
    expect(out.file.data.byteLength).toBe(84 + 50 * out.triangles)
  })

  it("refuses geometrically invalid parts, yet exports oversized valid parts", () => {
    const invalid: Accessory = { kind: "hook", fit: DEFAULT_FIT, hook: { ...DEFAULT_HOOK, reach: 5 } }
    const refuse = () => buildExport(wasm, { kind: "part", acc: invalid, format: "3mf", bed: BED })
    expect(failureText(refuse)).toBe("O alcance deve ficar entre 15 e 65 mm.")
    expect(failureText(refuse, "en")).toBe("Reach must be between 15 and 65 mm.")
    const oversized: Accessory = { kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }
    const out = buildExport(wasm, { kind: "part", acc: oversized, format: "3mf", bed: [100, 100] })
    expect(readThreeMf(out.file.data).items).toHaveLength(1)
  })

  it("turns a part that fits the bed only turned", () => {
    const acc: Accessory = { kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }
    const pkg = readThreeMf(buildExport(wasm, { kind: "part", acc, format: "3mf", bed: [100, 120] }).file.data)
    const b = placedBounds(pkg.items[0].mesh, pkg.items[0].transform)
    // design: the shelf stands 110 wide and 65 + 8,5 deep, so the bed gets 73,5 × 110.
    expect(b.max[0] - b.min[0]).toBeCloseTo(73.5, 4)
    expect(b.max[1] - b.min[1]).toBeCloseTo(110, 4)
  })

  it("the width series: four named pieces side by side on z = 0, without overlap", () => {
    const out = buildExport(wasm, { kind: "testSet", fit: DEFAULT_FIT, series: "width", bed: BED })
    expect(out.file.filename).toBe("corpos-de-prova-skadis-larguras.3mf")
    const pkg = readThreeMf(out.file.data)
    expect(pkg.items.map((i) => i.name)).toEqual([
      "Corpo de prova L4,3 F0,3 (língua 4,3 mm, folga 0,3 mm)",
      "Corpo de prova L4,5 F0,3 (língua 4,5 mm, folga 0,3 mm)",
      "Corpo de prova L4,6 F0,3 (língua 4,6 mm, folga 0,3 mm)",
      "Corpo de prova L4,8 F0,3 (língua 4,8 mm, folga 0,3 mm)",
    ])
    const boxes = pkg.items.map((i) => placedBounds(i.mesh, i.transform))
    boxes.forEach((b, i) => {
      expect(b.min[2]).toBeCloseTo(0, 4)
      // Each piece is as tall as its tongue is wide.
      expect(b.max[2]).toBeCloseTo([4.3, 4.5, 4.6, 4.8][i], 4)
      if (i > 0) expect(b.min[0]).toBeGreaterThan(boxes[i - 1].max[0] + 5.9)
    })
    pkg.items.forEach((i) => expect(shells(i.mesh)).toBe(1))
  })

  it("the clearance series names each foot clearance", () => {
    const out = buildExport(wasm, { kind: "testSet", fit: DEFAULT_FIT, series: "clearance", bed: BED })
    expect(readThreeMf(out.file.data).items.map((i) => i.name.slice(0, 24))).toEqual([
      "Corpo de prova L4,5 F0,2",
      "Corpo de prova L4,5 F0,3",
      "Corpo de prova L4,5 F0,5",
      "Corpo de prova L4,5 F0,7",
    ])
    expect(failureText(() => buildExport(wasm, { kind: "testSet", fit: DEFAULT_FIT, series: "clearance", bed: [100, 100] }))).toMatch(
      /Exporte só esta variante/
    )
    expect(previewJobs({ kind: "testSet", fit: DEFAULT_FIT, series: "clearance", bed: [100, 100] })).toHaveLength(4)
  })
})

describe("preview", () => {
  const IDENTITY: [number, number, number, number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

  it("the part and its board patch are two jobs in one frame: installed, bottom on z = 0", () => {
    const acc: Accessory = { kind: "cup", fit: DEFAULT_FIT, cup: DEFAULT_CUP }
    const jobs = previewJobs({ kind: "part", acc, board: true })
    expect(jobs.map((j) => j.job.type)).toEqual(["part", "board"])
    expect(previewJobs({ kind: "part", acc, board: false }).map((j) => j.job.type)).toEqual(["part"])
    const [part, board] = jobs.map(({ job }) => buildJob(wasm, job).mesh)
    const p = placedBounds(part, IDENTITY)
    expect(p.min[2]).toBeCloseTo(0, 4)
    expect(p.max[2]).toBeCloseTo(70, 4)
    const b = placedBounds(board, IDENTITY)
    // The board's front face meets the cup's back wall: 60 + 8,5 deep in all, centred.
    expect(b.min[1]).toBeCloseTo(60 - 34.25, 4)
    expect(b.max[1] - b.min[1]).toBeCloseTo(5.2, 4)
    expect(b.min[2]).toBeLessThan(0)
  })

  it("a series is one job per piece, each placed where the export puts it", () => {
    const jobs = previewJobs({ kind: "testSet", fit: DEFAULT_FIT, series: "width", bed: BED })
    expect(jobs.map((j) => (j.job.type === "piece" ? j.job.fit.tongueWidth : null))).toEqual([4.3, 4.5, 4.6, 4.8])
    // planTestSet: four pieces 24 wide with 6 between them, centred.
    expect(jobs.map((j) => j.offset)).toEqual([
      [-45, 0, 0],
      [-15, 0, 0],
      [15, 0, 0],
      [45, 0, 0],
    ])
    for (const { job } of jobs) {
      const mesh = buildJob(wasm, job).mesh
      expect(shells(mesh)).toBe(1)
      const b = placedBounds(mesh, IDENTITY)
      expect(b.min[2]).toBeCloseTo(0, 4)
      expect(b.min[0] + b.max[0]).toBeCloseTo(0, 4)
    }
  })
})
