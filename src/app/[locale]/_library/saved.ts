import { useSyncExternalStore } from "react"
import { type Collection, type Piece, pieces } from "./library"

const key = (collection: Collection) => "printbench:prototipos:" + collection
const change = "printbench:prototipos"
function subscribe(onChange: () => void) {
  window.addEventListener(change, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(change, onChange)
    window.removeEventListener("storage", onChange)
  }
}
function read(collection: Collection) {
  try {
    return localStorage.getItem(key(collection)) ?? ""
  } catch {
    return ""
  }
}
function update(collection: Collection, id: string) {
  const ids = read(collection).split(",").filter(Boolean)
  const next = ids.filter((item) => item !== id)
  if (collection === "recentes" || !ids.includes(id)) next.unshift(id)
  try {
    localStorage.setItem(key(collection), next.join(","))
    window.dispatchEvent(new Event(change))
  } catch {
    return
  }
}
export const recordVisit = (p: Piece) => update("recentes", p.id)
export const toggleStar = (p: Piece) => update("favoritos", p.id)
export function useSaved(collection: Collection) {
  const ids = useSyncExternalStore<string | null>(
    subscribe,
    () => read(collection),
    () => null
  )
  if (ids === null) return null
  return ids
    .split(",")
    .map((id) => pieces.find((p) => p.id === id))
    .filter((p): p is Piece => Boolean(p))
}
