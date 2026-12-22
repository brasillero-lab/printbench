import { resolve } from "node:path"
import { configDefaults, defineConfig } from "vitest/config"

/** Skipped here; vitest.deep.config.ts turns them on. */
export const DEEP_TAG = {
  name: "deep",
  description: "broad geometry sweeps, run by pnpm test:deep (nightly)",
  timeout: 300_000,
  skip: true,
}

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "references/**"],
    // Real WASM booleans; CI runners are ~2-3× slower than the dev host.
    testTimeout: 30_000,
    tags: [DEEP_TAG],
    // next-intl imports `next/navigation` without an extension, which Node's ESM resolver refuses.
    server: { deps: { inline: ["next-intl"] } },
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
