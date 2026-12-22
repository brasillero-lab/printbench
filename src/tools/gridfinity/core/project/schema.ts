// Structural only: types and enums, missing required fields refused, unknown ones dropped; buildability is the validators' job.
import { DEFAULT_BASEPLATE, ALIGNS, BASEPLATE_STYLES, DRAWER_FILLS, PLATE_SIZINGS, JOIN_METHODS, PLATE_MAGNET_STYLES, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import {
  DEFAULT_BIN,
  FLOOR_STYLES,
  HEIGHT_MODES,
  HOLE_MODES,
  LIP_STYLES,
  LIP_TOPS,
  MAGNET_RELEASES,
  MAGNET_STYLES,
  FILLET_MODES,
  VASE_INSERTS,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID, LID_TOPS, type LidParams } from "@/tools/gridfinity/core/lid"
import { DEFAULT_DRAWERS, DRAWER_FLOORS, type DrawersParams } from "@/tools/gridfinity/core/drawers"
import { DEFAULT_WALL_CUTOUT, DEFAULT_WALL_CUTOUTS, WALL_SIDES, type WallCutout, type WallCutouts, type WallSide } from "@/tools/gridfinity/core/cutouts"
import { DEFAULT_FLOOR_PATTERN, DEFAULT_WALL_PATTERN, type FloorPattern, type WallPattern } from "@/tools/gridfinity/core/patterns"
import { PATTERN_FILLS, PATTERN_STYLES } from "@/shared/geometry/pattern"
import { DEFAULT_TALL, NO_TALL_SIDES, type TallOptions } from "@/tools/gridfinity/core/tall"
import { MOUNT_CELLS, MOUNT_STYLES } from "@/tools/gridfinity/core/mount"
import {
  DEFAULT_POCKET_FILL,
  DEFAULT_POCKET_ITEM,
  FINGER_ACCESSES,
  FINGER_SIDES,
  POCKET_ALIGNS,
  POCKET_SHAPES,
  type PocketFill,
  type PocketItem,
  type PocketShape,
} from "@/tools/gridfinity/core/pockets"
import { SCOOP_STYLES } from "@/tools/gridfinity/core/scoops"
import { SLIDING_LID_PULLS } from "@/tools/gridfinity/core/slidingLid"
import { SPLIT_MODES, SPLIT_PREFERS } from "@/tools/gridfinity/core/split"
import { TAB_STYLES } from "@/tools/gridfinity/core/tabs"
import { TAB_TEXT_MODES } from "@/tools/gridfinity/core/tabText"
import { FONT_IDS } from "@/shared/text/fonts"
import { TEXT_ALIGNS } from "@/shared/text/layout"
import { message, type Message } from "@/shared/message"
import { MessageError, type MessageList } from "@/tools/gridfinity/core/errors"
import { MAX_AXIS_FEET, MAX_DRAWER_ROWS, MAX_FEET, MAX_LAYOUT_DEPTH, MAX_LAYOUT_NODES, MAX_POCKETS } from "./preflight"

/** Refused input; `messages` is the text, `message` keys and values for logs. */
export class DecodeError extends MessageError {
  override name = "DecodeError"
  constructor(messages: MessageList) {
    super(messages)
    this.message = messages.map((m) => (m.values ? `${m.key} ${JSON.stringify(m.values)}` : m.key)).join(" ")
  }
}

/** Over the computation budget: not an older format. */
export class BudgetError extends DecodeError {
  override name = "BudgetError"
}

/** Where a decoded value sits: a translated root ("peça", "trabalho", "Item 2, peça") and a data path after it. */
export interface DecodePath {
  root: "raw" | "part" | "job" | "entry" | "entryPart"
  /** The 1-based item number of an entry root. */
  item?: number
  /** e.g. ".params.cellsX"; the whole path for a raw root. */
  rest: string
}

export const rawPath = (path: string): DecodePath => ({ root: "raw", rest: path })
export const subPath = (path: DecodePath, suffix: string): DecodePath => ({ ...path, rest: path.rest + suffix })

/** "<path>:", the head of a refusal. */
export function pathMessage(path: DecodePath): Message {
  const values = { path: path.rest, ...(path.item !== undefined ? { item: String(path.item) } : {}) }
  return message(`gridfinity.project.decode.at.${path.root}`, values)
}

/** "<path>: <problem>". */
export function decodeError(path: DecodePath, problem: Message): DecodeError {
  return new DecodeError([pathMessage(path), problem])
}

export type Schema =
  | { t: "number" }
  | { t: "boolean" }
  | { t: "string"; max?: number }
  | { t: "enum"; values: readonly (string | number)[] }
  | { t: "array"; of: Schema; max?: number }
  | { t: "record"; of: Schema; max?: number }
  | { t: "object"; fields: Readonly<Record<string, Schema>>; optional: readonly string[] }
  | { t: "layout" }

// Every list, record and text is measured before it is walked (preflight.ts's budget).
const MAX_TEXT = 1000
const MAX_LIST = 4096

const N: Schema = { t: "number" }
const B: Schema = { t: "boolean" }

const enumOf = (values: readonly (string | number)[]): Schema => ({ t: "enum", values })

// `-?`: optional keys need a schema too (schema.typecheck.ts checks it).
export type Fields<T> = { [K in keyof T]-?: Schema }

/** Fields without a value in `defaults` are optional; every other one is required. */
function objectSchema<T extends object>(defaults: T, fields: Fields<T>): Extract<Schema, { t: "object" }> {
  const d = defaults as Record<string, unknown>
  const f = fields as Record<string, Schema>
  return { t: "object", fields: f, optional: Object.keys(f).filter((k) => d[k] === undefined) }
}

const WALL_CUTOUT = objectSchema<WallCutout>(DEFAULT_WALL_CUTOUT, {
  enabled: B,
  width: N,
  widthUnit: enumOf(["fraction", "mm"]),
  depth: N,
  depthUnit: enumOf(["fraction", "mm"]),
  radius: N,
  offset: N,
})

const POCKET_SHAPE_FIELDS: Fields<PocketShape> = {
  shape: enumOf(POCKET_SHAPES),
  width: N,
  length: N,
  radius: N,
  sides: N,
  depth: N,
  clearance: N,
  chamfer: N,
  finger: enumOf(FINGER_ACCESSES),
  fingerSide: enumOf(FINGER_SIDES),
  fingerWidth: N,
  itemHeight: N,
  catalogId: { t: "string" },
}

const POCKET_FILL = objectSchema<PocketFill>(DEFAULT_POCKET_FILL, {
  ...POCKET_SHAPE_FIELDS,
  countX: N,
  countY: N,
  spacing: N,
  alignX: enumOf(POCKET_ALIGNS),
  alignY: enumOf(POCKET_ALIGNS),
  rotation: N,
})

const POCKET_ITEM = objectSchema<PocketItem>(DEFAULT_POCKET_ITEM, { ...POCKET_SHAPE_FIELDS, id: { t: "string" }, x: N, y: N, rotation: N })

export const BIN_FIELDS: Fields<BinParams> = {
  cellsX: N,
  cellsY: N,
  footDivision: N,
  heightUnits: N,
  heightMode: enumOf(HEIGHT_MODES),
  heightMm: N,
  heightSnap: B,
  internalFloorCap: N,
  solid: B,
  wallThickness: N,
  floorTop: N,
  lip: B,
  lipStyle: enumOf(LIP_STYLES),
  lipTop: enumOf(LIP_TOPS),
  lipTipTruncation: N,
  lipFilletRadius: N,
  lipNotches: B,
  holes: enumOf(HOLE_MODES),
  holeLayout: enumOf(["all", "corners"]),
  magnetRelease: enumOf(MAGNET_RELEASES),
  magnetReleaseWidth: N,
  magnetReleaseLength: N,
  magnetStyle: enumOf(MAGNET_STYLES),
  magnetChamfer: N,
  magnetRibDiameter: N,
  magnetRibCount: N,
  refinedDiameter: N,
  refinedHeight: N,
  sidePocketFloor: N,
  captiveHeight: N,
  thumbscrew: B,
  thumbscrewCells: enumOf(["all", "corners"]),
  thumbscrewDepth: N,
  thumbscrewClearance: N,
  thumbscrewLength: N,
  thumbscrewHeadDiameter: N,
  thumbscrewHeadHeight: N,
  thumbscrewSlotWidth: N,
  supportlessHoles: B,
  holeBridgeLayer: N,
  floorStyle: enumOf(FLOOR_STYLES),
  liteBottom: N,
  liteWall: N,
  wallCutouts: objectSchema<WallCutouts>(DEFAULT_WALL_CUTOUTS, { front: WALL_CUTOUT, back: WALL_CUTOUT, left: WALL_CUTOUT, right: WALL_CUTOUT }),
  wallCutoutAngle: N,
  wallModes: { t: "record", of: enumOf(["removable", "tall"]), max: MAX_LAYOUT_NODES },
  dividerCutouts: { t: "record", of: WALL_CUTOUT, max: MAX_LAYOUT_NODES },
  plateWidthClearance: N,
  plateLengthClearance: N,
  railDepth: N,
  plateHeadroom: N,
  railFilletMode: enumOf(FILLET_MODES),
  railFilletRadius: N,
  dividerFilletMode: enumOf(FILLET_MODES),
  dividerFilletRadius: N,
  plateNubs: B,
  plateNubInterference: N,
  plateNubHeight: N,
  magnetDepth: N,
  screwDepth: N,
  layout: { t: "layout" },
  dividerThickness: N,
  dividerLowered: B,
  dividerHeight: N,
  tabStyle: enumOf(TAB_STYLES),
  tabOverrides: { t: "record", of: enumOf(TAB_STYLES), max: MAX_LAYOUT_NODES },
  tabSide: enumOf(WALL_SIDES),
  tabSideOverrides: { t: "record", of: enumOf(WALL_SIDES), max: MAX_LAYOUT_NODES },
  tabWidth: N,
  tabDepth: N,
  tabAngle: N,
  tabEdge: N,
  tabText: { t: "string", max: MAX_TEXT },
  tabTextOverrides: { t: "record", of: { t: "string", max: MAX_TEXT }, max: MAX_LAYOUT_NODES },
  tabTextFont: enumOf(FONT_IDS),
  tabTextSize: N,
  tabTextDepth: N,
  tabTextMode: enumOf(TAB_TEXT_MODES),
  tabTextRelief: N,
  tabTextReliefGap: N,
  scoopStyle: enumOf(SCOOP_STYLES),
  scoopOverrides: { t: "record", of: enumOf(SCOOP_STYLES), max: MAX_LAYOUT_NODES },
  scoopSide: enumOf(WALL_SIDES),
  scoopSideOverrides: { t: "record", of: enumOf(WALL_SIDES), max: MAX_LAYOUT_NODES },
  scoopRadius: N,
  vaseMode: B,
  vaseExtrusionWidth: N,
  vaseLayerHeight: N,
  vaseBottomLayers: N,
  vaseSliceWidth: N,
  vaseSlit: enumOf(["fine", "visible"]),
  vaseVisibleSlitWidth: N,
  vaseSlicerGapClosing: N,
  vaseDividerGap: N,
  vaseInserts: enumOf(VASE_INSERTS),
  vasePinch: B,
  textSizeLine: B,
  textFree: { t: "string", max: MAX_TEXT },
  textFont: enumOf(FONT_IDS),
  textSize: N,
  textDepth: N,
  textAlign: enumOf(TEXT_ALIGNS),
  textOffsetX: N,
  textOffsetY: N,
  slidingLid: B,
  slidingLidThickness: N,
  slidingLidClearance: N,
  slidingLidDetent: N,
  slidingLidHeadroom: N,
  slidingLidPull: enumOf(SLIDING_LID_PULLS),
  pocketFills: { t: "record", of: POCKET_FILL, max: MAX_LAYOUT_NODES },
  pocketItems: { t: "array", of: POCKET_ITEM, max: MAX_POCKETS },
  floorFillet: N,
  wallPattern: objectSchema<WallPattern>(DEFAULT_WALL_PATTERN, {
    enabled: B,
    style: enumOf(PATTERN_STYLES),
    size: N,
    strength: N,
    border: N,
    sides: objectSchema<WallPattern["sides"]>(DEFAULT_WALL_PATTERN.sides, { front: B, back: B, left: B, right: B }),
    dividers: B,
  }),
  floorPattern: objectSchema<FloorPattern>(DEFAULT_FLOOR_PATTERN, {
    enabled: B,
    style: enumOf(PATTERN_STYLES),
    size: N,
    strength: N,
    border: N,
    fill: enumOf(PATTERN_FILLS),
    rotation: N,
  }),
  tall: objectSchema<TallOptions>(DEFAULT_TALL, {
    top: N,
    sides: objectSchema<Record<WallSide, boolean>>(NO_TALL_SIDES, { front: B, back: B, left: B, right: B }),
    tilt: N,
    topInset: N,
    topAngle: N,
    topRadius: N,
  }),
}

export const BASEPLATE_FIELDS: Fields<BaseplateParams> = {
  cellsX: N,
  cellsY: N,
  fitWidth: N,
  fitDepth: N,
  alignX: enumOf(ALIGNS),
  alignY: enumOf(ALIGNS),
  sizing: enumOf(PLATE_SIZINGS),
  drawerClearance: N,
  drawerFill: enumOf(DRAWER_FILLS),
  offCells: { t: "array", of: { t: "array", of: N, max: 2 }, max: MAX_FEET },
  profileStart: N,
  style: enumOf(BASEPLATE_STYLES),
  weightedFloor: N,
  magnetHoles: B,
  magnetDepth: N,
  magnetStyle: enumOf(PLATE_MAGNET_STYLES),
  magnetChamfer: N,
  magnetRibDiameter: N,
  magnetRibCount: N,
  thumbscrewHoles: B,
  thumbscrewClearance: N,
  screwHoles: B,
  weightPocketSize: N,
  weightPocketDepth: N,
  weightSlotWidth: N,
  weightSlotLength: N,
  weightSlotDepth: N,
  weightSlotOffset: N,
  lightweight: B,
  lightWall: N,
  lightRadius: N,
  lightMinFloor: N,
  splitMode: enumOf(SPLIT_MODES),
  splitPrefer: enumOf(SPLIT_PREFERS),
  cutsX: { t: "array", of: N, max: MAX_AXIS_FEET },
  cutsY: { t: "array", of: N, max: MAX_AXIS_FEET },
  joinMethod: enumOf(JOIN_METHODS),
  joinMax: N,
  butterflyLength: N,
  butterflyWidth: N,
  butterflyNeck: N,
  butterflyThickness: N,
  butterflyAngle: N,
  butterflyTolerance: N,
  clipSize: N,
  clipClearance: N,
  clipAperto: N,
  pinDepth: N,
  pinHole: N,
  screwHole: N,
  screwsPerCell: N,
  minWall: N,
  mountStyle: enumOf(MOUNT_STYLES),
  mountCells: enumOf(MOUNT_CELLS),
  mountPadding: B,
}

export const LID_FIELDS: Fields<LidParams> = {
  cellsX: N,
  cellsY: N,
  footDivision: N,
  top: enumOf(LID_TOPS),
  floorTop: N,
  profileStart: N,
  topTruncation: N,
  magnets: B,
  magnetDepth: N,
}

export const DRAWERS_FIELDS: Fields<DrawersParams> = {
  cellsX: N,
  cellsY: N,
  columns: N,
  rows: { t: "array", of: N, max: MAX_DRAWER_ROWS },
  floor: enumOf(DRAWER_FLOORS),
  drawerWall: N,
  binClearance: N,
  chestWall: N,
  chestClearance: N,
  railWidth: N,
  handleWidth: N,
  handleDepth: N,
  stop: B,
  stopHeight: N,
  maxOpen: N,
}

export const BIN_SCHEMA = objectSchema(DEFAULT_BIN, BIN_FIELDS)
export const DRAWERS_SCHEMA = objectSchema(DEFAULT_DRAWERS, DRAWERS_FIELDS)
export const LID_SCHEMA = objectSchema(DEFAULT_LID, LID_FIELDS)
export const BASEPLATE_SCHEMA = objectSchema(DEFAULT_BASEPLATE, BASEPLATE_FIELDS)

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

type Expected = "number" | "boolean" | "text" | "list" | "object"

// A finite number never gets here; nulls, arrays and non-finite numbers have their own words, other types their JS name.
function expected(what: Expected, v: unknown): Message {
  if (v === null) return message(`gridfinity.project.decode.expected.${what}.null`)
  if (Array.isArray(v)) return message(`gridfinity.project.decode.expected.${what}.list`)
  if (typeof v === "number" && !Number.isFinite(v)) return message(`gridfinity.project.decode.expected.${what}.nonFinite`)
  return message(`gridfinity.project.decode.expected.${what}.other`, { type: typeof v })
}

function fail(path: DecodePath, problem: Message): never {
  throw decodeError(path, problem)
}

function overBudget(path: DecodePath, problem: Message): never {
  throw new BudgetError([pathMessage(path), problem])
}

export function decodeWith(schema: Schema, value: unknown, path: DecodePath | string): unknown {
  const at: DecodePath = typeof path === "string" ? rawPath(path) : path
  switch (schema.t) {
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) fail(at, expected("number", value))
      return value
    case "boolean":
      if (typeof value !== "boolean") fail(at, expected("boolean", value))
      return value
    case "string":
      if (typeof value !== "string") fail(at, expected("text", value))
      if (value.length > (schema.max ?? MAX_TEXT)) overBudget(at, message("gridfinity.project.decode.textTooLong", { max: String(schema.max ?? MAX_TEXT) }))
      return value
    case "enum":
      if (!schema.values.includes(value as string | number))
        fail(at, message("gridfinity.project.decode.notOneOf", { value: String(JSON.stringify(value)), values: schema.values.map((v) => JSON.stringify(v)).join(", ") }))
      return value
    case "array":
      if (!Array.isArray(value)) fail(at, expected("list", value))
      if (value.length > (schema.max ?? MAX_LIST)) overBudget(at, message("gridfinity.project.decode.listTooLong", { count: String(value.length), max: String(schema.max ?? MAX_LIST) }))
      return value.map((x, i) => decodeWith(schema.of, x, subPath(at, `[${i}]`)))
    case "record": {
      if (!isPlainObject(value)) fail(at, expected("object", value))
      const keys = Object.keys(value)
      if (keys.length > (schema.max ?? MAX_LIST)) overBudget(at, message("gridfinity.project.decode.tooManyEntries", { count: String(keys.length), max: String(schema.max ?? MAX_LIST) }))
      const out: Record<string, unknown> = {}
      for (const k of keys) out[k] = decodeWith(schema.of, value[k], subPath(at, `.${k}`))
      return out
    }
    case "object": {
      if (!isPlainObject(value)) fail(at, expected("object", value))
      const out: Record<string, unknown> = {}
      for (const [k, s] of Object.entries(schema.fields)) {
        const v = value[k]
        if (v === undefined) {
          // No default is filled in for a missing required field.
          if (!schema.optional.includes(k)) fail(subPath(at, `.${k}`), message("gridfinity.project.decode.missing"))
        } else out[k] = decodeWith(s, v, subPath(at, `.${k}`))
      }
      return out
    }
    case "layout":
      return decodeLayout(value, at, 0, { nodes: 0 })
  }
}

