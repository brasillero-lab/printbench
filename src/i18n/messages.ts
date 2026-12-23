import type { Messages } from "next-intl"

export type Namespace = keyof Messages

// Every page gets the shell; an editor adds its tool's namespaces (see the editor route).
export const SHELL_NAMESPACES = ["app", "catalog", "shared", "ui"] as const satisfies readonly Namespace[]

export function pickMessages(messages: Messages, namespaces: readonly Namespace[]): Partial<Messages> {
  return Object.fromEntries(namespaces.map((ns) => [ns, messages[ns]]))
}
