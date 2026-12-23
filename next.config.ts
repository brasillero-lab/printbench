import { readdirSync } from "node:fs"
import { resolve } from "node:path"
import type { NextConfig } from "next"
import createNextIntlPlugin from "next-intl/plugin"

// PRINTBENCH_BENCH=1 adds the *.bench.tsx page; PRINTBENCH_DIST_DIR keeps bench builds out of .next/.
const bench = process.env.PRINTBENCH_BENCH === "1"
const distDir = process.env.PRINTBENCH_DIST_DIR
const inlineFontLoader = "./scripts/inline-data-url-loader.cjs"

const nextConfig: NextConfig = {
  // Saved links and the library use /<system>/<part>/.
  trailingSlash: true,
  reactCompiler: true,
  ...(distDir ? { distDir } : {}),
  pageExtensions: bench ? ["bench.tsx", "tsx", "ts"] : ["tsx", "ts"],
  // Comma-separated hosts that may load `next dev` from another machine, set in .env.local.
  allowedDevOrigins: process.env.PRINTBENCH_DEV_ORIGINS?.split(",").filter(Boolean) ?? [],
  // Keep `next dev` from writing managed blocks into AGENTS.md.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // Unknown addresses render on demand; without this each one would leave files on the host's disk.
    isrFlushToDisk: false,
  },
  // One address serves every language, and Next drops our `Vary`: no cache, shared or in the browser, may keep a page.
  async headers() {
    return [
      { source: "/((?!_next/|mcp(?:/server-card)?/?$|.*\\..*).*)", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      {
        source: "/",
        headers: [{ key: "Link", value: '</llms.txt>; rel="describedby"; type="text/plain", </md/>; rel="alternate"; type="text/markdown"' }],
      },
    ]
  },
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

const withNextIntl = createNextIntlPlugin({
  experimental: {
    // Generates messages/pt-BR/*.d.json.ts, so missing ICU arguments fail the typecheck.
    createMessagesDeclaration: readdirSync("messages/pt-BR")
      .filter((file) => file.endsWith(".json"))
      .map((file) => `./messages/pt-BR/${file}`),
  },
})

export default withNextIntl(nextConfig)