const tooManyParts = () => message("gridfinity.project.decode.layoutTooBig", { max: String(MAX_LAYOUT_NODES) })

function decodeLayout(value: unknown, path: DecodePath, depth: number, count: { nodes: number }): unknown {
  if (depth > MAX_LAYOUT_DEPTH) overBudget(path, message("gridfinity.project.decode.layoutTooDeep", { max: String(MAX_LAYOUT_DEPTH) }))
  if (++count.nodes > MAX_LAYOUT_NODES) overBudget(path, tooManyParts())
  if (!isPlainObject(value)) fail(path, expected("object", value))
  const out: Record<string, unknown> = {}
  if (value.id !== undefined) out.id = decodeWith({ t: "string" }, value.id, subPath(path, ".id"))
  if (value.nextId !== undefined) out.nextId = decodeWith(N, value.nextId, subPath(path, ".nextId"))
  if (value.kind === "leaf") return { kind: "leaf", ...out }
  if (value.kind !== "split") fail(subPath(path, ".kind"), message("gridfinity.project.decode.layoutKind", { value: String(JSON.stringify(value.kind)) }))
  const axis = decodeWith(enumOf(["x", "y"]), value.axis, subPath(path, ".axis"))
  if (!Array.isArray(value.children)) fail(subPath(path, ".children"), expected("list", value.children))
  if (count.nodes + value.children.length > MAX_LAYOUT_NODES) overBudget(path, tooManyParts())
  const weights = decodeWith({ t: "array", of: N, max: MAX_LAYOUT_NODES }, value.weights, subPath(path, ".weights")) as number[]
  const children = value.children.map((c, i) => decodeLayout(c, subPath(path, `.children[${i}]`), depth + 1, count))
  if (children.length < 2 || weights.length !== children.length) fail(path, message("gridfinity.project.decode.layoutSplit"))
  if (weights.some((w) => !(w > 0))) fail(subPath(path, ".weights"), message("gridfinity.project.decode.layoutWeights"))
  const split: Record<string, unknown> = { kind: "split", ...out, axis, weights, children }
  if (value.wallIds !== undefined) {
    const ids = decodeWith({ t: "array", of: { t: "string" }, max: MAX_LAYOUT_NODES }, value.wallIds, subPath(path, ".wallIds")) as string[]
    if (ids.length !== children.length - 1) fail(subPath(path, ".wallIds"), message("gridfinity.project.decode.layoutWallIds", { count: String(children.length - 1) }))
    split.wallIds = ids
  }
  return split
}

export const decodeBinParams = (v: unknown, path: DecodePath | string = "params"): BinParams => decodeWith(BIN_SCHEMA, v, path) as BinParams
export const decodeBaseplateParams = (v: unknown, path: DecodePath | string = "params"): BaseplateParams => decodeWith(BASEPLATE_SCHEMA, v, path) as BaseplateParams
export const decodeLidParams = (v: unknown, path: DecodePath | string = "params"): LidParams => decodeWith(LID_SCHEMA, v, path) as LidParams
export const decodeDrawersParams = (v: unknown, path: DecodePath | string = "params"): DrawersParams => decodeWith(DRAWERS_SCHEMA, v, path) as DrawersParams
