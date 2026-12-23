import { describe, expect, it } from "vitest"

import { errorText, listText, thrownText } from "@/tools/gridfinity/core/textTesting"
import { DEFAULT_BASEPLATE, baseplateSplit, withBedArea } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { DEFAULT_BIN, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { LEAF, splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import {
  SET_STORAGE_KEY,
  addEntry,
  decodeSet,
  duplicateEntry,
  emptySet,
  encodeSet,
  loadSet,
  removeEntry,
  renameEntry,
  saveSet,
  setQuantity,
  setTotals,
  type PartSet,
  type SetStorage,
} from "./set"
import { MemoryStorage } from "@/shared/test/memoryStorage"
import { DecodeError } from "@/tools/gridfinity/core/errors"
import { snapshotPart } from "./snapshot"

const NOW = new Date("2026-11-18T12:00:00.000Z")
const bin = (params: BinParams, name?: string) => snapshotPart({ kind: "bin", params }, { now: NOW, name })

/** 2×1 bin with one removable divider: body + 1 plate. */
function removableBin(): BinParams {
  let p: BinParams = { ...DEFAULT_BIN }
  p = { ...p, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(p)) }
  return withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
}

function sampleSet(): PartSet {
  let s = emptySet()
  // 10×8 Weighted on the 260 mm bed: 2 × 2 pieces and 14 butterflies.
  s = addEntry(s, snapshotPart({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, style: "weighted", magnetHoles: true, splitMode: "auto", joinMethod: "butterfly" } }, { now: NOW }))
  s = addEntry(s, bin(DEFAULT_BIN), 6)
  s = addEntry(s, bin(removableBin(), "Com divisória"), 2)
  return s
}

