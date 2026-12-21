import { defineConfig, mergeConfig } from "vitest/config"

import base from "./vitest.config.ts"

// One file, no parallel workers competing for the CPU.
export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ["src/tools/*/bench/**/*.bench.ts"],
      fileParallelism: false,
      silent: false,
      testTimeout: 900_000,
    },
  })
)
