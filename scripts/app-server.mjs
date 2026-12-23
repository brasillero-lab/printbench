// Runs `next start` on a production build, as the host does, on a free port.
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")

async function freePort() {
  const probe = createServer()
  await new Promise((ok, fail) => probe.once("error", fail).listen(0, "127.0.0.1", ok))
  const { port } = probe.address()
  await new Promise((ok) => probe.close(ok))
  return port
}

/**
 * `distDir`: a build made with PRINTBENCH_DIST_DIR (bench builds); default `.next`.
 * Bound to `localhost`: next 16.5 sends a proxy rewrite back over HTTP when bound to a loopback IP, and the
 * locale proxy then redirects in a loop.
 */
export async function serveApp({ distDir, port } = {}) {
  port ??= await freePort()
  const env = { ...process.env, ...(distDir ? { PRINTBENCH_DIST_DIR: distDir } : {}) }
  const child = spawn(resolve(root, "node_modules/.bin/next"), ["start", "--hostname", "localhost", "--port", String(port)], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  })
  // The same name it binds to: `localhost` may be IPv6 only.
  const origin = `http://localhost:${port}`
  await new Promise((ok, fail) => {
    let log = ""
    child.stdout.on("data", (chunk) => {
      log += chunk
      if (/Ready in/.test(log)) ok()
    })
    child.once("exit", (code) => fail(new Error(`next start exited with ${code}: build first (pnpm build)\n${log}`)))
  })
  const close = () => child.kill()
  process.on("exit", close)
  return { origin, close }
}