describe("set (Conjunto) model", () => {
  it("adds, duplicates, renames, changes quantity and removes entries with stable unique ids", () => {
    let s = sampleSet()
    expect(s.entries.map((e) => e.id)).toEqual(["e1", "e2", "e3"])
    s = duplicateEntry(s, "e2")
    expect(s.entries.map((e) => e.id)).toEqual(["e1", "e2", "e4", "e3"])
    expect(s.entries[2].part).toEqual(s.entries[1].part)
    expect(s.entries[2].quantity).toBe(6)
    s = renameEntry(s, "e4", "Caixa pequena")
    expect(s.entries[2].part.name).toBe("Caixa pequena")
    expect(s.entries[1].part.name).toBe("Caixa 2×1×3")
    s = setQuantity(s, "e4", 3)
    expect(s.entries[2].quantity).toBe(3)
    for (const q of [0, -1, 2.5, 1000, Number.NaN]) expect(setQuantity(s, "e4", q)).toBe(s)
    s = removeEntry(s, "e2")
    expect(s.entries.map((e) => e.id)).toEqual(["e1", "e4", "e3"])
    s = addEntry(s, bin(DEFAULT_BIN))
    expect(s.entries.map((e) => e.id)).toEqual(["e1", "e4", "e3", "e2"])
  })

  it("total = Σ quantity × printable objects per copy", () => {
    // 1 × (4 pieces + 14 butterflies) + 6 × 1 + 2 × (body + 1 plate) = 18 + 6 + 4.
    expect(setTotals(sampleSet(), DEFAULT_BED_AREA)).toEqual({ objects: 28, copies: 9, invalid: 0 })
    const bad = addEntry(sampleSet(), bin({ ...DEFAULT_BIN, cellsX: 0 }), 3)
    expect(setTotals(bad, DEFAULT_BED_AREA)).toEqual({ objects: 28, copies: 12, invalid: 1 })
  })

  it("file round trip: encode → JSON → decode gives the same set", () => {
    const s = sampleSet()
    const text = JSON.stringify(encodeSet(s))
    expect(decodeSet(JSON.parse(text))).toEqual(s)
  })

  it("decoding gives a repeated id a fresh one; a missing id or quantity is refused, not defaulted", () => {
    const doc = encodeSet(sampleSet()) as { version: number; entries: Record<string, unknown>[] }
    expect(doc.version).toBe(0)
    doc.entries[1].id = "e1"
    const s = decodeSet(doc)
    expect(new Set(s.entries.map((e) => e.id)).size).toBe(3)
    const noId = encodeSet(sampleSet()) as { entries: Record<string, unknown>[] }
    delete noId.entries[2].id
    expect(thrownText(() => decodeSet(noId))).toMatch(/^Este conjunto está no formato v0, que ainda está mudando, e não pôde ser aberto .*Detalhe: Item 3: id ausente/)
    const noQuantity = encodeSet(sampleSet()) as { entries: Record<string, unknown>[] }
    delete noQuantity.entries[2].quantity
    expect(thrownText(() => decodeSet(noQuantity))).toMatch(/^Este conjunto está no formato v0, que ainda está mudando, e não pôde ser aberto .*Detalhe: Item 3: quantidade ausente\.$/)
    const noPart = encodeSet(sampleSet()) as { entries: Record<string, unknown>[] }
    delete noPart.entries[1].part
    expect(thrownText(() => decodeSet(noPart))).toMatch(/^Este conjunto está no formato v0, .*Detalhe: Item 2: peça ausente\.$/)
    noPart.entries[1].part = "caixa"
    expect(thrownText(() => decodeSet(noPart))).toMatch(/^Este conjunto está no formato v0, .*Detalhe: Item 2: peça inválida \(esperava um objeto\)\.$/)
  })

  it("refuses unsupported, missing, or nested-part versions with DecodeError, version, and path", () => {
    const good = encodeSet(sampleSet()) as Record<string, unknown>
    const expectSetDecodeError = (raw: unknown, pattern: RegExp) => {
      try {
        decodeSet(raw)
        throw new Error("expected DecodeError")
      } catch (err) {
        expect(err).toBeInstanceOf(DecodeError)
        expect(errorText(err)).toMatch(pattern)
      }
    }
    expectSetDecodeError({ ...good, version: 1 }, /\(v1\).*v0/)
    expectSetDecodeError({ ...good, version: "0" }, /campo "version" inválido: "0".*v0/)
    expectSetDecodeError({ ...good, version: undefined }, /campo "version" ausente.*v0/)
    const entries = good.entries as Record<string, unknown>[]
    const old = { ...good, entries: [{ ...entries[0], part: { ...(entries[0].part as object), version: 11 } }] }
    expectSetDecodeError(old, /^Item 1, peça:.*\(v11\).*v0/)
  })

  it("a reopened baseplate splits for the bed area: 6×4 (252 × 168) is 1 piece on 260 × 260, 2 on 220 × 180", () => {
    const s = addEntry(emptySet(), snapshotPart({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 6, cellsY: 4, splitMode: "auto" } }, { now: NOW }))
    const back = decodeSet(JSON.parse(JSON.stringify(encodeSet(s)))).entries[0].part
    if (back.kind !== "baseplate") throw new Error()
    expect(baseplateSplit(withBedArea(back.params, DEFAULT_BED_AREA)).pieces).toHaveLength(1)
    expect(baseplateSplit(withBedArea(back.params, { bedWidth: 220, bedDepth: 180 })).pieces).toHaveLength(2)
  })

  it("rejects malformed set files with pt-BR messages", () => {
    const good = encodeSet(sampleSet()) as Record<string, unknown>
    const entries = good.entries as Record<string, unknown>[]
    const cases: [unknown, RegExp][] = [
      [null, /Não é um arquivo de conjunto/],
      [{ ...good, format: "other" }, /Não é um arquivo de conjunto/],
      [{ ...good, entries: {} }, /sem a lista de peças/],
      [{ ...good, entries: [entries[0], { ...entries[1], quantity: 0 }] }, /Item 2: quantidade inválida/],
      [{ ...good, entries: [{ ...entries[0], quantity: 1.5 }] }, /Item 1: quantidade inválida/],
      [{ ...good, entries: [entries[0], 7] }, /Item 2: esperava um objeto/],
      [{ ...good, entries: [{ ...entries[0], part: { ...(entries[0].part as object), kind: "drawer" } }] }, /Item 1, peça\.kind/],
      [{ ...good, entries: [{ ...entries[0], part: { ...(entries[0].part as object), params: { cellsX: "10" } } }] }, /Item 1, peça\.params\.cellsX/],
    ]
    for (const [raw, msg] of cases) expect(thrownText(() => decodeSet(raw)), JSON.stringify(raw).slice(0, 80)).toMatch(msg)
  })
})

