import { useCallback, useLayoutEffect, useMemo, useReducer, useState } from "react"

const MERGE_WINDOW_MS = 1000
const LIMIT = 200

export interface State<T> {
  past: T[]
  present: T
  future: T[]
  base: T | undefined
  lastKey: string | undefined
  lastAt: number
  // A draft read back from the tab's storage that the user has neither edited nor confirmed yet.
  recovered?: T
}

export type Action<T> =
  | { type: "set"; update: (present: T, base: T) => T; mergeKey?: string; at: number }
  | { type: "begin" }
  | { type: "commit" }
  | { type: "cancel" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "seal" }
  | { type: "settle" }

export function historyReducer<T>(s: State<T>, a: Action<T>): State<T> {
  switch (a.type) {
    case "set": {
      const next = a.update(s.present, s.base === undefined ? s.present : s.base)
      if (Object.is(next, s.present)) return s
      if (s.base !== undefined) return { ...s, present: next, recovered: undefined }
      const merge = a.mergeKey !== undefined && a.mergeKey === s.lastKey && a.at - s.lastAt < MERGE_WINDOW_MS
      return {
        ...s,
        past: merge ? s.past : [...s.past, s.present].slice(-LIMIT),
        present: next,
        future: [],
        lastKey: a.mergeKey,
        lastAt: a.at,
        recovered: undefined,
      }
    }
    case "begin":
      return s.base !== undefined ? s : { ...s, base: s.present }
    case "commit": {
      if (s.base === undefined) return s
      const changed = !Object.is(s.base, s.present)
      return {
        ...s,
        past: changed ? [...s.past, s.base].slice(-LIMIT) : s.past,
        future: changed ? [] : s.future,
        base: undefined,
        lastKey: undefined,
      }
    }
    case "cancel":
      return s.base === undefined ? s : { ...s, present: s.base, base: undefined, lastKey: undefined }
    case "undo": {
      if (s.base !== undefined || !s.past.length) return s
      return {
        ...s,
        past: s.past.slice(0, -1),
        present: s.past[s.past.length - 1],
        future: [s.present, ...s.future],
        lastKey: undefined,
        recovered: undefined,
      }
    }
    case "redo": {
      if (s.base !== undefined || !s.future.length) return s
      return {
        ...s,
        past: [...s.past, s.present],
        present: s.future[0],
        future: s.future.slice(1),
        lastKey: undefined,
        recovered: undefined,
      }
    }
    case "seal":
      return s.lastKey === undefined ? s : { ...s, lastKey: undefined }
    case "settle":
      return s.recovered === undefined ? s : { ...s, recovered: undefined }
  }
}

export interface History<T> {
  value: T
  /** During a transaction, base stays at the starting value. Outside it, base equals present. */
  set: (update: (present: T, base: T) => T, mergeKey?: string) => void
  begin: () => void
  commit: () => void
  cancel: () => void
  undo: () => void
  redo: () => void
  /** Runs `apply` as its own step: it never merges with the edits around it. */
  isolate: (apply: () => void) => void
  /** Accepts the recovered draft as it is. */
  settle: () => void
  canUndo: boolean
  canRedo: boolean
  /** The draft this editor reopened from the tab's storage, until the user edits or settles it. */
  recovered: T | undefined
}

export interface DraftCodec<T> {
  key: string
  encode: (value: T) => string
  /** `undefined` for anything unreadable. */
  decode: (raw: string) => T | undefined
  /** Read once when the tab has no draft yet, for a value an older build kept elsewhere. */
  legacy?: { read: () => T | undefined; markOffered: () => void }
}

/**
 * Holds one editor's history for this page load, so an editor mounted again after a navigation resumes it, and
 * mirrors the last committed value into the tab's sessionStorage, so a reload or a restored tab can offer it back.
 */
export interface HistorySlot<T> {
  read: () => State<T> | undefined
  write: (state: State<T>) => void
  recover: () => T | undefined
}

function tabStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null
  } catch {
    return null
  }
}

