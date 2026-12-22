import { describe, expect, it } from "vitest"

import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { KNOWN_UNREADABLE, MAX_SET_ENTRIES, SET_BACKUP_KEY, SET_STORAGE_KEY, addEntry, duplicateEntry, emptySet, encodeSet, removeEntry, reopenRefusal, type PartSet } from "@/tools/gridfinity/core/project/set"
import { snapshotPart } from "@/tools/gridfinity/core/project/snapshot"
import { MemoryStorage } from "@/shared/test/memoryStorage"
import { listText } from "@/tools/gridfinity/core/textTesting"
import { message } from "@/shared/message"
import { openSetSession, type SetSession } from "./setSession"

const NOW = new Date("2026-11-20T12:00:00.000Z")
const OLD = JSON.stringify({ format: "printbench-conjunto", version: 1, entries: [] })
const oneBin = (): PartSet => addEntry(emptySet(), snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW }))
const saved = (storage: MemoryStorage) => JSON.parse(storage.getItem(SET_STORAGE_KEY)!) as unknown

/** StrictMode runs the initializer twice and keeps the first result. */
function strictOpen(storage: MemoryStorage): SetSession {
  const session = openSetSession(() => storage)
  openSetSession(() => storage)
  return session
}

describe("set session (usePartSet without React)", () => {
  it("loading never writes or removes the saved set; the first edit replaces it", () => {
    const storage = new MemoryStorage()
    storage.data.set(SET_STORAGE_KEY, OLD)
    const session = strictOpen(storage)
    expect(session.initial.set).toEqual(emptySet())
    expect(listText(session.initial.warning!)).toMatch(/^O conjunto salvo não pôde ser lido e foi guardado à parte; começando vazio\. Este conjunto foi salvo por outra versão do printbench \(v1\)/)
    expect(storage.writes).toEqual([SET_BACKUP_KEY])
    expect(storage.getItem(SET_STORAGE_KEY)).toBe(OLD)
    expect(storage.getItem(SET_BACKUP_KEY)).toBe(OLD)
    const edited = session.edit(() => oneBin())
    expect(edited.notice).toBeNull()
    expect(saved(storage)).toEqual(encodeSet(edited.set))
  })

  it("reload before any edit: a known unreadable set, a short note, nothing written", () => {
    const storage = new MemoryStorage()
    storage.data.set(SET_STORAGE_KEY, OLD)
    strictOpen(storage)
    storage.writes.length = 0
    expect(strictOpen(storage).initial).toEqual({ set: emptySet(), warning: KNOWN_UNREADABLE })
    expect(storage.writes).toEqual([])
  })

  it("two tabs: A loading the unreadable set while B saves a valid one never deletes B's save", () => {
    const storage = new MemoryStorage()
    const b = openSetSession(() => storage)
    storage.data.set(SET_STORAGE_KEY, OLD)
    const theirs = oneBin()
    // A pauses right after reading the active key; B adds a part and saves; then A carries on.
    storage.afterGet = (key) => {
      if (key !== SET_STORAGE_KEY) return
      storage.afterGet = null
      b.edit(() => theirs)
    }
    const a = openSetSession(() => storage)
    expect(a.initial.set).toEqual(emptySet())
    expect(storage.getItem(SET_BACKUP_KEY)).toBe(OLD)
    expect(saved(storage)).toEqual(encodeSet(theirs))
    expect(openSetSession(() => storage).initial).toEqual({ set: theirs })
    expect(a.adopt()).toEqual(theirs)
  })

  it("a saved set that can't be copied aside stays untouched, with an accurate warning, until the user edits", () => {
    const storage = new MemoryStorage([SET_BACKUP_KEY])
    storage.data.set(SET_STORAGE_KEY, OLD)
    const session = strictOpen(storage)
    expect(listText(session.initial.warning!)).toMatch(/^O conjunto salvo não pôde ser lido, e não foi possível guardar uma cópia à parte \(armazenamento cheio ou bloqueado\): o conjunto antigo continua salvo neste navegador e não foi aberto\. Mudar o conjunto agora o substitui\. Este conjunto foi salvo por outra versão do printbench \(v1\)/)
    expect(storage.writes).toEqual([])
    expect(storage.getItem(SET_STORAGE_KEY)).toBe(OLD)
    expect(strictOpen(storage).initial.warning).toEqual(session.initial.warning)
    expect(session.edit(() => oneBin()).notice).toBeNull()
    expect(saved(storage)).toEqual(encodeSet(oneBin()))
  })

  it("adopting another tab's valid save ends the load warning (and only that notice)", () => {
    const storage = new MemoryStorage([SET_BACKUP_KEY])
    storage.data.set(SET_STORAGE_KEY, OLD)
    const a = openSetSession(() => storage)
    const warning = a.initial.warning!
    expect(listText(warning)).toMatch(/continua salvo neste navegador/)
    expect(a.adopt()).toBeNull()
    expect(a.withoutLoadWarning(warning)).toBeNull()
    storage.data.set(SET_STORAGE_KEY, JSON.stringify(encodeSet(oneBin())))
    expect(a.adopt()).toEqual(oneBin())
    expect(a.withoutLoadWarning(warning)).toBeNull()
    const other = [message("gridfinity.project.set.notSaved")]
    expect(a.withoutLoadWarning(other)).toBe(other)
    expect(a.withoutLoadWarning(null)).toBeNull()
  })

  it("a readable set: opening writes nothing; each edit applies to the current set and saves once; a failed save is reported", () => {
    const set = oneBin()
    const storage = new MemoryStorage()
    storage.data.set(SET_STORAGE_KEY, JSON.stringify(encodeSet(set)))
    const session = strictOpen(storage)
    expect(session.initial).toEqual({ set })
    expect(storage.writes).toEqual([])
    expect(session.edit((s) => addEntry(s, set.entries[0].part))).toEqual({ set: addEntry(set, set.entries[0].part), notice: null })
    expect(session.edit(() => emptySet())).toEqual({ set: emptySet(), notice: null })
    expect(storage.writes).toEqual([SET_STORAGE_KEY, SET_STORAGE_KEY])
    const full = new MemoryStorage([SET_STORAGE_KEY])
    expect(listText(openSetSession(() => full).edit(() => set).notice!)).toMatch(/Não foi possível salvar o conjunto/)
  })

  it("following another tab is not an edit: nothing is saved back; the next edit applies to the followed set", () => {
    const storage = new MemoryStorage()
    const session = strictOpen(storage)
    const theirs = oneBin()
    storage.data.set(SET_STORAGE_KEY, JSON.stringify(encodeSet(theirs)))
    expect(session.adopt()).toEqual(theirs)
    expect(storage.writes).toEqual([])
    expect(session.edit((s) => s).set).toEqual(theirs)
  })

  it("an editor opened again in the tab resumes the session's set even when storage refused the save", () => {
    const full = new MemoryStorage([SET_STORAGE_KEY])
    const session = openSetSession(() => full)
    const set = oneBin()
    session.edit(() => set)
    expect(session.adopt()).toBeNull()
    expect(session.current()).toBe(set)
  })
})

