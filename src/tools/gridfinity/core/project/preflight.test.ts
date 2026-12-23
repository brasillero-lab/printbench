import { describe, expect, it } from "vitest"

import { DEFAULT_BASEPLATE } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { planCounts, resetPlanCounts } from "@/tools/gridfinity/core/planCount"
import { checkPartStructure } from "@/tools/gridfinity/worker/gate"
import { toFailure } from "@/tools/gridfinity/worker/failure"
import { BudgetError, DecodeError } from "@/tools/gridfinity/core/errors"
import { fieldKey } from "./diagnostics"
import { messageText } from "@/i18n/testing"
import { errorText, thrownText } from "@/tools/gridfinity/core/textTesting"
import { partObjects } from "./objects"
import { buildSpec, partErrors, type StoredPart } from "./part"
import { MAX_AXIS_FEET, MAX_FEET, MAX_LAYOUT_NODES, preflight } from "./preflight"
import { decodeBaseplateParams, decodeBinParams } from "./schema"
import { addEntry, decodeSet, emptySet, encodeSet } from "./set"
import { snapshotPart } from "./snapshot"
import { objectManifest, planJobs } from "@/tools/gridfinity/worker/jobs"

import { analyze } from "./rules"

const P = DEFAULT_BED_AREA
const bin = (patch: Partial<BinParams>): StoredPart => ({ kind: "bin", params: { ...DEFAULT_BIN, ...patch } })

describe("preflight", () => {
  it("2**32 × 1: one diagnostic at the axis, every other rule suspended and no plan", () => {
    resetPlanCounts()
    const a = analyze(bin({ cellsX: 2 ** 32 }), P)
    expect(a.diagnostics).toHaveLength(1)
    const [d] = a.diagnostics
    expect(d).toMatchObject({ rule: "project.preflight", instance: "grid", severity: "error" })
    expect(d.fields.map(fieldKey)).toEqual(["bin.cellsX"])
    expect(messageText(d.message)).toBe("A grade 4.294.967.296 × 1 excede a capacidade de cálculo (até 4.096 pés, 256 por eixo). Reduza a largura.")
    expect(messageText(d.message, "en")).toBe("The 4.294.967.296 × 1 grid exceeds the computation limit (up to 4.096 feet, 256 per axis). Reduce the width.")
    expect(planCounts()).toEqual({})
    expect(partErrors(buildSpec(bin({ cellsX: 2 ** 32 }), P))).toEqual([d.message])
    expect(partObjects(bin({ cellsX: 2 ** 32 }), P)).toBeNull()
    const plate: StoredPart = { kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 2 ** 32 } }
    expect(analyze(plate, P).diagnostics.map((x) => x.rule)).toEqual(["project.preflight"])
    expect(analyze({ kind: "lid", params: { ...DEFAULT_LID, cellsY: 2 ** 32 } }, P).diagnostics[0].fields.map(fieldKey)).toEqual(["lid.cellsY"])
  })

  it("the worker's gate refuses it before any resource or plan: a non-retryable input failure", () => {
    let err: unknown
    try {
      checkPartStructure(buildSpec(bin({ cellsX: 2 ** 32 }), P))
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(DecodeError)
    expect(toFailure(err, { operation: 1, stage: "build" })).toMatchObject({ stage: "input", rule: "worker.input.structure", retryable: false })
    expect(() => checkPartStructure(buildSpec(bin({}), P))).not.toThrow()
  })

  it("boundaries: 256 feet per axis and 4096 in all; sub-grid feet count; unsafe numbers are invalid values", () => {
    expect(MAX_AXIS_FEET).toBe(256)
    expect(MAX_FEET).toBe(4096)
    expect(preflight(bin({ cellsX: 256, cellsY: 1 }))).toEqual([])
    expect(preflight(bin({ cellsX: 257, cellsY: 1 }))[0]).toMatchObject({ instance: "grid", axes: ["x"] })
    expect(preflight(bin({ cellsX: 64, cellsY: 64 }))).toEqual([])
    expect(preflight(bin({ cellsX: 64, cellsY: 65 }))[0]).toMatchObject({ instance: "grid", axes: ["y"] })
    // ¼ feet: 64 cells are 256 feet per axis.
    expect(preflight(bin({ cellsX: 64, cellsY: 1, footDivision: 4 }))).toEqual([])
    expect(preflight(bin({ cellsX: 64.25, cellsY: 1, footDivision: 4 }))[0]).toMatchObject({ instance: "grid" })
    expect(preflight(bin({ cellsX: 2 ** 60 }))[0]).toMatchObject({ instance: "value", field: "cellsX" })
    expect(messageText(analyze(bin({ cellsY: Number.POSITIVE_INFINITY }), P).diagnostics[0].message)).toBe("Valor inválido: profundidade.")
    expect(preflight({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, offCells: Array.from({ length: 7 }, (_, i) => [i % 3, 0] as [number, number]) } })[0]).toMatchObject({ instance: "outline" })
  })

  it("layout and pocket budgets", () => {
    const wide = { kind: "split" as const, axis: "x" as const, weights: Array(600).fill(1), children: Array.from({ length: 600 }, () => ({ kind: "leaf" as const })) }
    expect(preflight(bin({ layout: wide }))[0]).toMatchObject({ instance: "layout" })
    const fill = { ...DEFAULT_BIN.pocketFills, c1: { countX: 2 ** 20, countY: 2 ** 20 } as never }
    expect(preflight(bin({ pocketFills: fill }))[0]).toMatchObject({ instance: "pockets" })
  })
})

