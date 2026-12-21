import type { BedArea } from "@/shared/bed/bedArea"
import { partObjects } from "./objects"
import { BudgetError, DecodeError } from "./schema"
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
export function reopenRefusal(set: PartSet): string | null {
  if (set.entries.length > MAX_SET_ENTRIES) return `O conjunto já tem ${MAX_SET_ENTRIES} peças, o máximo que o printbench abre de volta. Remova uma antes de acrescentar outra.`
  try {
    decodeSet(encodeSet(set))
    return null
  } catch (e) {
    return `Essa mudança deixaria o conjunto impossível de abrir de novo, e não foi feita. Detalhe: ${(e as Error).message}`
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
  if (!isPlainObject(raw) || raw.format !== SET_FORMAT) throw new DecodeError("Não é um arquivo de conjunto do printbench.")
  if (raw.version !== SET_VERSION) throw new DecodeError(otherVersionMessage(raw.version, SET_VERSION, "Este conjunto", "salvo"))
  const unstable = (detail: string) =>
    new DecodeError(`Este conjunto está no formato v${SET_VERSION}, que ainda está mudando, e não pôde ser aberto (provavelmente foi salvo por uma versão anterior do printbench em desenvolvimento). Detalhe: ${detail}`)
  const set = emptySet()
  if (!Array.isArray(raw.entries)) throw unstable("conjunto sem a lista de peças.")
  if (raw.entries.length > MAX_SET_ENTRIES) throw new BudgetError(`Este conjunto passa da capacidade de cálculo do printbench (${raw.entries.length} peças; máximo ${MAX_SET_ENTRIES}) e não foi aberto.`)
  const used = new Set<string>()
  raw.entries.forEach((e, i) => {
    const where = `Item ${i + 1}`
    if (!isPlainObject(e)) throw unstable(`${where}: esperava um objeto.`)
    if (typeof e.id !== "string" || !e.id) throw unstable(`${where}: id ausente ou inválido (${JSON.stringify(e.id)}).`)
    const quantity = e.quantity
    if (quantity === undefined) throw unstable(`${where}: quantidade ausente.`)
    if (typeof quantity !== "number" || !validQuantity(quantity)) throw unstable(`${where}: quantidade inválida (${JSON.stringify(quantity)}; inteiro de 1 a ${MAX_QUANTITY}).`)
    if (!isPlainObject(e.part)) throw unstable(`${where}: peça ${e.part === undefined ? "ausente" : "inválida (esperava um objeto)"}.`)
    const part = decodePartSnapshot(e.part, { path: `${where}, peça` })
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
export function loadSet(storage: SetStorage | null): { set: PartSet; warning?: string } {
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
    const why = e instanceof DecodeError ? e.message : "JSON ilegível."
    try {
      if (storage.getItem(SET_BACKUP_KEY) === text) return { set: emptySet(), warning: KNOWN_UNREADABLE }
      storage.setItem(SET_BACKUP_KEY, text)
    } catch {
      return {
        set: emptySet(),
        warning: `O conjunto salvo não pôde ser lido, e não foi possível guardar uma cópia à parte (armazenamento cheio ou bloqueado): o conjunto antigo continua salvo neste navegador e não foi aberto. Mudar o conjunto agora o substitui. ${why}`,
      }
    }
    return { set: emptySet(), warning: `O conjunto salvo não pôde ser lido e foi guardado à parte; começando vazio. ${why}` }
  }
}

export const KNOWN_UNREADABLE = "O conjunto salvo não pôde ser lido (já guardado à parte); começando vazio."

const NOT_SAVED = "Não foi possível salvar o conjunto neste navegador (armazenamento cheio ou bloqueado). Salve o .json para não perder."

/** Blocked storage (null) is a failure too, not a silent success. */
export function saveSet(storage: SetStorage | null, set: PartSet): string | null {
  if (!storage) return NOT_SAVED
  try {
    storage.setItem(SET_STORAGE_KEY, JSON.stringify(encodeSet(set)))
    return null
  } catch {
    return NOT_SAVED
  }
}
