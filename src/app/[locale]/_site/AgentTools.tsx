"use client"

import { useTranslations } from "next-intl"
import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { catalogText, isBeta, pathOf, pieces, search } from "../_library/library"
import { registerTool, type AgentTool } from "./webmcp"

const paths = pieces.map(pathOf)
const generator = {
  type: "object",
  properties: { name: { type: "string" }, system: { type: "string" }, description: { type: "string" }, path: { type: "string" }, beta: { type: "boolean", description: "The fit is still being tested." } },
  required: ["name", "system", "description", "path", "beta"],
}

/** The library's search and links, offered as WebMCP tools to an agent running in the browser. */
export function AgentTools() {
  const t = useTranslations("catalog")
  const router = useRouter()
  useEffect(() => {
    const { systemName, label, description, describe } = catalogText(t)
    const tools: AgentTool[] = [
      {
        name: "list_generators",
        description: "List printbench's 3D-printable part generators, or search them by part, use or system. Names come in the page's language.",
        inputSchema: { type: "object", properties: { query: { type: "string", description: "Words to search for. Leave out to list every generator." } } },
        outputSchema: { type: "object", properties: { generators: { type: "array", items: generator } }, required: ["generators"] },
        annotations: { readOnlyHint: true },
        execute: ({ query }) => ({
          generators: search(pieces, typeof query === "string" ? query : "", describe).map((piece) => ({
            name: label(piece),
            system: systemName(piece.tool),
            description: description(piece),
            path: pathOf(piece),
            beta: isBeta(piece),
          })),
        }),
      },
      {
        name: "open_generator",
        description: "Open a generator's editor in this tab, where the person sets the dimensions, sees the part in 3D and exports it as 3MF or STL.",
        inputSchema: { type: "object", properties: { path: { type: "string", enum: paths, description: "The generator's path, from list_generators." } }, required: ["path"] },
        outputSchema: { type: "object", properties: { opened: { type: "string" } }, required: ["opened"] },
        annotations: { readOnlyHint: false },
        execute: ({ path }) => {
          if (typeof path !== "string" || !paths.includes(path)) throw new Error(`Unknown generator. Use one of: ${paths.join(", ")}`)
          router.push(path)
          return { opened: path }
        },
      },
    ]
    const registration = new AbortController()
    for (const tool of tools) void registerTool(tool, registration.signal)
    return () => registration.abort()
  }, [t, router])
  return null
}
