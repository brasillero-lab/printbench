#!/usr/bin/env node
// Serves out/ as a static host does: the exact file, then `<path>/index.html`, else 404.html with status 404.
//   node scripts/static-server.mjs [--dir out] [--port 4173] [--host 127.0.0.1]
import { existsSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { extname, isAbsolute, join, normalize, relative, resolve } from "node:path"
import { parseArgs } from "node:util"

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
}

const isFile = (path) => existsSync(path) && statSync(path).isFile()

export function resolveStatic(dir, pathname) {
  const root = resolve(dir)
  for (const candidate of [pathname, join(pathname, "index.html")]) {
    const file = normalize(join(root, candidate))
    const inside = relative(root, file)
    if (inside && !inside.startsWith("..") && !isAbsolute(inside) && isFile(file)) return file
  }
  return null
}

/** Port 0: any free port. */
export async function serveStatic(dir, { port = 0, host = "127.0.0.1" } = {}) {
  const root = resolve(dir)
  if (!isFile(join(root, "index.html"))) throw new Error(`${root} has no index.html: build it first (pnpm build)`)
  const server = createServer((req, res) => {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://x").pathname)
    } catch {
      return res.writeHead(400).end()
    }
    const file = resolveStatic(root, pathname)
    if (file) return res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file))
    const notFound = join(root, "404.html")
    if (isFile(notFound)) return res.writeHead(404, { "content-type": MIME[".html"] }).end(readFileSync(notFound))
    res.writeHead(404).end()
  })
  await new Promise((ok, fail) => {
    server.once("error", fail)
    server.listen(port, host, ok)
  })
  return server
}

if (import.meta.main) {
  const { values: args } = parseArgs({
    options: {
      dir: { type: "string", default: "out" },
      port: { type: "string", default: "4173" },
      host: { type: "string", default: "127.0.0.1" },
    },
  })
  const server = await serveStatic(resolve(import.meta.dirname, "..", args.dir), { port: Number(args.port), host: args.host })
  const { address, port } = server.address()
  console.log(`Serving ${args.dir}/ at http://${address}:${port}/`)
}