describe("the editor never keeps a set it can't reopen (P1b final)", () => {
  it("duplicating up to 512 entries works and reopens; the 513th is refused with the reason, nothing changed or saved", () => {
    const storage = new MemoryStorage()
    const session = openSetSession(() => storage)
    const template = oneBin().entries[0]
    const seeded = {
      entries: Array.from({ length: MAX_SET_ENTRIES - 1 }, (_, i) => ({
        ...template,
        id: `e${i + 1}`,
      })),
    }
    const at511 = session.edit(() => seeded).set
    expect(at511.entries).toHaveLength(MAX_SET_ENTRIES - 1)
    const set = session.edit((s) => duplicateEntry(s, s.entries[0].id)).set
    expect(set.entries).toHaveLength(512)
    const before = storage.getItem(SET_STORAGE_KEY)
    const refused = session.edit((s) => duplicateEntry(s, s.entries[0].id))
    expect(refused.set).toBe(set)
    expect(listText(refused.notice!)).toBe("O conjunto já tem 512 peças, o máximo que o printbench abre de volta. Remova uma antes de acrescentar outra.")
    expect(storage.getItem(SET_STORAGE_KEY)).toBe(before)
    expect(openSetSession(() => storage).initial.set.entries).toHaveLength(512)
    const fewer = session.edit((s) => removeEntry(s, s.entries[0].id)).set
    expect(session.edit((s) => duplicateEntry(s, s.entries[0].id)).set.entries).toHaveLength(fewer.entries.length + 1)
  })

  it("any other edit the decoder would refuse is refused too (a part over the layout budget), with the decoder's detail", () => {
    const storage = new MemoryStorage()
    const session = openSetSession(() => storage)
    const kept = session.edit(() => oneBin()).set
    const wide = { kind: "split" as const, axis: "x" as const, weights: Array(600).fill(1), children: Array.from({ length: 600 }, () => ({ kind: "leaf" as const })) }
    const refused = session.edit((s) => addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, layout: wide } }, { now: NOW })))
    expect(refused.set).toBe(kept)
    expect(listText(refused.notice!)).toMatch(/^Essa mudança deixaria o conjunto impossível de abrir de novo, e não foi feita\. Detalhe: .*divisórias demais/)
    expect(reopenRefusal(kept)).toBeNull()
  })
})
