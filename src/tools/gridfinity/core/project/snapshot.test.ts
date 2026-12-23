import { describe, expect, it } from "vitest"

import { DEFAULT_BASEPLATE } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { LEAF, splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import type { StoredPart } from "./part"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_POCKET_FILL, DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { errorText, thrownText } from "@/tools/gridfinity/core/textTesting"
import { DecodeError } from "@/tools/gridfinity/core/errors"
import { BASEPLATE_FIELDS, BIN_FIELDS, LID_FIELDS, type DecodePath, type Schema } from "./schema"
import { PART_SNAPSHOT_VERSION, decodePartSnapshot, snapshotPart, snapshotSpec } from "./snapshot"

function richBin(): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 4, holes: "magnet+screw", tabStyle: "left", scoopStyle: "rounded" }
  p = { ...p, layout: splitEqual(withIds(LEAF), [], "x", 3, cavityContext(p)) }
  p = withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
  return {
    ...p,
    tabSide: "left",
    tabOverrides: { c1: "full" },
    tabSideOverrides: { c1: "front" },
    scoopSide: "right",
    scoopOverrides: { c2: "chamfered" },
    scoopSideOverrides: { c2: "back" },
    wallCutouts: { ...p.wallCutouts, front: { ...p.wallCutouts.front, enabled: true, width: 12, widthUnit: "mm" } },
    heightMode: "internal",
    internalFloorCap: 4.75,
    textSizeLine: true,
    textFree: "Ímãs “6×2” — ç",
    textFont: "barlow-condensed",
    textSize: 4.5,
    textAlign: "right",
    textOffsetX: -1.5,
    textOffsetY: 2,
  }
}

const roundTrip = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown
const NOW = new Date("2026-11-18T12:00:00.000Z")

