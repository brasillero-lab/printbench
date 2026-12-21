import { createContext } from "react"

// Only while one is active may the preview show an intermediate result of an older revision.
export interface ControlDrag {
  start(): void
  end(): void
}

export const ControlDragContext = createContext<ControlDrag>({ start() {}, end() {} })
