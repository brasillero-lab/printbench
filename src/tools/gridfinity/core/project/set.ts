import type { BedArea } from "@/shared/bed/bedArea"
import { partObjects } from "./objects"
import { message, type Message } from "@/shared/message"
import { BudgetError, DecodeError, errorMessages, type MessageList } from "@/tools/gridfinity/core/errors"
import { pathMessage } from "./schema"
import { decodePartSnapshot, otherVersionMessage, snapshotSpec, type PartSnapshot } from "./snapshot"

export interface SetEntry {
  /** Stable within the set (React keys). */
  id: string
  part: PartSnapshot
  quantity: number
}

/** Packs into the app-wide bed area; the set has none of its own. */
export interface PartSet {
  entries: SetEntry[]
}

export const MAX_QUANTITY = 999
export const SET_FORMAT = "printbench-conjunto"
export const SET_VERSION = 0
export const SET_STORAGE_KEY = "printbench:conjunto"

export const emptySet = (): PartSet => ({ entries: [] })

export const validQuantity = (q: number) => Number.isInteger(q) && q >= 1 && q <= MAX_QUANTITY

function newId(entries: readonly SetEntry[]): string {
  const used = new Set(entries.map((e) => e.id))
  let n = 1
  while (used.has(`e${n}`)) n++
  return `e${n}`
}

export function addEntry(set: PartSet, part: PartSnapshot, quantity = 1): PartSet {
  return { ...set, entries: [...set.entries, { id: newId(set.entries), part, quantity }] }
}

export function duplicateEntry(set: PartSet, id: string): PartSet {
  const i = set.entries.findIndex((e) => e.id === id)
  if (i < 0) return set
  const copy: SetEntry = { ...set.entries[i], id: newId(set.entries) }
  return { ...set, entries: [...set.entries.slice(0, i + 1), copy, ...set.entries.slice(i + 1)] }
}

export function removeEntry(set: PartSet, id: string): PartSet {
  return { ...set, entries: set.entries.filter((e) => e.id !== id) }
}

export function setQuantity(set: PartSet, id: string, quantity: number): PartSet {
  if (!validQuantity(quantity)) return set
  return { ...set, entries: set.entries.map((e) => (e.id === id ? { ...e, quantity } : e)) }
}

export function renameEntry(set: PartSet, id: string, name: string): PartSet {
  return { ...set, entries: set.entries.map((e) => (e.id === id ? { ...e, part: { ...e.part, name } } : e)) }
}

/** Every import budget is an edit-time limit too, so the editor never saves what it refuses to reopen. */
export function reopenRefusal(set: PartSet): MessageList | null {
  if (set.entries.length > MAX_SET_ENTRIES) return [message("gridfinity.project.set.full", { max: String(MAX_SET_ENTRIES) })]
  try {
    decodeSet(encodeSet(set))
    return null
  } catch (e) {
    return [message("gridfinity.project.set.unreopenable"), ...(errorMessages(e) ?? [message("gridfinity.project.raw", { text: (e as Error).message })])]
  }
}

export const entryObjects = (e: SetEntry, bedArea: BedArea) => partObjects(snapshotSpec(e.part), bedArea)

export function setTotals(set: PartSet, bedArea: BedArea): { objects: number; copies: number; invalid: number } {
  let objects = 0
  let copies = 0
  let invalid = 0
  for (const e of set.entries) {
    const o = entryObjects(e, bedArea)
    copies += e.quantity
    if (o) objects += e.quantity * o.total
    else invalid++
  }
  return { objects, copies, invalid }
}