describe("saved part snapshot", () => {
  it("encodes to plain JSON and decodes back to the same snapshot (bin and baseplate)", () => {
    const parts: StoredPart[] = [
      { kind: "bin", params: richBin() },
      { kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, style: "weighted", splitMode: "manual", cutsX: [4], cutsY: [4], joinMethod: "clip" } },
      { kind: "lid", params: { ...DEFAULT_LID, cellsX: 1.5, footDivision: 2, floorTop: 7.15, magnets: false, top: "flat" } },
    ]
    for (const part of parts) {
      const snap = snapshotPart(part, { now: NOW })
      expect(snap).toMatchObject({ version: PART_SNAPSHOT_VERSION, kind: part.kind, createdAt: "2026-11-18T12:00:00.000Z" })
      const back = decodePartSnapshot(roundTrip(snap))
      expect(back).toMatchObject({ version: snap.version, kind: snap.kind, name: snap.name, createdAt: snap.createdAt, params: snap.params })
      expect(snapshotSpec(back)).toEqual(part)
    }
  })

  it("is a deep copy: editing the part later doesn't change the snapshot", () => {
    const params = richBin()
    const snap = snapshotPart({ kind: "bin", params })
    ;(params.tabOverrides as Record<string, string>).c1 = "none"
    params.wallCutouts.front.width = 99
    expect(snap.kind === "bin" && snap.params.tabOverrides.c1).toBe("full")
    expect(snap.kind === "bin" && snap.params.wallCutouts.front.width).toBe(12)
  })

  it("default name is the short part name; names are trimmed to one line", () => {
    expect(snapshotPart({ kind: "bin", params: DEFAULT_BIN }).name).toBe("Caixa 2×1×3")
    expect(snapshotPart({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, style: "weighted" } }).name).toBe("Base 10×8 com piso")
    expect(snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { name: "  Gaveta\n de  cima " }).name).toBe("Gaveta de cima")
  })

  it("bottom text: free text kept verbatim, wrong types refused", () => {
    const snap = roundTrip(snapshotPart({ kind: "bin", params: richBin() }, { now: NOW })) as { params: Record<string, unknown> }
    const back = decodePartSnapshot(snap)
    expect(back.kind === "bin" && back.params.textFree).toBe("Ímãs “6×2” — ç")
    expect(() => decodePartSnapshot({ ...snap, params: { ...snap.params, textFree: 3 } })).toThrow(DecodeError)
    expect(() => decodePartSnapshot({ ...snap, params: { ...snap.params, textFont: "comic" } })).toThrow(DecodeError)
    expect(() => decodePartSnapshot({ ...snap, params: { ...snap.params, textAlign: "justify" } })).toThrow(DecodeError)
  })

  it("unknown parameters are dropped; a missing one is refused, not defaulted (optional ones may be absent)", () => {
    const snap = roundTrip(snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW })) as { params: Record<string, unknown> }
    const back = decodePartSnapshot({ ...snap, params: { ...snap.params, futureThing: 1 } })
    expect(back.params).toEqual(DEFAULT_BIN)
    expect("futureThing" in back.params).toBe(false)
    expect("internalFloorCap" in back.params).toBe(false)
    const { cellsY: _y, ...noCellsY } = snap.params
    void _y
    expect(thrownText(() => decodePartSnapshot({ ...snap, params: noCellsY }))).toMatch(/peça\.params\.cellsY: campo ausente/)
    const cutouts = JSON.parse(JSON.stringify(snap.params.wallCutouts)) as Record<string, Record<string, unknown>>
    delete cutouts.front.width
    expect(thrownText(() => decodePartSnapshot({ ...snap, params: { ...snap.params, wallCutouts: cutouts } }))).toMatch(/peça\.params\.wallCutouts\.front\.width: campo ausente/)
  })

  it("name and date are required", () => {
    const snap = roundTrip(snapshotPart({ kind: "baseplate", params: DEFAULT_BASEPLATE }, { now: NOW })) as Record<string, unknown>
    expect(thrownText(() => decodePartSnapshot({ ...snap, name: undefined }))).toMatch(/peça\.name: esperava um texto/)
    expect(thrownText(() => decodePartSnapshot({ ...snap, createdAt: undefined }))).toMatch(/peça\.createdAt: data inválida/)
    expect(decodePartSnapshot({ ...snap, name: "  " }).name).toBe("Base 3×2")
  })

  it("refuses missing, non-numeric, or unsupported snapshot versions with DecodeError, version, and path", () => {
    expect(PART_SNAPSHOT_VERSION).toBe(0)
    const snap = roundTrip(snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW })) as Record<string, unknown>
    const expectVersionError = (raw: unknown, pattern: RegExp, opts?: { path?: DecodePath }) => {
      try {
        decodePartSnapshot(raw, opts)
        throw new Error("expected DecodeError")
      } catch (err) {
        expect(err).toBeInstanceOf(DecodeError)
        expect(errorText(err)).toMatch(pattern)
      }
    }
    for (const v of [PART_SNAPSHOT_VERSION + 1, -1, 0.5]) {
      expectVersionError({ ...snap, version: v }, new RegExp(`\\(v${String(v).replace(".", "\\.")}\\).*v${PART_SNAPSHOT_VERSION}`))
    }
    expectVersionError({ ...snap, version: undefined }, /campo "version" ausente/)
    expectVersionError({ ...snap, version: "0" }, /campo "version" inválido: "0"/)
    expectVersionError({ ...snap, version: null }, /campo "version" inválido: null/)
    expectVersionError({ ...snap, version: 3 }, /^Item 2, peça:.*\(v3\)/, { path: { root: "entryPart", item: 2, rest: "" } })
  })

  it("a v0 file that doesn't match the current schema says the v0 format is still changing, with the field as detail", () => {
    const snap = roundTrip(snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW })) as { params: Record<string, unknown> }
    const { railFilletMode, ...rest } = snap.params
    const old = { ...snap, params: { ...rest, railFillet: railFilletMode } }
    expect(thrownText(() => decodePartSnapshot(old))).toBe(
      "Esta peça está no formato v0, que ainda está mudando, e não pôde ser aberta (provavelmente foi salva por uma versão anterior do printbench em desenvolvimento). Detalhe: peça.params.railFilletMode: campo ausente"
    )
    expect(thrownText(() => decodePartSnapshot(old), "en")).toBe(
      "This part is in format v0, which is still changing, and couldn’t be opened (it was probably saved by an earlier development version of printbench). Detail: part.params.railFilletMode: missing field"
    )
  })

  it("rejects malformed data with a DecodeError naming the field", () => {
    const ok = roundTrip(snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW })) as Record<string, unknown>
    const params = ok.params as Record<string, unknown>
    const plate = roundTrip(DEFAULT_BASEPLATE) as Record<string, unknown>
    const bad: [unknown, RegExp][] = [
      [null, /não é uma peça salva/],
      [[], /não é uma peça salva/],
      ["{}", /não é uma peça salva/],
      [{ ...ok, kind: "drawer" }, /kind: tipo de peça desconhecido/],
      [{ ...ok, params: undefined }, /params: parâmetros ausentes/],
      [{ ...ok, params: [] }, /params: esperava um objeto/],
      [{ ...ok, params: { ...params, cellsX: "2" } }, /params\.cellsX: esperava um número/],
      [{ ...ok, params: { ...params, cellsX: null } }, /params\.cellsX: esperava um número, veio nulo/],
      [{ ...ok, params: { ...params, lip: 1 } }, /params\.lip: esperava verdadeiro\/falso/],
      [{ ...ok, params: { ...params, holes: "magnets" } }, /params\.holes: valor "magnets" não é um de/],
      [{ ...ok, params: { ...params, tabOverrides: { c1: "huge" } } }, /params\.tabOverrides\.c1/],
      [{ ...ok, params: { ...params, tabSide: "top" } }, /params\.tabSide/],
      [{ ...ok, params: { ...params, tabSideOverrides: { c1: "top" } } }, /params\.tabSideOverrides\.c1/],
      [{ ...ok, params: { ...params, scoopSide: "bottom" } }, /params\.scoopSide/],
      [{ ...ok, params: { ...params, scoopSideOverrides: { c1: "bottom" } } }, /params\.scoopSideOverrides\.c1/],
      [{ ...ok, params: { ...params, wallModes: { w1: true } } }, /params\.wallModes\.w1/],
      [{ ...ok, params: { ...params, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...DEFAULT_BIN.wallCutouts.front, widthUnit: "in" } } } }, /params\.wallCutouts\.front\.widthUnit/],
      [{ ...ok, params: { ...params, layout: { kind: "tree" } } }, /params\.layout\.kind/],
      [{ ...ok, params: { ...params, layout: { kind: "split", axis: "x", weights: [1], children: [{ kind: "leaf" }] } } }, /2 ou mais partes/],
      [{ ...ok, params: { ...params, layout: { kind: "split", axis: "z", weights: [1, 1], children: [{ kind: "leaf" }, { kind: "leaf" }] } } }, /layout\.axis/],
      [{ ...ok, params: { ...params, layout: { kind: "split", axis: "x", weights: [1, -1], children: [{ kind: "leaf" }, { kind: "leaf" }] } } }, /pesos precisam ser positivos/],
      [{ ...ok, params: { ...params, layout: { kind: "split", axis: "x", weights: [1, 1], children: [{ kind: "leaf" }, 3] } } }, /children\[1\]/],
      [{ ...ok, params: { ...params, layout: { kind: "split", axis: "x", weights: [1, 1], wallIds: [], children: [{ kind: "leaf" }, { kind: "leaf" }] } } }, /wallIds/],
      [{ ...ok, kind: "baseplate", params: { ...plate, cutsX: [1, "2"] } }, /params\.cutsX\[1\]/],
      [{ ...ok, kind: "baseplate", params: { ...plate, style: "solid" } }, /params\.style/],
      [{ ...ok, name: 3 }, /name: esperava um texto/],
      [{ ...ok, createdAt: "ontem" }, /createdAt: data inválida/],
    ]
    for (const [raw, msg] of bad) {
      let err: unknown
      try {
        decodePartSnapshot(raw)
      } catch (e) {
        err = e
      }
      expect(err, JSON.stringify(raw)).toBeInstanceOf(DecodeError)
      expect(errorText(err), JSON.stringify(raw)).toMatch(msg)
    }
  })

  it("non-finite numbers are refused (NaN from a hand-edited file)", () => {
    const snap = snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW })
    expect(thrownText(() => decodePartSnapshot({ ...snap, params: { ...snap.params, cellsX: Number.NaN } }))).toMatch(/não finito/)
  })

  it("a layout nested deeper than 16 levels is refused", () => {
    let layout: unknown = { kind: "leaf" }
    for (let i = 0; i < 18; i++) layout = { kind: "split", axis: "x", weights: [1, 1], children: [layout, { kind: "leaf" }] }
    const snap = snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW })
    expect(thrownText(() => decodePartSnapshot({ ...snap, params: { ...snap.params, layout } }))).toMatch(/aninhadas demais/)
  })
})

