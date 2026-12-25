import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { strFromU8, unzipSync } from "fflate"

import { serveApp } from "./app-server.mjs"

const root = resolve(import.meta.dirname, "..")
const { values: args } = parseArgs({
  options: {
    "no-build": { type: "boolean", default: false },
    shots: { type: "string", default: "" },
  },
})
const shots = args.shots ? resolve(args.shots) : ""
if (shots) mkdirSync(shots, { recursive: true })
const chromePath = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!args["no-build"]) {
  const b = spawnSync("pnpm", ["build"], { cwd: root, stdio: "inherit" })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const server = await serveApp()
const url = `${server.origin}`

const userDir = mkdtempSync(join(tmpdir(), "pb-smoke-"))
const downloadDir = join(userDir, "downloads")
mkdirSync(downloadDir, { recursive: true })
const downloads = new Map()
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--accept-lang=pt-BR",
    "--no-sandbox",
    "--password-store=basic",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--window-size=1920,1080",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDir}`,
    "about:blank",
  ],
  { stdio: "ignore" }
)
const cleanup = () => {
  try {
    chrome.kill()
  } catch {}
  try {
    server.close()
  } catch {}
  try {
    rmSync(userDir, { recursive: true, force: true })
  } catch {}
}
process.on("exit", cleanup)

let endpoint
for (let i = 0; i < 300 && !endpoint; i++) {
  try {
    const [port, path] = readFileSync(join(userDir, "DevToolsActivePort"), "utf8").split("\n")
    endpoint = `ws://127.0.0.1:${port}${path}`
  } catch {
    await sleep(100)
  }
}
if (!endpoint) throw new Error("Chromium did not start")

const ws = new WebSocket(endpoint)
await new Promise((r, j) => {
  ws.addEventListener("open", r)
  ws.addEventListener("error", j)
})

let nextId = 0
const pending = new Map()
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data)
  if (m.method === "Browser.downloadWillBegin") {
    downloads.set(m.params.guid, { suggestedFilename: m.params.suggestedFilename, state: "inProgress", filePath: join(downloadDir, m.params.guid) })
  } else if (m.method === "Browser.downloadProgress") {
    const d = downloads.get(m.params.guid) ?? { filePath: join(downloadDir, m.params.guid) }
    d.state = m.params.state
    if (d.state === "completed") d.completedAt = performance.now()
    if (m.params.filePath) d.filePath = m.params.filePath
    downloads.set(m.params.guid, d)
  }
  if (m.id !== undefined && pending.has(m.id)) {
    const { ok, reject, timer } = pending.get(m.id)
    clearTimeout(timer)
    pending.delete(m.id)
    if (m.error) reject(new Error(`${m.error.message} ${m.error.data ?? ""}`))
    else ok(m.result)
  }
})

const send = (method, params = {}, sessionId, timeoutMs = 30000) =>
  new Promise((ok, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP timeout after ${timeoutMs}ms: ${method}`))
    }, timeoutMs)
    pending.set(id, { ok, reject, timer })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

const { targetId } = await send("Target.createTarget", { url: "about:blank" })
const { sessionId: page } = await send("Target.attachToTarget", { targetId, flatten: true })
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, page)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}

const errors = []
const check = (ok, what, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`)
  if (!ok) errors.push(what)
}
export const screenshot = async (clip) =>
  (await send("Page.captureScreenshot", { format: "png", clip }, page)).data
const shot = async (name) => {
  if (!shots) return
  const data = await screenshot()
  const file = join(shots, `${name}.png`)
  writeFileSync(file, Buffer.from(data, "base64"))
  console.log(`     screenshot ${file}`)
}
const waitFor = async (expr, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await evaluate(expr)
    if (last) return last
    await sleep(50)
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms: ${expr} (last=${JSON.stringify(last)})`)
}
const completed = () => [...downloads.values()].filter((d) => d.state === "completed")
const waitForDownload = async (before, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const done = completed()
    if (done.length > before) return done[done.length - 1]
    await sleep(100)
  }
  throw new Error(`download timed out after ${timeoutMs}ms`)
}
/** Names of the objects in a downloaded 3MF. */
const objectNames = (file) => {
  const files = unzipSync(readFileSync(file))
  const model = strFromU8(files["3D/3dmodel.model"])
  return [...model.matchAll(/<object [^>]*name="([^"]*)"/g)].map((m) => m[1])
}

await send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: downloadDir, eventsEnabled: true })
await send("Runtime.enable", {}, page)
await send("Page.enable", {}, page)
export const resize = (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, page)
await resize(1920, 1080)

export const mouse = (type, x, y, pointerType = "mouse") => send("Input.dispatchMouseEvent", { type, x, y, pointerType, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, page)
export const press = (event) => send("Input.dispatchKeyEvent", event, page)
export const touch = (kind, points = []) => send("Input.dispatchTouchEvent", { type: kind, touchPoints: points }, page)
/** One or two fingers down, along the points and up again. `after` runs before they lift. */
export async function swipe(points, { steps = 8, fingers = [0], after } = {}) {
  const at = (p) => fingers.map((dx, id) => ({ x: p.x + dx, y: p.y, id }))
  await touch("touchStart", at(points[0]))
  for (const [i, to] of points.slice(1).entries())
    for (let k = 1; k <= steps; k++) {
      await touch("touchMove", at({ x: points[i].x + ((to.x - points[i].x) * k) / steps, y: points[i].y + ((to.y - points[i].y) * k) / steps }))
      await sleep(16)
    }
  await after?.()
  await touch("touchEnd")
}
export const touchScreen = (enabled) => send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 2 }, page)
/** Types into the focused field, one character at a time; "\b" deletes the character before the caret. */
export async function type(text) {
  for (const c of text) {
    if (c === "\b") {
      for (const kind of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type: kind, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 }, page)
    } else await send("Input.dispatchKeyEvent", { type: "char", text: c }, page)
  }
}
export const open = (path) => send("Page.navigate", { url: url + path }, page)
export function finish() {
  ws.close()
  cleanup()
  if (errors.length) {
    console.error(errors)
    process.exit(1)
  }
  process.exit(0)
}

export { evaluate, check, shot, shots, waitFor, completed, waitForDownload, objectNames, sleep }
