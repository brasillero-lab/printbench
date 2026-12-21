import { defineConfig } from "vitest/config"

import base, { DEEP_TAG } from "./vitest.config.ts"

// Spread rather than mergeConfig, which would append a second `deep` tag definition.
export default defineConfig({
  ...base,
  test: { ...base.test, tags: [{ ...DEEP_TAG, skip: false }] },
})