describe("parameter schema completeness", () => {
  /** Every other string parameter is an enum. */
  const FREE_TEXT = ["textFree", "tabText"]
  const kindOf = (v: unknown, s: Schema, k: string) =>
    typeof v === "number"
      ? s.t === "number"
      : typeof v === "boolean"
        ? s.t === "boolean"
        : typeof v === "string"
          ? FREE_TEXT.includes(k)
            ? s.t === "string"
            : s.t === "enum" && s.values.includes(v)
          : !["number", "boolean", "string", "enum"].includes(s.t)

  it("every parameter has a schema of its default's kind (strings are enums holding the default)", () => {
    for (const [defaults, fields] of [
      [DEFAULT_BIN, BIN_FIELDS],
      [DEFAULT_BASEPLATE, BASEPLATE_FIELDS],
      [DEFAULT_LID, LID_FIELDS],
    ] as unknown as [Record<string, unknown>, Record<string, Schema>][]) {
      for (const [k, v] of Object.entries(defaults)) {
        expect(fields[k], k).toBeDefined()
        expect(kindOf(v, fields[k], k), k).toBe(true)
      }
    }
  })
})

describe("current features go round the file unchanged", () => {
  const cut = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 12, widthUnit: "mm" as const, depth: 0.5 }
  const parts: [string, StoredPart][] = [
    ["base: custom outline", { kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 3, cellsY: 3, offCells: [[0, 0], [2, 1]] } }],
    ["base: spring clip fit", { kind: "baseplate", params: { ...DEFAULT_BASEPLATE, joinMethod: "clip", clipClearance: 0.08, clipAperto: 0.36 } }],
    ["bin: lip options", { kind: "bin", params: { ...DEFAULT_BIN, lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.2, lipNotches: false } }],
    ["bin: crush ribs", { kind: "bin", params: { ...DEFAULT_BIN, holes: "magnet", magnetStyle: "ribs", magnetChamfer: 0.8 } }],
    ["bin: nubs and a divider cutout", { kind: "bin", params: { ...DEFAULT_BIN, plateNubs: true, plateNubInterference: 0.12, plateNubHeight: 4, dividerCutouts: { c4: cut } } }],
    ["bin: sliding lid", { kind: "bin", params: { ...DEFAULT_BIN, slidingLid: true, slidingLidThickness: 2.2, slidingLidPull: "notch" } }],
    ["bin: tab text", { kind: "bin", params: { ...DEFAULT_BIN, tabStyle: "full", tabText: "Parafusos", tabTextOverrides: { c1: "Ímãs Ø6", c2: "" }, tabTextFont: "barlow-condensed", tabTextSize: 4.5, tabTextDepth: 0.4 } }],
    ["bin: raised tab text", { kind: "bin", params: { ...DEFAULT_BIN, tabStyle: "full", tabText: "M3", tabTextMode: "raised", tabTextRelief: 0.25, tabTextReliefGap: 0.3, tabTextDepth: 0.5 } }],
    [
      "bin: pockets",
      {
        kind: "bin",
        params: {
          ...DEFAULT_BIN,
          floorFillet: 2,
          pocketFills: { c1: { ...DEFAULT_POCKET_FILL, shape: "polygon", sides: 6, countX: 3, catalogId: "bit-hex-c63" } },
          pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 5, y: -3, finger: "scoop" }],
        },
      },
    ],
    ...(["off", "custom", "full"] as const).map((m, i): [string, StoredPart] => [`bin: rail fillet ${m}`, { kind: "bin", params: { ...DEFAULT_BIN, railFilletMode: m, railFilletRadius: [1.4, 1.1, 1.4][i] } }]),
    ...(["off", "custom", "full"] as const).map((m, i): [string, StoredPart] => [`bin: divider fillet ${m}`, { kind: "bin", params: { ...DEFAULT_BIN, dividerFilletMode: m, dividerFilletRadius: [0.7, 1.1, 0.7][i] } }]),
    ["lid: receiver", { kind: "lid", params: { ...DEFAULT_LID, cellsX: 3, top: "receiver", floorTop: 5, magnetDepth: 2 } }],
  ]
  it.each(parts)("%s", (_, part) => {
    const saved = roundTrip(snapshotPart(part, { now: NOW })) as Record<string, unknown>
    expect(saved.version).toBe(0)
    expect(decodePartSnapshot(saved).params).toEqual(part.params)
  })

  it("a lid: unknown fields dropped, a wrong enum or a missing field names it", () => {
    const part = { kind: "lid" as const, params: { ...DEFAULT_LID, cellsX: 3, top: "receiver" as const } }
    const saved = roundTrip(snapshotPart(part, { now: NOW })) as { params: Record<string, unknown> }
    expect(saved).toMatchObject({ version: 0, kind: "lid", name: "Tampa 3×1" })
    expect(decodePartSnapshot({ ...saved, params: { ...saved.params, extra: 1 } }).params).toEqual(part.params)
    expect(thrownText(() => decodePartSnapshot({ ...saved, params: { ...saved.params, top: "dome" } }))).toMatch(/peça\.params\.top/)
    const { magnets: _m, ...partial } = saved.params
    void _m
    expect(thrownText(() => decodePartSnapshot({ ...saved, params: partial }))).toMatch(/peça\.params\.magnets: campo ausente/)
  })

  it("a malformed or missing pocket field names it", () => {
    const params = { ...DEFAULT_BIN, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", finger: "scoop" as const }] }
    const bad = roundTrip(snapshotPart({ kind: "bin", params }, { now: NOW })) as { params: { pocketItems: Record<string, unknown>[] } }
    bad.params.pocketItems[0].finger = "hook"
    expect(thrownText(() => decodePartSnapshot(bad))).toMatch(/pocketItems\[0\]\.finger/)
    delete bad.params.pocketItems[0].finger
    expect(thrownText(() => decodePartSnapshot(bad))).toMatch(/pocketItems\[0\]\.finger: campo ausente/)
  })
})