export function encodeSet(set: PartSet): unknown {
  return {
    format: SET_FORMAT,
    version: SET_VERSION,
    entries: set.entries.map((e) => ({ id: e.id, quantity: e.quantity, part: e.part })),
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

export const MAX_SET_ENTRIES = 512

export function decodeSet(raw: unknown): PartSet {
  if (!isPlainObject(raw) || raw.format !== SET_FORMAT) throw new DecodeError([message("gridfinity.project.set.notSet")])
  if (raw.version !== SET_VERSION) throw new DecodeError([otherVersionMessage(raw.version, SET_VERSION, "set")])
  const unstable = (...detail: Message[]) => new DecodeError([message("gridfinity.project.set.unstable", { version: String(SET_VERSION) }), ...detail])
  const set = emptySet()
  if (!Array.isArray(raw.entries)) throw unstable(message("gridfinity.project.set.noEntries"))
  if (raw.entries.length > MAX_SET_ENTRIES) throw new BudgetError([message("gridfinity.project.set.overBudget", { count: String(raw.entries.length), max: String(MAX_SET_ENTRIES) })])
  const used = new Set<string>()
  raw.entries.forEach((e, i) => {
    const where = pathMessage({ root: "entry", item: i + 1, rest: "" })
    if (!isPlainObject(e)) throw unstable(where, message("gridfinity.project.decode.objectExpected"))
    if (typeof e.id !== "string" || !e.id) throw unstable(where, message("gridfinity.project.set.entryId", { value: String(JSON.stringify(e.id)) }))
    const quantity = e.quantity
    if (quantity === undefined) throw unstable(where, message("gridfinity.project.set.noQuantity"))
    if (typeof quantity !== "number" || !validQuantity(quantity)) throw unstable(where, message("gridfinity.project.set.quantity", { value: String(JSON.stringify(quantity)), max: String(MAX_QUANTITY) }))
    if (!isPlainObject(e.part)) throw unstable(where, message(e.part === undefined ? "gridfinity.project.set.noPart" : "gridfinity.project.set.partNotObject"))
    const part = decodePartSnapshot(e.part, { path: { root: "entryPart", item: i + 1, rest: "" } })
    const id = used.has(e.id) ? newId(set.entries) : e.id
    used.add(id)
    set.entries.push({ id, part, quantity })
  })
  return set
}

/** Calls may throw (quota, blocked storage). */
export type SetStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

export const SET_BACKUP_KEY = `${SET_STORAGE_KEY}:ilegivel`

export function readSet(storage: SetStorage | null): PartSet | null {
  try {
    const text = storage?.getItem(SET_STORAGE_KEY) ?? null
    return text === null ? null : decodeSet(JSON.parse(text))
  } catch {
    return null
  }
}

/** Never writes SET_STORAGE_KEY (another tab may have saved a valid set by now): an unreadable set stays until the first edit replaces it. */
export function loadSet(storage: SetStorage | null): { set: PartSet; warning?: MessageList } {
  let text: string | null
  try {
    text = storage?.getItem(SET_STORAGE_KEY) ?? null
  } catch {
    return { set: emptySet() }
  }
  if (text === null || !storage) return { set: emptySet() }
  try {
    return { set: decodeSet(JSON.parse(text)) }
  } catch (e) {
    const why = e instanceof DecodeError ? e.messages : [message("gridfinity.project.set.badJson")]
    try {
      if (storage.getItem(SET_BACKUP_KEY) === text) return { set: emptySet(), warning: KNOWN_UNREADABLE }
      storage.setItem(SET_BACKUP_KEY, text)
    } catch {
      return {
        set: emptySet(),
        warning: [message("gridfinity.project.set.unreadableNoBackup"), ...why],
      }
    }
    return { set: emptySet(), warning: [message("gridfinity.project.set.unreadable"), ...why] }
  }
}

export const KNOWN_UNREADABLE: MessageList = [message("gridfinity.project.set.knownUnreadable")]

const NOT_SAVED: MessageList = [message("gridfinity.project.set.notSaved")]

/** Blocked storage (null) is a failure too, not a silent success. */
export function saveSet(storage: SetStorage | null, set: PartSet): MessageList | null {
  if (!storage) return NOT_SAVED
  try {
    storage.setItem(SET_STORAGE_KEY, JSON.stringify(encodeSet(set)))
    return null
  } catch {
    return NOT_SAVED
  }
}
