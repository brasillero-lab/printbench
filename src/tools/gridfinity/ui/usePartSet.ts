import { useCallback, useEffect, useState } from "react"

import { SET_STORAGE_KEY, type PartSet, type SetStorage } from "@/tools/gridfinity/core/project/set"
import type { MessageList } from "@/tools/gridfinity/core/errors"
import { openSetSession, type SetSession } from "./setSession"

/** Reading the property itself can throw. */
function browserStorage(): SetStorage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// Outlives the editor, so a part opened later in this tab keeps the set even when storage refuses it.
let kept: SetSession | undefined

function resume() {
  if (!kept) {
    kept = openSetSession(browserStorage)
    return { session: kept, set: kept.initial.set, warning: kept.initial.warning ?? null }
  }
  // Another tab may have saved while no editor listened.
  return { session: kept, set: kept.adopt() ?? kept.current(), warning: null }
}

export function usePartSet() {
  const [initial] = useState(resume)
  const { session } = initial
  const [set, setSet] = useState<PartSet>(initial.set)
  const [notice, setNotice] = useState<MessageList | null>(initial.warning)

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SET_STORAGE_KEY || e.newValue === null) return
      const adopted = session.adopt()
      if (!adopted) return
      setSet(adopted)
      setNotice(session.withoutLoadWarning)
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [session])

  const update = useCallback(
    (f: (s: PartSet) => PartSet) => {
      const next = session.edit(f)
      setSet(next.set)
      setNotice(next.notice)
    },
    [session]
  )
  return { set, update, notice, setNotice }
}
