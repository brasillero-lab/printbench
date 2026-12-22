import type { MessageList } from "@/tools/gridfinity/core/errors"
import { loadSet, readSet, reopenRefusal, saveSet, type PartSet, type SetStorage } from "@/tools/gridfinity/core/project/set"

/** Opening never writes the saved set (only its backup), so neither StrictMode replays nor another tab can erase a save. */
export interface SetSession {
  initial: { set: PartSet; warning?: MessageList }
  edit(f: (s: PartSet) => PartSet): { set: PartSet; notice: MessageList | null }
  adopt(): PartSet | null
  current(): PartSet
  withoutLoadWarning(notice: MessageList | null): MessageList | null
}

export function openSetSession(storage: () => SetStorage | null): SetSession {
  const loaded = loadSet(storage())
  let current = loaded.set
  return {
    initial: { set: loaded.set, ...(loaded.warning ? { warning: loaded.warning } : {}) },
    edit(f) {
      const next = f(current)
      // Never keep a set the decoder would refuse to reopen.
      const refusal = next === current ? null : reopenRefusal(next)
      if (refusal) return { set: current, notice: refusal }
      current = next
      return { set: current, notice: saveSet(storage(), current) }
    },
    adopt() {
      const set = readSet(storage())
      if (set) current = set
      return set
    },
    current: () => current,
    withoutLoadWarning: (notice) => (notice !== null && notice === loaded.warning ? null : notice),
  }
}
