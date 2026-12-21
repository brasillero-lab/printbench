import { resolve } from "node:path"
import type { NextConfig } from "next"

// PRINTBENCH_BENCH=1 adds the *.bench.tsx page; PRINTBENCH_DIST_DIR keeps bench builds out of out/.
const bench = process.env.PRINTBENCH_BENCH === "1"
const distDir = process.env.PRINTBENCH_DIST_DIR
const inlineFontLoader = "./scripts/inline-data-url-loader.cjs"

const nextConfig: NextConfig = {
  output: "export",
  // Without it the export holds both gridfinity.html and a gridfinity/ directory, and a host can answer /gridfinity with the directory.
  trailingSlash: true,
  reactCompiler: true,
  ...(distDir ? { distDir } : {}),
  pageExtensions: bench ? ["bench.tsx", "tsx", "ts"] : ["tsx", "ts"],
  // Comma-separated hosts that may load `next dev` from another machine, set in .env.local.
  allowedDevOrigins: process.env.PRINTBENCH_DEV_ORIGINS?.split(",").filter(Boolean) ?? [],
  // Keep `next dev` from writing managed blocks into AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      // Manifold imports node:module only when running in Node.
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /^node:module$/,
          contextRegExp: /[\\/]manifold-3d$/,
        })
      )
    }
    config.module.rules.push({
      test: /\.ttf$/,
      resourceQuery: /^\?inline$/,
      loader: resolve(inlineFontLoader),
    })
    return config
  },
  turbopack: {
    rules: {
      // Base64 data URL for `?inline` imports, as Vitest gives it.
      "*.ttf": {
        condition: { all: [{ not: "foreign" }, { query: "?inline" }] },
        loaders: [inlineFontLoader],
        as: "*.js",
      },
    },
  },
}

export default nextConfig