describe("stored editor parameters", () => {
  // The editor builds the floor at 7 (the body) and keeps 20 for when the height rises.
  const raised: BinParams = { ...DEFAULT_BIN, heightUnits: 1, floorTop: 20 }

  it("save → file → reopen gives the exact editor parameters (requested floor kept)", () => {
    const s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: raised }, { now: NOW }))
    const back = decodeSet(JSON.parse(JSON.stringify(encodeSet(s))))
    expect(back.entries[0].part.params).toEqual(raised)
    expect((back.entries[0].part.params as BinParams).floorTop).toBe(20)
    const internal: BinParams = { ...DEFAULT_BIN, heightMode: "internal", heightMm: 30, floorTop: 9, internalFloorCap: 7 }
    const s2 = addEntry(emptySet(), snapshotPart({ kind: "bin", params: internal }, { now: NOW }))
    expect(decodeSet(JSON.parse(JSON.stringify(encodeSet(s2)))).entries[0].part.params).toEqual(internal)
  })

  it("counting and validation use the built (floor-limited) part", () => {
    const s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: raised }, { now: NOW }), 2)
    expect(setTotals(s, DEFAULT_BED_AREA)).toEqual({ objects: 2, copies: 2, invalid: 0 })
  })
})

describe("set persistence (localStorage)", () => {
  it("save → load round trip", () => {
    const storage = new MemoryStorage()
    const s = sampleSet()
    expect(saveSet(storage, s)).toBeNull()
    expect(loadSet(storage)).toEqual({ set: s })
  })

  it("nothing saved, or no storage: an empty set without a warning", () => {
    expect(loadSet(new MemoryStorage())).toEqual({ set: emptySet() })
    expect(loadSet(null)).toEqual({ set: emptySet() })
  })

  it("unreadable data is copied aside, not lost, and the app starts empty with a warning; loading never writes the active key", () => {
    for (const text of ["{not json", JSON.stringify({ format: "printbench-conjunto", version: 9, entries: [] })]) {
      const storage = new MemoryStorage()
      storage.setItem(SET_STORAGE_KEY, text)
      const r = loadSet(storage)
      expect(r.set).toEqual(emptySet())
      expect(listText(r.warning!)).toMatch(/não pôde ser lido/)
      expect(storage.getItem(`${SET_STORAGE_KEY}:ilegivel`)).toBe(text)
      expect(storage.getItem(SET_STORAGE_KEY)).toBe(text)
      storage.writes.length = 0
      const again = loadSet(storage)
      expect(again.set).toEqual(emptySet())
      expect(listText(again.warning!)).toBe("O conjunto salvo não pôde ser lido (já guardado à parte); começando vazio.")
      expect(listText(again.warning!, "en")).toBe("The saved set couldn’t be read (already kept aside); starting empty.")
      expect(storage.writes).toEqual([])
    }
  })

  it("a storage that throws (blocked, quota) never throws to the caller", () => {
    const throwing: SetStorage = {
      getItem: () => {
        throw new DOMException("blocked", "SecurityError")
      },
      removeItem: () => {
        throw new DOMException("blocked", "SecurityError")
      },
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError")
      },
    }
    expect(loadSet(throwing)).toEqual({ set: emptySet() })
    expect(listText(saveSet(throwing, sampleSet())!)).toMatch(/Não foi possível salvar o conjunto/)
  })

  it("no storage at all (window.localStorage blocked) is reported, not a silent success", () => {
    expect(listText(saveSet(null, sampleSet())!)).toMatch(/Não foi possível salvar o conjunto.*Salve o \.json/)
  })
})
