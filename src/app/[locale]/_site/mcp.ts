import { createMcpHandler, fromJsonSchema, McpServer, SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/server"
import type { Locale } from "next-intl"
import { getTranslations } from "next-intl/server"
import { routing } from "@/i18n/routing"
import { catalogText, pathOf, pieces, search } from "../_library/library"
import { describeGenerator, generatorProperties } from "./generators"
import { ORIGIN, REPOSITORY } from "./site"

// With the final slash: without it Next answers with a redirect, which some clients don't follow on a POST.
export const MCP_URL = `${ORIGIN}/mcp/`
export const CARD_URL = `${MCP_URL}server-card/`

const info = {
  name: "dev.printbench/generators",
  title: "printbench",
  version: "1.0.0",
  description: "Finds printbench’s 3D-printable part generators and returns the links that open them.",
  websiteUrl: `${ORIGIN}/`,
  icons: [{ src: `${ORIGIN}/icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] }],
}
// The list only changes with a deploy.
const capabilities = { tools: { listChanged: false } }

const inputSchema = fromJsonSchema<{ query?: string; language?: Locale }>({
  type: "object",
  properties: {
    query: { type: "string", maxLength: 200, description: "Words to search for, in English or Portuguese. Every word must match. Leave out to list every generator." },
    language: { type: "string", enum: [...routing.locales], default: "en", description: "Language of the names and descriptions." },
  },
  additionalProperties: false,
})
const outputSchema = fromJsonSchema({
  type: "object",
  properties: {
    generators: {
      type: "array",
      items: {
        type: "object",
        properties: { ...generatorProperties, url: { type: "string", description: "Opens the generator in a browser." } },
        required: [...Object.keys(generatorProperties), "url"],
      },
    },
  },
  required: ["generators"],
})

async function listGenerators({ query = "", language = "en" }: { query?: string; language?: Locale }) {
  const texts = await Promise.all(routing.locales.map(async (locale) => catalogText(await getTranslations({ locale, namespace: "catalog" }))))
  const text = texts[routing.locales.indexOf(language)]
  const found = search(pieces, query, (piece) => texts.map(({ describe }) => describe(piece)).join(" "))
  return { generators: found.map((piece) => ({ ...describeGenerator(piece, text), url: ORIGIN + pathOf(piece) })) }
}

const handler = createMcpHandler(
  () => {
    const server = new McpServer(info, {
      capabilities,
      instructions:
        "printbench generates 3D-printable parts in the person's browser. This server only finds generators: give the person the link, and they set the dimensions, check the part in 3D and export it as 3MF or STL. It can't build parts or export files.",
    })
    server.registerTool(
      "list_generators",
      {
        title: "List generators",
        description: "List printbench's 3D-printable part generators, or search them by part, use or system. Returns the link that opens each one.",
        inputSchema,
        outputSchema,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (input) => {
        const result = await listGenerators(input)
        return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] }
      }
    )
    return server
  },
  // Nothing here ever changes while the server runs, so no client needs a stream held open.
  { maxSubscriptions: 0, maxRequestBodySize: 64 * 1024 }
)

// An answer takes milliseconds. Without a limit, a client that sends a call and its cancellation together keeps the stream open.
const DEADLINE_MS = 10_000

/** Answers one MCP request. Nothing is kept between requests. */
export async function answerMcp(request: Request) {
  const response = await handler.fetch(request)
  if (!response.body) return response
  const reader = response.body.getReader()
  const deadline = setTimeout(() => void reader.cancel(), DEADLINE_MS)
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (!done) return controller.enqueue(value)
      clearTimeout(deadline)
      controller.close()
    },
    cancel(reason) {
      clearTimeout(deadline)
      return reader.cancel(reason)
    },
  })
  return new Response(body, response)
}

/** The MCP Server Card: who the server is and where it answers. */
export const serverCard = {
  $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
  ...info,
  repository: { url: REPOSITORY, source: "github" },
  remotes: [{ type: "streamable-http", url: MCP_URL, supportedProtocolVersions: ["2026-07-28", ...SUPPORTED_PROTOCOL_VERSIONS] }],
}

/** The card with the members of the first draft (SEP-1649), which readers of its well-known address still look for. */
export const wellKnownServerCard = {
  ...serverCard,
  serverInfo: { name: info.name, title: info.title, version: info.version },
  protocolVersion: SUPPORTED_PROTOCOL_VERSIONS[0],
  transport: { type: "streamable-http", endpoint: MCP_URL },
  capabilities,
}

/** The AI Catalog that leads clients from the domain to the card. */
export const aiCatalog = {
  // The catalog format is a release candidate: 1.0 is reserved for its final version.
  specVersion: "0.9",
  entries: [{ identifier: "urn:air:printbench.dev:generators:mcp", displayName: info.title, type: "application/mcp-server-card+json", url: CARD_URL }],
}

/** A public JSON document that pages on other sites may read. */
export const discoveryResponse = (body: object, type: string) =>
  new Response(JSON.stringify(body, null, 2), {
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" },
  })
