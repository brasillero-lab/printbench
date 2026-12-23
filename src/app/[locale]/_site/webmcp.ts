export interface AgentTool {
  name: string
  description: string
  inputSchema: object
  outputSchema: object
  annotations: { readOnlyHint: boolean }
  execute: (input: Record<string, unknown>) => unknown
}

type Register = (tool: object, options: { signal: AbortSignal }) => unknown
interface Host {
  registerTool: Register
}

/** Offers a tool to the browser's agent until `signal` aborts. Does nothing in a browser without WebMCP. */
export async function registerTool({ name, execute, ...properties }: AgentTool, signal: AbortSignal) {
  // The draft registers on window.toolManager; browsers so far ship it as document.modelContext, first as navigator.modelContext.
  const { toolManager } = window as { toolManager?: Host }
  const modelContext = (document as { modelContext?: Host }).modelContext ?? (navigator as { modelContext?: Host }).modelContext
  try {
    if (toolManager) await toolManager.registerTool({ name, execute, naturalLanguageProperties: properties }, { signal })
    else await modelContext?.registerTool({ name, execute, ...properties }, { signal })
  } catch (error) {
    // Leaving the page or changing the language aborts the registration.
    if (!signal.aborted) console.warn(`WebMCP: ${name} was not registered`, error)
  }
}