export function historySlot<T>(codec?: DraftCodec<T>, storage = tabStorage): HistorySlot<T> {
  let kept: State<T> | undefined
  let saved: T | undefined
  return {
    read: () => kept,
    write: (state) => {
      kept = state
      if (!codec || state.base !== undefined || Object.is(saved, state.present)) return
      try {
        const store = storage()
        if (!store) return
        // A fresh mount can mean the stored draft was unreadable. Keep it until the first edit.
        const fresh = saved === undefined && state.recovered === undefined && !state.past.length && !state.future.length
        if (fresh && store.getItem(codec.key) !== null) return
        const migrating = saved === undefined && state.recovered !== undefined && codec.legacy && store.getItem(codec.key) === null
        store.setItem(codec.key, codec.encode(state.present))
        saved = state.present
        if (migrating) codec.legacy?.markOffered()
      } catch {
        // Private mode or a full quota: the draft lives on in memory for this page load.
      }
    },
    recover: () => {
      if (!codec) return undefined
      try {
        const raw = storage()?.getItem(codec.key)
        if (raw != null) return codec.decode(raw)
      } catch {
        return undefined
      }
      return codec.legacy?.read()
    },
  }
}

// React can retry an initializer, so reading a legacy draft must not consume it.
export function legacyLocalDraft<T>(key: string, decode: (raw: string) => T | undefined) {
  const marker = `${key}:oferecido`
  return {
    read() {
      try {
        if (typeof localStorage === "undefined" || localStorage.getItem(marker) !== null) return undefined
        const raw = localStorage.getItem(key)
        return raw === null ? undefined : decode(raw)
      } catch {
        return undefined
      }
    },
    markOffered: () => localStorage.setItem(marker, "1"),
  }
}

function fresh<T>(present: T, recovered?: T): State<T> {
  return { past: [], present, future: [], base: undefined, lastKey: undefined, lastAt: 0, recovered }
}

/**
 * `fit` adapts a resumed value to this editor (the part its route opened). When it changes the value, the history
 * starts over from the adapted value: its steps belonged to another part.
 */
function resume<T>(kept: State<T>, fit?: (value: T) => T): State<T> {
  // A drag still open when the editor unmounted is dropped, as Escape would.
  const s = historyReducer(kept, { type: "cancel" })
  if (!fit) return s
  const present = fit(s.present)
  if (Object.is(present, s.present)) return s
  return fresh(present, s.recovered === undefined ? undefined : present)
}

export function useHistory<T>(initial: T, slot?: HistorySlot<T>, fit?: (value: T) => T): History<T> {
  // Read once, at mount: the render never depends on the slot afterwards.
  const [boot] = useState((): State<T> => {
    const kept = slot?.read()
    if (kept) return resume(kept, fit)
    const recovered = slot?.recover()
    if (recovered === undefined) return fresh(initial)
    const present = fit ? fit(recovered) : recovered
    return fresh(present, present)
  })
  const [state, dispatch] = useReducer(historyReducer<T>, boot)
  // At commit, before a navigation renders the next editor, which reads the slot as it mounts.
  useLayoutEffect(() => {
    slot?.write(state)
  }, [slot, state])
  const set = useCallback(
    (update: (present: T, base: T) => T, mergeKey?: string) => dispatch({ type: "set", update, mergeKey, at: Date.now() }),
    []
  )
  const begin = useCallback(() => dispatch({ type: "begin" }), [])
  const commit = useCallback(() => dispatch({ type: "commit" }), [])
  const cancel = useCallback(() => dispatch({ type: "cancel" }), [])
  const undo = useCallback(() => dispatch({ type: "undo" }), [])
  const redo = useCallback(() => dispatch({ type: "redo" }), [])
  const settle = useCallback(() => dispatch({ type: "settle" }), [])
  const isolate = useCallback((apply: () => void) => {
    dispatch({ type: "seal" })
    apply()
    dispatch({ type: "seal" })
  }, [])
  return useMemo(
    () => ({
      value: state.present,
      set,
      begin,
      commit,
      cancel,
      undo,
      redo,
      isolate,
      settle,
      canUndo: state.past.length > 0 && state.base === undefined,
      canRedo: state.future.length > 0 && state.base === undefined,
      recovered: state.recovered,
    }),
    [state, set, begin, commit, cancel, undo, redo, isolate, settle]
  )
}
