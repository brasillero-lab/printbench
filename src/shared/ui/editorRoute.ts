import { createContext, useContext, type ReactNode } from "react"

interface Route {
  part: string
  navigation: ReactNode
  compatNote?: string
  // Navigates to another part of the same tool, so the address and the breadcrumb follow the editor.
  open: (part: string) => void
}

export const EditorRoute = createContext<Route | null>(null)

export function useRoutePart<T extends string>(allowed: readonly T[]): T | null {
  const part = useContext(EditorRoute)?.part
  return part && (allowed as readonly string[]).includes(part) ? (part as T) : null
}

export function useOpenPart() {
  return useContext(EditorRoute)?.open
}
