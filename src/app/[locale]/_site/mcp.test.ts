import { afterEach, expect, test, vi } from "vitest"
import type { Namespace } from "@/i18n/messages"
import type { routing } from "@/i18n/routing"
import { translator } from "@/i18n/testing"
import { aiCatalog, answerMcp, serverCard, wellKnownServerCard } from "./mcp"

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale, namespace }: { locale: (typeof routing.locales)[number]; namespace: Namespace }) => translator(namespace, locale),
}))

afterEach(() => vi.useRealTimers())

// Requests of the 2025 protocol carry no version of their own; the 2026 one names it in every request.
async function call(method: string, params: object = {}, modern = false) {
  const version = "2026-07-28"
  const meta = {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  }
  const name = (params as { name?: string }).name
  const response = await answerMcp(
    new Request("https://printbench.dev/mcp/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(modern ? { "MCP-Protocol-Version": version, "Mcp-Method": method, ...(name ? { "Mcp-Name": name } : {}) } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: modern ? { ...params, _meta: meta } : params }),
    })
  )
  const body = await response.text()
  return { status: response.status, ...JSON.parse(body.match(/^data: (.+)$/m)?.[1] ?? body) }
}
const list = async (args: object, modern = false) => (await call("tools/call", { name: "list_generators", arguments: args }, modern)).result

test.each([false, true])("finds a generator in either language and links to its editor (2026 protocol: %s)", async (modern) => {
  const chargers = "https://printbench.dev/gridfinity/porta-carregadores/"
  const portuguese = await list({ query: "tomada 20A", language: "pt-BR" }, modern)
  expect(portuguese.structuredContent.generators).toEqual([
    { name: "Porta-carregadores", system: "Gridfinity", description: expect.any(String), beta: true, url: chargers },
  ])
  expect(JSON.parse(portuguese.content[0].text)).toEqual(portuguese.structuredContent)
  const english = await list({ query: "tomada 20A" }, modern)
  expect(english.structuredContent.generators).toEqual([expect.objectContaining({ name: "Charger holder", url: chargers })])
})

test("lists every generator without a query, and none for words that match nothing", async () => {
  expect((await list({})).structuredContent.generators).toHaveLength(19)
  expect((await list({ query: "helicóptero" })).structuredContent.generators).toEqual([])
})

test("refuses arguments outside the schema", async () => {
  for (const args of [{ language: "fr" }, { query: 1 }, { query: "a".repeat(201) }, { width: 42 }]) expect((await list(args)).isError, JSON.stringify(args)).toBe(true)
})

test("only the search tool is offered, and it is read-only", async () => {
  const { tools } = (await call("tools/list")).result
  expect(tools).toEqual([expect.objectContaining({ name: "list_generators", annotations: expect.objectContaining({ readOnlyHint: true }) })])
})

test("holds no stream open and refuses large requests", async () => {
  expect((await call("subscriptions/listen", { notifications: { toolsListChanged: true } }, true)).error.message).toBe("Subscription limit reached")
  expect((await call("tools/list", { padding: "a".repeat(70_000) })).status).toBe(413)
})

test("ends the stream of a call that was cancelled in the same batch", async () => {
  vi.useFakeTimers()
  const batch = [
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_generators", arguments: {} } },
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } },
  ]
  const response = await answerMcp(
    new Request("https://printbench.dev/mcp/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify(batch),
    })
  )
  let ended = false
  void response.text().then(() => (ended = true))
  await vi.advanceTimersByTimeAsync(9_999)
  expect(ended).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(ended).toBe(true)
})

test("the cards say what the running server says", async () => {
  const { serverInfo, capabilities } = (await call("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } })).result
  const discovered = (await call("server/discover", {}, true)).result
  const { name, title, version, description } = serverCard
  expect(serverInfo).toMatchObject({ name, title, version, description })
  expect(name).toBe("dev.printbench/generators")
  expect(description.length).toBeLessThanOrEqual(100)
  expect(serverCard.remotes).toEqual([
    { type: "streamable-http", url: "https://printbench.dev/mcp/", supportedProtocolVersions: expect.arrayContaining(["2025-11-25", ...discovered.supportedVersions]) },
  ])
  expect(wellKnownServerCard).toMatchObject({ ...serverCard, capabilities, transport: { type: "streamable-http", endpoint: "https://printbench.dev/mcp/" } })
  expect(aiCatalog.specVersion).toBe("0.9")
  expect(aiCatalog.entries[0].url).toBe("https://printbench.dev/mcp/server-card/")
})
