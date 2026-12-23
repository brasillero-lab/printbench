import { afterEach, expect, it, vi } from "vitest"
import { registerTool, type AgentTool } from "./webmcp"

afterEach(() => vi.unstubAllGlobals())

const execute = () => ({})
const properties = { description: "Finds a part", inputSchema: { type: "object" }, outputSchema: { type: "object" }, annotations: { readOnlyHint: true } }
const tool: AgentTool = { name: "find", execute, ...properties }

function browser({ toolManager, documentContext, navigatorContext }: Record<string, unknown>) {
  vi.stubGlobal("window", { toolManager })
  vi.stubGlobal("document", { modelContext: documentContext })
  vi.stubGlobal("navigator", { modelContext: navigatorContext })
}

it("registers once, on the newest API the browser has", async () => {
  const { signal } = new AbortController()
  const [toolManager, documentContext, navigatorContext] = [0, 1, 2].map(() => ({ registerTool: vi.fn() }))
  browser({ toolManager, documentContext, navigatorContext })
  await registerTool(tool, signal)
  expect(toolManager.registerTool).toHaveBeenCalledExactlyOnceWith({ name: "find", execute, naturalLanguageProperties: properties }, { signal })
  expect(documentContext.registerTool).not.toHaveBeenCalled()

  browser({ documentContext, navigatorContext })
  await registerTool(tool, signal)
  expect(documentContext.registerTool).toHaveBeenCalledExactlyOnceWith({ name: "find", execute, ...properties }, { signal })
  expect(navigatorContext.registerTool).not.toHaveBeenCalled()

  browser({ navigatorContext })
  await registerTool(tool, signal)
  expect(navigatorContext.registerTool).toHaveBeenCalledOnce()
})

it("is silent without WebMCP and when the registration is aborted, and warns on a refusal", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const page = new AbortController()
  browser({})
  await registerTool(tool, page.signal)
  browser({ documentContext: { registerTool: () => Promise.reject(new Error("refused")) } })
  await registerTool(tool, page.signal)
  expect(warn).toHaveBeenCalledOnce()
  page.abort()
  await registerTool(tool, page.signal)
  expect(warn).toHaveBeenCalledOnce()
})