describe("bounded structure before decoding, normalization and job planning", () => {
  const siblings = (n: number) => ({ kind: "split", axis: "x", weights: Array(n).fill(1), children: Array.from({ length: n }, () => ({ kind: "leaf" })) })
  /** A list whose entries throw when read: refusing it must not walk it. */
  const untouchable = (n: number) =>
    Array.from({ length: n }, () =>
      Object.defineProperty({}, "0", {
        get() {
          throw new Error("entrada lida")
        },
      })
    )

  it("refuses an oversized layout without reading any child", () => {
    const children = Array(MAX_LAYOUT_NODES + 1)
    Object.defineProperty(children, "0", {
      get() {
        throw new Error("compartimento lido")
      },
    })
    const layout = { kind: "split", axis: "x", weights: [1, 1], children }
    expect(thrownText(() => decodeBinParams({ ...DEFAULT_BIN, layout }))).toMatch(/divisórias demais: o layout passa de 512 partes/)
    // 511 leaves + the root = 512 nodes.
    expect(() => decodeBinParams({ ...DEFAULT_BIN, layout: siblings(MAX_LAYOUT_NODES - 1) })).not.toThrow()
    expect(() => decodeBinParams({ ...DEFAULT_BIN, layout: siblings(MAX_LAYOUT_NODES) })).toThrow(DecodeError)
    // A binary tree 9 levels deep: 1023 nodes, no long sibling list.
    const tree = (depth: number): unknown => (depth ? { kind: "split", axis: depth % 2 ? "x" : "y", weights: [1, 1], children: [tree(depth - 1), tree(depth - 1)] } : { kind: "leaf" })
    expect(() => decodeBinParams({ ...DEFAULT_BIN, layout: tree(8) })).not.toThrow()
    expect(thrownText(() => decodeBinParams({ ...DEFAULT_BIN, layout: tree(9) }))).toMatch(/divisórias demais/)
  })

  it("an oversized list is refused without reading its entries (a 70 000-cell mask, 5 000 cuts, 5 000 pockets)", () => {
    expect(thrownText(() => decodeBaseplateParams({ ...DEFAULT_BASEPLATE, offCells: untouchable(70_000) }))).toMatch(/offCells: lista longa demais \(70000; máximo 4096\)/)
    expect(thrownText(() => decodeBaseplateParams({ ...DEFAULT_BASEPLATE, cutsX: untouchable(5_000) }))).toMatch(/lista longa demais/)
    expect(thrownText(() => decodeBinParams({ ...DEFAULT_BIN, pocketItems: untouchable(5_000) }))).toMatch(/lista longa demais/)
    expect(thrownText(() => decodeBinParams({ ...DEFAULT_BIN, textFree: "x".repeat(5_000) }))).toMatch(/texto longo demais/)
  })

  it("a 513-fill pocket record is refused by the worker gate before any fill is read (P1b final)", () => {
    const fills: Record<string, unknown> = {}
    for (let i = 0; i < MAX_LAYOUT_NODES + 1; i++) {
      Object.defineProperty(fills, `c${i}`, {
        enumerable: true,
        get() {
          throw new Error("bolsão lido")
        },
      })
    }
    const part = { kind: "bin", params: { ...DEFAULT_BIN, pocketFills: fills } }
    expect(thrownText(() => checkPartStructure(part))).toMatch(/Os bolsões excedem a capacidade de cálculo/)
    const ok: Record<string, unknown> = {}
    for (let i = 0; i < MAX_LAYOUT_NODES; i++) ok[`c${i}`] = { countX: 1, countY: 1 }
    expect(preflight({ kind: "bin", params: { ...DEFAULT_BIN, pocketFills: ok as never } })).toEqual([])
  })

  it("a set file with such a part is refused on import (Conjunto): nothing reaches the editor", () => {
    const raw = encodeSet(addEntry(emptySet(), snapshotPart({ kind: "bin", params: DEFAULT_BIN }))) as { entries: { part: { params: Record<string, unknown> } }[] }
    raw.entries[0].part.params.layout = siblings(150_000)
    let err: unknown
    try {
      decodeSet(JSON.parse(JSON.stringify(raw)))
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(BudgetError)
    expect(errorText(err)).toMatch(/^Item 1, peça: Esta peça passa da capacidade de cálculo do printbench e não foi aberta\. Detalhe: .*divisórias demais/)
    const many = { ...raw, entries: Array.from({ length: 600 }, () => ({})) }
    expect(thrownText(() => decodeSet(many))).toMatch(/passa da capacidade de cálculo do printbench \(600 peças; máximo 512\)/)
  })

  it("the worker gate measures before it decodes: a 70 000-entry mask, and a grid over budget, are refused unread", () => {
    const part = { kind: "baseplate", params: { ...buildSpec({ kind: "baseplate", params: DEFAULT_BASEPLATE }, P).params, offCells: untouchable(70_000) } }
    expect(() => checkPartStructure(part)).toThrow(DecodeError)
    // Within the list cap: the budget refuses it before the schema reads an entry.
    const big = { kind: "baseplate", params: { ...buildSpec({ kind: "baseplate", params: DEFAULT_BASEPLATE }, P).params, cellsX: 2 ** 32, offCells: untouchable(4_000) } }
    expect(thrownText(() => checkPartStructure(big))).toMatch(/A grade 4\.294\.967\.296 × 2 excede a capacidade de cálculo/)
  })

  it("a refused part plans no job and no manifest: 300 × 1 vase (301 feet) is an input failure before planning", () => {
    const vase = buildSpec(bin({ cellsX: 300, cellsY: 1, vaseMode: true }), P)
    resetPlanCounts()
    let err: unknown
    try {
      planJobs(vase, "preview", 4)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(DecodeError)
    expect(toFailure(err, { operation: 1, stage: "build" })).toMatchObject({ stage: "input", retryable: false })
    expect(() => objectManifest({ part: vase, quality: "export" })).toThrow(DecodeError)
    expect(planCounts()).toEqual({})
    expect(objectManifest({ part: buildSpec(bin({ vaseMode: true }), P), quality: "export" })).toHaveLength(3)
  })
})
