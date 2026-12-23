import { describe, expect, it, vi } from "vitest"
import { errorText } from "@/tools/gridfinity/core/textTesting"

import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"

// The font load fails once (a network or chunk error), then works.
const attempts = { n: 0 }
vi.mock("@/shared/text/fonts", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/shared/text/fonts")>()
  return {
    ...real,
    loadFont: (id: Parameters<typeof real.loadFont>[0]) => (attempts.n++ === 0 ? Promise.reject(new Error("falha de rede")) : real.loadFont(id)),
  }
})

const { prepareBuild } = await import("./build")
const { BuildError } = await import("./failure")

describe("the worker's resources (P1a)", () => {
  it("a font that fails to load is a typed, retryable resource failure; the retry loads it", async () => {
    const part = { kind: "bin" as const, params: { ...DEFAULT_BIN, textFree: "M3" } }
    const err = await prepareBuild({ part }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BuildError)
    expect((err as InstanceType<typeof BuildError>).failure).toMatchObject({ stage: "resource", rule: "worker.font", retryable: true })
    expect(errorText(err)).toMatch(/^Não foi possível carregar a fonte do texto \(falha de rede\)\.$/)
    expect(errorText(err, "en")).toBe("The text font couldn’t be loaded (falha de rede).")
    await expect(prepareBuild({ part })).resolves.toBeUndefined()
  })
})
