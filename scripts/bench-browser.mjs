#!/usr/bin/env node
// Drives headless Chromium over the DevTools protocol (Node's built-in WebSocket, no Playwright).
//   node scripts/bench-browser.mjs [--runs 3] [--only id,id] [--no-build] [--profile <case id>] [--out bench-results]
//   node scripts/bench-browser.mjs --app [--profile app] [--only app,plate-resize,plate-paint,bin,resize] [--shot <file.png>]
//     "plate-resize" and "plate-paint" need "app"; "resize" needs "bin". CHROME=/path/to/chrome overrides the browser.
import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir, homedir, cpus } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { serveStatic } from "./static-server.mjs"

const root = resolve(import.meta.dirname, "..")
const { values: args } = parseArgs({
  options: {
    runs: { type: "string", default: "3" },
    only: { type: "string" },
    "no-build": { type: "boolean", default: false },
    profile: { type: "string" },
    out: { type: "string", default: "bench-results" },
    app: { type: "boolean", default: false },
    shot: { type: "string" },
  },
})
const outDir = resolve(root, args.out)
mkdirSync(outDir, { recursive: true })
const profiling = Boolean(args.profile)
const chromePath = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// A profile of the app builds into out-profile/, so out/ stays the product.
const distName = args.app ? (profiling ? "out-profile" : "out") : "out-bench"
if (!args["no-build"]) {
  // Keep function names in CDP profiles.
  const cmd = ["exec", "next", "build", ...(profiling ? ["--no-mangling"] : [])]
  const env = { ...process.env, ...(args.app ? {} : { PRINTBENCH_BENCH: "1" }), ...(distName === "out" ? {} : { PRINTBENCH_DIST_DIR: distName }) }
  const b = spawnSync("pnpm", cmd, { cwd: root, stdio: "inherit", env })
  if (b.status !== 0) process.exit(b.status ?? 1)
}

const server = await serveStatic(join(root, distName))
const url = `http://127.0.0.1:${server.address().port}/${args.app ? "gridfinity/caixa" : "bench"}/`

const userDir = mkdtempSync(join(tmpdir(), "pb-chrome-"))
const chrome = spawn(
  chromePath,
  ["--headless=new", "--no-sandbox", "--password-store=basic", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1400,850", "--remote-debugging-port=0", `--user-data-dir=${userDir}`, "about:blank"],
  { stdio: "ignore" }
)
// A locked or absent desktop keyring stalls Chrome's cookie store and times out navigation.
process.on("exit", () => chrome.kill())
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
const listeners = []
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data)
  if (m.id !== undefined && pending.has(m.id)) {
    const { resolve: ok, reject } = pending.get(m.id)
    pending.delete(m.id)
    if (m.error) reject(new Error(`${m.error.message} ${m.error.data ?? ""}`))
    else ok(m.result)
  } else if (m.method) for (const l of listeners) l(m)
})
const send = (method, params = {}, sessionId) =>
  new Promise((ok, reject) => {
    const id = ++nextId
    pending.set(id, { resolve: ok, reject })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

const { targetId } = await send("Target.createTarget", { url: "about:blank" })
const { sessionId: page } = await send("Target.attachToTarget", { targetId, flatten: true })
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, page)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}

// Attach before each paused worker runs so the profiler samples it from the start.
const workers = []
listeners.push(async (m) => {
  if (m.method === "Target.detachedFromTarget") {
    const i = workers.indexOf(m.params.sessionId)
    if (i >= 0) workers.splice(i, 1)
    return
  }
  if (m.method !== "Target.attachedToTarget" || m.params.targetInfo.type !== "worker") return
  const s = m.params.sessionId
  workers.push(s)
  if (profiling) await startProfile(s)
  await send("Runtime.runIfWaitingForDebugger", {}, s)
})
await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page)
await send("Page.enable", {}, page)
await send("Runtime.enable", {}, page)
await send("Page.navigate", { url }, page)
for (let i = 0; i < 200; i++) {
  const ready = args.app ? "document.querySelector('canvas') ? 'pronto' : ''" : "document.getElementById('log')?.textContent ?? ''"
  if ((await evaluate(ready).catch(() => "")) === "pronto") break
  await sleep(100)
}

// Times an action until the stats line changes and two frames have painted.
const APP_HELPERS = `window.__h = {
  field(label) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.trim().startsWith(label))
    if (lab) return document.getElementById(lab.htmlFor)
    // Inputs labelled by aria-label only (the bed area, "Mesa X (mm)").
    const input = [...document.querySelectorAll("input[aria-label]")].find((i) => i.getAttribute("aria-label").startsWith(label))
    if (!input) throw new Error("no label " + label)
    return input
  },
  click(text) {
    const el = [...document.querySelectorAll("button,[role=tab],[role=radio]")].find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text)
    if (!el) throw new Error("no button " + text)
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    el.click()
  },
  // Another part is another page: a client-side navigation to the sibling address, as the library links do.
  async open(label) {
    window.next.router.push(location.pathname.replace(/[^/]+.$/, label.toLowerCase() + "/"))
    for (let i = 0; i < 600; i++) {
      if (document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === label && document.querySelector('[data-slot="workbench"] canvas')) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error("could not open " + label)
  },
  async openBedSettings() {
    const trigger = document.querySelector('header button[aria-label^="Mesa "]')
    if (!trigger) throw new Error("no bed settings button")
    trigger.click()
    for (let i = 0; i < 40 && !document.querySelector('[aria-label="Mesa X (mm)"]'); i++) await new Promise((r) => setTimeout(r, 25))
  },
  async closeSettings() {
    document.querySelector('[data-slot="dialog-close"]')?.click()
    for (let i = 0; i < 40 && document.querySelector('[data-slot="dialog-content"]'); i++) await new Promise((r) => setTimeout(r, 25))
  },
  num(label, v) {
    const input = this.field(label)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(v))
    input.dispatchEvent(new Event("input", { bubbles: true }))
  },
  toggle(label) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.includes(label))
    document.getElementById(lab.htmlFor).click()
  },
  stats() {
    return (document.querySelector("aside [data-preview-status] [role=alert]") ? "" : (document.querySelector("[data-preview-stats]")?.textContent ?? "")) + (document.querySelector("aside [data-preview-status]")?.textContent ?? "") + " #" + (document.querySelector("[data-preview-stats]")?.dataset.traceId ?? "")
  },
  frames: () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  // Geometry jobs posted to the workers (previews and exports), counted from here on.
  countBuilds() {
    if (window.__builds !== undefined) return
    window.__builds = 0
    // Preview and export requests: a split plate's one request posts a message per share, all with its revision.
    window.__requests = new Set()
    // Shader programs linked: moving the section must reuse every program (a recompile costs ~100 ms here).
    window.__links = 0
    const link = WebGL2RenderingContext.prototype.linkProgram
    WebGL2RenderingContext.prototype.linkProgram = function (...a) {
      window.__links++
      return link.apply(this, a)
    }
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m && m.type === "build") {
        window.__builds++
        window.__requests.add(m.revision ?? "m" + m.id)
      }
      return post.call(this, m, ...rest)
    }
  },
  // Paint-based timing for view-only changes (no stats line changes): input to the second frame after it.
  async paint(action) {
    const t0 = performance.now()
    action()
    await this.frames()
    return performance.now() - t0
  },
  stats3(xs) {
    const s = [...xs].sort((a, b) => a - b)
    const q = (f) => Math.round(s[Math.min(s.length - 1, Math.floor(f * s.length))] * 10) / 10
    return { n: s.length, median: q(0.5), p95: q(0.95), max: Math.round(s[s.length - 1] * 10) / 10 }
  },
  // The section plane: steps of the position slider by keyboard (PageUp/PageDown = 5 mm). First one step at a time
  // (input → painted frame), then a step in every frame (the frame intervals while it moves).
  // Frame intervals with a camera zoom step in every frame: the scene's own render cost, for reference.
  async zoomFrames(n) {
    const canvas = document.querySelector("canvas")
    const r = canvas.getBoundingClientRect()
    const stamps = []
    await new Promise((done) => {
      const tick = (t) => {
        stamps.push(t)
        if (stamps.length > n) return done()
        canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: stamps.length % 2 ? 40 : -40, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }))
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    return this.stats3(stamps.slice(1).map((t, i) => t - stamps[i]))
  },
  // mode "ramp": 0,5 mm steps up for n/2 steps, then back (a bin's handle crossed on each pass).
  async sweep(axis, n, mode) {
    // An open panel (one closing still sits in the DOM for its animation, e.g. after a click on Medidas).
    const panel = () => document.querySelector('[role=dialog][aria-label="Plano de corte"][data-state=open]')
    if (!panel()) [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Ajustar o plano de corte").click()
    while (!panel()) await new Promise((r) => setTimeout(r, 20))
    ;[...panel().querySelectorAll('[aria-label="Eixo do plano de corte"] button')].find((b) => b.textContent.trim() === axis).click()
    await new Promise((r) => setTimeout(r, 500))
    const thumb = panel().querySelector('[role=slider]')
    thumb.focus()
    const key = (k) => thumb.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }))
    // X (420 mm): 5 mm steps through the plate and back. Z (11 mm): 0,5 mm steps back and forth, so no step hits an end.
    const step = (i, half) => (mode === "ramp" ? (i < half ? "ArrowRight" : "ArrowLeft") : axis === "Z" ? (i % 2 ? "ArrowLeft" : "ArrowRight") : i < half ? "PageUp" : "PageDown")
    const builds = window.__builds
    const links = window.__links
    const latency = []
    for (let i = 0; i < n; i++) latency.push(await this.paint(() => key(step(i, n / 2))))
    const stamps = []
    await new Promise((done) => {
      const tick = (t) => {
        stamps.push(t)
        if (stamps.length > 2 * n) return done()
        key(mode === "ramp" ? (stamps.length <= n ? "ArrowRight" : "ArrowLeft") : axis === "Z" ? (stamps.length % 2 ? "ArrowLeft" : "ArrowRight") : stamps.length <= n ? "PageDown" : "PageUp")
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const intervals = stamps.slice(1).map((t, i) => t - stamps[i])
    return { builds: window.__builds - builds, programs: window.__links - links, latency: this.stats3(latency), frames: this.stats3(intervals) }
  },
  // Until the stats line has been stable for 1.5 s: intermediate previews
  // (throttled, latest wins) don't count; the time is the last change.
  async measure(action) {
    let last = this.stats()
    let changed = 0
    let painted = 0
    const t0 = performance.now()
    action()
    while (performance.now() - t0 < 60000) {
      await new Promise((r) => setTimeout(r, 5))
      const s = this.stats()
      if (s !== last && /ms/.test(s)) {
        last = s
        changed = performance.now() - t0
        await this.frames()
        painted = performance.now() - t0
      } else if (changed && performance.now() - t0 - changed > 1500) break
    }
    return { shown: Math.round(changed), painted: Math.round(painted), stats: last }
  },
  // Start an export, wait for the progress row, cancel it: no file, button back.
  async exportCancel() {
    const orig = URL.createObjectURL
    let downloads = 0
    URL.createObjectURL = (b) => { downloads++; return orig(b) }
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Exportar 3MF")
    btn.click()
    const t0 = performance.now()
    let cancel
    while (!(cancel = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Cancelar")) && performance.now() - t0 < 10000)
      await new Promise((r) => setTimeout(r, 20))
    const shownAt = Math.round(performance.now() - t0)
    const label = document.querySelector("[role=status]")?.textContent ?? ""
    cancel?.click()
    await new Promise((r) => setTimeout(r, 3000))
    URL.createObjectURL = orig
    const again = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Exportar 3MF")
    return { progressShownAt: shownAt, label, downloads, buttonEnabled: !!again && !again.disabled }
  },
  async exportMs() {
    const orig = URL.createObjectURL
    let done = 0
    URL.createObjectURL = (b) => { done = performance.now(); return orig(b) }
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Exportar 3MF")
    const t0 = performance.now()
    btn.click()
    while (!done && performance.now() - t0 < 120000) await new Promise((r) => setTimeout(r, 5))
    URL.createObjectURL = orig
    return Math.round(done - t0)
  },
}`

async function heavyBin() {
  const until = async (expr) => {
    for (let i = 0; i < 400; i++) {
      if (await evaluate(expr)) return
      await sleep(50)
    }
    throw new Error("timed out: " + expr)
  }
  const segment = (group, text) =>
    evaluate(`[...document.querySelector(${JSON.stringify(`[aria-label="${group}"]`)}).querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`)
  const comp = (n) => `document.querySelector('#sec-bin-divisorias [aria-label="Compartimento ${n}"]')`
  const splitClick = `[...document.querySelectorAll('#sec-bin-divisorias button')].find((b) => b.textContent.trim() === "iguais").click()`
  // The final layout's click runs inside the measurement: a preview landing in between left the sampler waiting for a change.
  const split = async (n, parts, axis, last = false) => {
    await evaluate(`${comp(n)}.click()`)
    await until(`${comp(n)}.getAttribute("aria-pressed") === "true"`)
    await evaluate(`__h.num('Número de partes iguais', ${parts})`)
    await segment("Eixo da divisão", axis)
    if (last) return evaluate(`__h.measure(() => ${splitClick})`)
    await evaluate(splitClick)
  }
  await evaluate("__h.open('Caixa')")
  await sleep(1000)
  const restore = `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Restaurar padrão")`
  if (!(await evaluate(`${restore}.disabled`))) await evaluate(`${restore}.click()`)
  await evaluate("__h.num('Largura', 4)")
  await evaluate("__h.num('Profundidade', 3)")
  await evaluate("__h.num('Altura', 6)")
  await segment("Furos no pé", "Ímã + paraf.")
  await segment("Alívio do ímã (fenda para chave de fenda)", "Para dentro")
  await evaluate("__h.toggle('Teto do furo sem suporte (pontes)')")
  await segment("Etiqueta (padrão de todos os compartimentos)", "Inteira")
  await segment("Concha (padrão de todos os compartimentos)", "Arredondada")
  await split(1, 4, "X")
  await until(`Boolean(${comp(4)})`)
  // From the last column back, so the columns not split yet keep their numbers.
  for (const n of [4, 3, 2]) {
    await split(n, 3, "Y")
    await until(`Boolean(${comp(n + 2)})`)
  }
  const measured = await split(1, 3, "Y", true)
  await until(`Boolean(${comp(12)}) && !${comp(13)}`)
  return measured
}

async function resizeHandleAt() {
  const mouse = (type, x, y, buttons = 0) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const cursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  }
  const c = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  let from = null
  for (let dx = 20; dx < 520 && from === null; dx += 2) if ((await cursorAt(c[0] + dx, c[1])) === "ew-resize") from = dx
  if (from === null) throw new Error("no resize handle found")
  let to = from
  while (to < from + 40 && (await cursorAt(c[0] + to + 1, c[1])) === "ew-resize") to++
  return { centre: c, handle: [c[0] + (from + to) / 2, c[1]], mouse }
}

// `half`: mm from the handle to the centre, to scale `mm` to pixels.
async function resizeDrag(half, mm) {
  const { centre, handle, mouse } = await resizeHandleAt()
  const dx = (mm * (handle[0] - centre[0])) / half
  await evaluate("__h.countBuilds()")
  const b0 = await evaluate("window.__builds")
  const r0 = await evaluate("window.__requests.size")
  const l0 = await evaluate("window.__links")
  await mouse("mouseMoved", ...handle)
  await mouse("mousePressed", ...handle, 1)
  const moves = []
  for (let i = 1; i <= 20; i++) {
    const t0 = await evaluate("performance.now()")
    await mouse("mouseMoved", handle[0] + (dx * i) / 20, handle[1], 1)
    moves.push((await evaluate("__h.frames().then(() => performance.now())")) - t0)
  }
  const during = (await evaluate("window.__builds")) - b0
  const requestsDuring = (await evaluate("window.__requests.size")) - r0
  const programs = (await evaluate("window.__links")) - l0
  const readout = await evaluate("document.querySelector('[data-resize-readout]')?.textContent ?? null")
  // Timed in the page from the pointerup.
  await evaluate(`(() => {
    const before = __h.stats()
    window.__released = new Promise((done) => {
      window.addEventListener("pointerup", () => {
        const t0 = performance.now()
        const poll = () => {
          const s = __h.stats()
          if (s !== before && /ms/.test(s)) __h.frames().then(() => done({ painted: Math.round(performance.now() - t0), stats: s }))
          else if (performance.now() - t0 > 60000) done({ painted: null, stats: s })
          else setTimeout(poll, 2)
        }
        poll()
      }, { once: true, capture: true })
    })
  })()`)
  await mouse("mouseReleased", handle[0] + dx, handle[1])
  const released = await evaluate("window.__released")
  await sleep(500)
  return {
    readout,
    buildsDuring: during,
    requestsDuring,
    programsDuring: programs,
    buildsAfter: (await evaluate("window.__builds")) - b0 - during,
    requestsAfter: (await evaluate("window.__requests.size")) - r0 - requestsDuring,
    releaseToPainted: released.painted,
    stats: released.stats,
    newCellMoves: moves.length,
    move: await evaluate(`__h.stats3(${JSON.stringify(moves)})`),
  }
}

async function plateCells() {
  const mouse = (type, x, y, buttons = 0) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const cursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  }
  const [cx, cy, left, top, w, h] = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.left, r.top, r.width, r.height] })()")
  const edge = async (dx, dy) => {
    let last = null
    for (let t = 0; t < 700; t += 2) {
      const x = cx + dx * t
      const y = cy + dy * t
      if (x < left + 2 || x > left + w - 2 || y < top + 2 || y > top + h - 2) break
      if ((await cursorAt(x, y)) === "crosshair") last = t
      else if (last !== null) break
    }
    if (last === null) throw new Error("no cell found")
    return last
  }
  const kx = (await edge(1, 0)) / 210
  const ky = (await edge(0, 1)) / 168
  return { mouse, cell: (ix, iy) => [cx + (-189 + 42 * ix) * kx, cy - (-147 + 42 * iy) * ky] }
}

// Only moves that enter a new cell are sampled; each must change the tinted count (data-paint-*) or the step fails.
async function paintStroke(from, to) {
  const { mouse, cell } = await plateCells()
  const a = cell(...from)
  const b = cell(...to)
  await evaluate("__h.countBuilds()")
  const b0 = await evaluate("window.__builds")
  const r0 = await evaluate("window.__requests.size")
  const l0 = await evaluate("window.__links")
  await mouse("mouseMoved", ...a)
  await mouse("mousePressed", ...a, 1)
  // Cells 42 mm from x −210, y −168.
  const cellAt = (i) => {
    const ix = from[0] + ((to[0] - from[0]) * i) / 20
    const iy = from[1] + ((to[1] - from[1]) * i) / 20
    return Math.floor((-189 + 42 * ix + 210) / 42) + 10 * Math.floor((-147 + 42 * iy + 168) / 42)
  }
  const drafted = () => evaluate("(() => { const d = document.querySelector('canvas').dataset; return d.paintAdd + '+/' + d.paintRemove + '-' })()")
  const moves = []
  for (let i = 1; i <= 20; i++) {
    const enters = cellAt(i) !== cellAt(i - 1)
    const was = enters ? await drafted() : null
    const t0 = await evaluate("performance.now()")
    await mouse("mouseMoved", a[0] + ((b[0] - a[0]) * i) / 20, a[1] + ((b[1] - a[1]) * i) / 20, 1)
    const dt = (await evaluate("__h.frames().then(() => performance.now())")) - t0
    if (!enters) continue
    const now = await drafted()
    if (now === was) throw new Error(`paint: move ${i} entered cell ${cellAt(i)} but the draft stayed ${now}`)
    moves.push(dt)
  }
  const during = (await evaluate("window.__builds")) - b0
  const requestsDuring = (await evaluate("window.__requests.size")) - r0
  const programs = (await evaluate("window.__links")) - l0
  const tint = await evaluate("(() => { const d = document.querySelector('canvas').dataset; return d.paintAdd + '+/' + d.paintRemove + '-' })()")
  await evaluate(`(() => {
    const before = __h.stats()
    window.__released = new Promise((done) => {
      window.addEventListener("pointerup", () => {
        const t0 = performance.now()
        const poll = () => {
          const s = __h.stats()
          if (s !== before && /ms/.test(s)) __h.frames().then(() => done({ painted: Math.round(performance.now() - t0), stats: s }))
          else if (performance.now() - t0 > 60000) done({ painted: null, stats: s })
          else setTimeout(poll, 2)
        }
        poll()
      }, { once: true, capture: true })
    })
  })()`)
  await mouse("mouseReleased", ...b)
  const released = await evaluate("window.__released")
  await sleep(500)
  return {
    tint,
    buildsDuring: during,
    requestsDuring,
    programsDuring: programs,
    buildsAfter: (await evaluate("window.__builds")) - b0 - during,
    requestsAfter: (await evaluate("window.__requests.size")) - r0 - requestsDuring,
    releaseToPainted: released.painted,
    stats: released.stats,
    newCellMoves: moves.length,
    move: await evaluate(`__h.stats3(${JSON.stringify(moves)})`),
  }
}

// React's onPointerEnter comes from the pointerout / pointerover pair.
const sidebarStroke = (...labels) => `(async () => {
  const toggle = document.querySelector('[data-slot="cell-mask-toggle"]')
  if (toggle && toggle.getAttribute("aria-expanded") !== "true") {
    toggle.click()
    await __h.frames()
  }
  return __h.measure(() => {
    const cells = ${JSON.stringify(labels)}.map((l) => document.querySelector('[role=gridcell][aria-label^="' + l + ':"]'))
    // The same edit as the stroke: every cell starts in the first one's state (each one switches).
    if (cells.some((c) => c.getAttribute("aria-pressed") !== cells[0].getAttribute("aria-pressed"))) throw new Error("sidebar stroke: cells in different states")
    cells[0].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))
    cells.slice(1).forEach((c, i) => {
      cells[i].dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: c }))
      c.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: cells[i] }))
    })
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }))
  })
})()`

const NOTCH = ["Célula 10, 8", "Célula 9, 8", "Célula 8, 8", "Célula 7, 8", "Célula 6, 8"]

let heightGuess = null

/** Searched on a 14 px grid around `guess`. */
async function heightHandleAt(guess, reach) {
  const mouse = (type, x, y, buttons = 0) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const labelAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r([...document.querySelectorAll('[role=status]')].map((e) => e.textContent).find((t) => /Redimensionar/.test(t)) ?? ''))))")
  }
  // Nearest rings first, so a near guess costs a few probes.
  for (let r = 0; r <= reach; r += 14) {
    for (let dy = -r; dy <= r; dy += 14) {
      for (let dx = -r; dx <= r; dx += 14) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        if ((await labelAt(guess[0] + dx, guess[1] + dy)) === "Redimensionar altura") return { handle: [guess[0] + dx, guess[1] + dy], mouse }
      }
    }
  }
  throw new Error("no height handle found")
}

// Programs are counted warm: the width drags before it already linked the outline's shader. A readout that never
// matches fails at once.
async function resizeHeightDrag(until, dir) {
  if (!heightGuess) {
    const c = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
    heightGuess = [c[0] + 200, c[1] + 150]
  }
  const { handle, mouse } = await heightHandleAt(heightGuess, 280)
  await evaluate("__h.countBuilds()")
  const b0 = await evaluate("window.__builds")
  const l0 = await evaluate("window.__links")
  await mouse("mouseMoved", ...handle)
  await mouse("mousePressed", ...handle, 1)
  const moves = []
  let dy = 0
  let readout = null
  while (Math.abs(dy) < 300) {
    dy -= 2 * dir
    const t0 = await evaluate("performance.now()")
    await mouse("mouseMoved", handle[0], handle[1] + dy, 1)
    moves.push((await evaluate("__h.frames().then(() => performance.now())")) - t0)
    readout = await evaluate("document.querySelector('[data-resize-readout]')?.textContent ?? null")
    if (readout && until.test(readout)) break
  }
  if (!(readout && until.test(readout))) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, page)
    await mouse("mouseReleased", handle[0], handle[1] + dy)
    throw new Error(`resize Z drag: the readout never matched ${until} (last: ${JSON.stringify(readout)}, ${Math.abs(dy)} px)`)
  }
  const during = (await evaluate("window.__builds")) - b0
  const programs = (await evaluate("window.__links")) - l0
  await evaluate(`(() => {
    const before = __h.stats()
    window.__released = new Promise((done) => {
      window.addEventListener("pointerup", () => {
        const t0 = performance.now()
        const poll = () => {
          const s = __h.stats()
          if (s !== before && /ms/.test(s)) __h.frames().then(() => done({ painted: Math.round(performance.now() - t0), stats: s }))
          else if (performance.now() - t0 > 60000) done({ painted: null, stats: s })
          else setTimeout(poll, 2)
        }
        poll()
      }, { once: true, capture: true })
    })
  })()`)
  await mouse("mouseReleased", handle[0], handle[1] + dy)
  const released = await evaluate("window.__released")
  heightGuess = [handle[0], handle[1] + dy]
  await sleep(500)
  return { readout, buildsDuring: during, programsDuringWarm: programs, buildsAfter: (await evaluate("window.__builds")) - b0 - during, releaseToPainted: released.painted, stats: released.stats, move: await evaluate(`__h.stats3(${JSON.stringify(moves)})`) }
}

async function selectedPocket() {
  const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const until = async (expr) => {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(expr)) return
      await sleep(50)
    }
    throw new Error("timed out: " + expr)
  }
  const button = (text) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)} || b.getAttribute("aria-label") === ${JSON.stringify(text)})`
  await evaluate("__h.open('Caixa')")
  await until(`Boolean(${button("Selecionar")})`)
  await sleep(1500)
  await evaluate(`${button("Selecionar")}.click()`)
  await evaluate(`${button("Vista de cima")}.click()`)
  await sleep(600)
  const c = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  for (const t of ["mouseMoved", "mousePressed", "mouseReleased"]) await mouse(t, ...c)
  await until(`Boolean(${button("Adicionar bolsão")})`)
  await evaluate(`${button("Adicionar bolsão")}.click()`)
  await until(`Boolean(${button("Usar topo do piso de 10,65 mm e adicionar")})`)
  await evaluate(`${button("Usar topo do piso de 10,65 mm e adicionar")}.click()`)
  await until(`Boolean(document.querySelector('[role=dialog][aria-label="Medidas: Bolsão livre 1"]'))`)
  await sleep(1500)
  return "ok"
}

const browserVersion = (await send("Browser.getVersion")).product
const only = args.only?.split(",")
const result = { browser: browserVersion, cpu: cpus()[0].model, date: new Date().toISOString() }

if (args.app) {
  if (profiling) await startProfile(page)
  await evaluate(APP_HELPERS)
  const groups = args.only?.split(",")
  const steps = [
    ["open Base", "__h.measure(() => __h.open('Base'))"],
    ["10 × 8", "__h.measure(() => { __h.num('Largura', 10); __h.num('Profundidade', 8) })"],
    ["weighted", "__h.measure(() => __h.click('Weighted (com piso)'))"],
    ["magnets (cold preview)", "__h.measure(() => __h.toggle('Furos de ímã'))"],
    ["bed 259 (warm)", "__h.openBedSettings().then(() => __h.measure(() => __h.num('Mesa X', 259)))"],
    ["bed 260 (warm)", "__h.measure(() => __h.num('Mesa X', 260)).then(async (r) => { await __h.closeSettings(); return r })"],
    ["magnet depth (rebuild)", "__h.measure(() => __h.num('Prof. do ímã', 2.6))"],
    ["export 3MF", "__h.exportMs()"],
    ["export 3MF", "__h.exportMs()"],
    ["export, cancel", "__h.exportCancel()"],
    ["export after cancel", "__h.exportMs()"],
    ["frames, zoom (reference)", "__h.zoomFrames(60)"],
    ["section on (painted)", "(__h.countBuilds(), __h.paint(() => __h.click('Plano de corte')))"],
    ["frames, zoom (section on, X)", "__h.zoomFrames(60)"],
    ["section sweep X", "__h.sweep('X', 30)"],
    ["section sweep Z", "__h.sweep('Z', 30)"],
    ["builds since section on", "window.__builds"],
    // SwiftShader frames still queued would slow the workers.
    ["export 3MF (section on)", "new Promise((r) => setTimeout(r, 1500)).then(() => __h.exportMs())"],
    // "Medidas" on: its lines must keep their programs as the plane moves too.
    ["Medidas on", "(__h.click('Medidas'), __h.frames().then(() => 0))"],
    ["section sweep X (Medidas)", "__h.sweep('X', 30)"],
    ["Medidas off", "(__h.click('Medidas'), __h.frames().then(() => 0))"],
    ["section off (painted)", "__h.paint(() => __h.click('Plano de corte'))"],
    ["export 3MF (section off)", "new Promise((r) => setTimeout(r, 1500)).then(() => __h.exportMs())"],
    // +X face at 210 mm, +25 mm per side: 10 + 50/42 = 11,19 → 11 cells (462 mm: still two columns, 6 + 5).
    ["Base: Redimensionar, top view", "(__h.click('Redimensionar'), __h.click('Vista de cima'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "plate-resize"],
    ["frames, zoom (plate, reference)", "__h.zoomFrames(30)", "plate-resize"],
    ["Vista de cima again (plate)", "(__h.click('Vista de cima'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "plate-resize"],
    ["base resize drag 10 → 11", () => resizeDrag(210, 25), "plate-resize"],
    ["base resize drag 11 → 10", () => resizeDrag(231, -25), "plate-resize"],
    ["base resize drag 10 → 11 (again)", () => resizeDrag(210, 25), "plate-resize"],
    ["base resize drag 11 → 10 (again)", () => resizeDrag(231, -25), "plate-resize"],
    ["export 3MF (after base resize)", "new Promise((r) => setTimeout(r, 1500)).then(() => __h.exportMs())", "plate-resize"],
    ["Base: Cortes", "(__h.click('Cortes'), __h.frames().then(() => 0))", "plate-resize"],
    ["sidebar: notch (5 cells off)", sidebarStroke(...NOTCH), "plate-paint"],
    ["sidebar: restore (5 cells on)", sidebarStroke(...[...NOTCH].reverse()), "plate-paint"],
    ["sidebar: notch (again)", sidebarStroke(...NOTCH), "plate-paint"],
    ["sidebar: restore (again)", sidebarStroke(...[...NOTCH].reverse()), "plate-paint"],
    ["Base: Células, top view", "(__h.click('Células'), __h.click('Vista de cima'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "plate-paint"],
    ["frames, zoom (plate, Células)", "__h.zoomFrames(30)", "plate-paint"],
    ["Vista de cima again (Células)", "(__h.click('Vista de cima'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "plate-paint"],
    ["paint notch (5 cells off)", () => paintStroke([9, 7], [5, 7]), "plate-paint"],
    ["paint restore (5 cells on)", () => paintStroke([5, 7], [9, 7]), "plate-paint"],
    ["paint notch (again)", () => paintStroke([9, 7], [5, 7]), "plate-paint"],
    ["paint restore (again)", () => paintStroke([5, 7], [9, 7]), "plate-paint"],
    ["export 3MF (after paint)", "new Promise((r) => setTimeout(r, 1500)).then(() => __h.exportMs())", "plate-paint"],
    ["Base: Cortes (after paint)", "(__h.click('Cortes'), __h.frames().then(() => 0))", "plate-paint"],
    // Width handle at x ≈ +6,1 mm: its anchor is cut away and kept again on every pass.
    ["bin with a selected pocket", selectedPocket],
    ["section on, X (painted)", "__h.paint(() => __h.click('Plano de corte'))"],
    // The first pass may link the handle's programs once (hidden since the plane came on); later passes link none.
    ["section sweep X (selected handle)", "__h.sweep('X', 48, 'ramp')"],
    ["section sweep X (selected handle, again)", "__h.sweep('X', 48, 'ramp')"],
    // Its lines are the only unclipped Line2 here, so a disposed material frees its program.
    ["Medidas on (bin)", "(__h.click('Medidas'), __h.frames().then(() => 0))"],
    ["section sweep X (bin, Medidas)", "__h.sweep('X', 16, 'ramp')"],
    ["Medidas off (bin)", "(__h.click('Medidas'), __h.frames().then(() => 0))"],
    // The pocket sweep leaves the plane on, which would clip the +X handle; only a pressed toggle is clicked, so `--only bin,resize` works too.
    ["section off before bin", `__h.paint(() => {
      const toggle = [...document.querySelectorAll('button[aria-pressed="true"]')]
        .find((button) => button.textContent.trim() === "Plano de corte" || button.getAttribute("aria-label") === "Plano de corte")
      toggle?.click()
    })`, "bin"],
    ["heavy bin (preview)", heavyBin, "bin"],
    ["heavy bin, export 3MF", "__h.exportMs()", "bin"],
    ["heavy bin, export 3MF", "__h.exportMs()", "bin"],
    ["Redimensionar, top view", "(__h.click('Redimensionar'), __h.click('Vista de cima'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "resize"],
    ["frames, zoom (heavy bin, reference)", "__h.zoomFrames(30)", "resize"],
    ["Vista de cima again", "(__h.click('Vista de cima'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "resize"],
    // 4 u (167,5 mm) → +25 mm per side: 4 + 50/42 = 5,19 → 5 u. Undo would not time a build.
    ["resize drag 4 → 5 u", () => resizeDrag(83.75, 25), "resize"],
    ["resize drag 5 → 4 u", () => resizeDrag(104.75, -25), "resize"],
    ["resize drag 4 → 5 u (again)", () => resizeDrag(83.75, 25), "resize"],
    ["resize drag 5 → 4 u (again)", () => resizeDrag(104.75, -25), "resize"],
    ["heavy bin, export 3MF (after resize)", "__h.exportMs()", "resize"],
    // 6 u (42 mm) → 7 u and back, twice.
    ["Enquadrar em 3D", "(__h.click('Enquadrar em 3D'), new Promise((r) => setTimeout(r, 800)).then(() => 0))", "resize"],
    ["resize Z drag 6 → 7 u", () => resizeHeightDrag(/^7 u/, 1), "resize"],
    ["resize Z drag 7 → 6 u", () => resizeHeightDrag(/^6 u/, -1), "resize"],
    ["resize Z drag 6 → 7 u (again)", () => resizeHeightDrag(/^7 u/, 1), "resize"],
    ["resize Z drag 7 → 6 u (again)", () => resizeHeightDrag(/^6 u/, -1), "resize"],
    ["heavy bin, export 3MF (after Z resize)", "__h.exportMs()", "resize"],
  ]
  const rows = []
  for (const [name, expr, group = "app"] of steps) {
    if (groups && !groups.includes(group)) continue
    const v = typeof expr === "function" ? await expr() : await evaluate(expr)
    rows.push([name, v])
    console.log(name.padEnd(26), JSON.stringify(v))
  }
  result.app = rows
  if (args.shot) {
    const { data } = await send("Page.captureScreenshot", { format: "png" }, page)
    writeFileSync(args.shot, Buffer.from(data, "base64"))
    console.log("screenshot", args.shot)
  }
  if (profiling) {
    await stopProfile(page, "app.main")
    for (const [i, w] of [...workers].entries()) await stopProfile(w, `app.worker${i}`)
  }
  writeFileSync(join(outDir, `app-${Date.now()}.json`), JSON.stringify(result, null, 2))
} else if (profiling) {
  await startProfile(page)
  const times = await evaluate(`runCase(${JSON.stringify(args.profile)}, { keep: true })`)
  console.log(`${args.profile}:`, JSON.stringify(times))
  await stopProfile(page, `${args.profile}.main`)
  // The terminated export workers' profiles are unavailable.
  for (const [i, w] of [...workers].entries()) await stopProfile(w, `${args.profile}.worker${i}`)
  await evaluate("window.disposeKept()")
  console.log(`\nprofiles in ${outDir} (open in DevTools > Performance)`)
} else {
  const res = await evaluate(`runBench(${JSON.stringify({ runs: Number(args.runs), only })})`)
  Object.assign(result, res)
  const r = (x) => String(Math.round(x)).padStart(6)
  console.log(`${result.browser}, startup ${Math.round(res.startup)} ms, ${res.runs} runs, medians (ms)`)
  console.log(`${"case".padEnd(22)} ${"cold".padStart(6)} ${"warm".padStart(6)} ${"export".padStart(6)} ${"main".padStart(6)}`)
  for (const [id, t] of Object.entries(res.results)) console.log(`${id.padEnd(22)} ${r(t.cold)} ${r(t.warm)} ${r(t.export)} ${r(t.exportLongestTask)}`)
  for (const [id, t] of Object.entries(res.sets ?? {})) console.log(`${id.padEnd(22)} ${"".padStart(6)} ${"".padStart(6)} ${r(t.export)} ${r(t.exportLongestTask)}  (conjunto, ${(t.bytes / 1e6).toFixed(1)} MB)`)
  if (Object.keys(res.rules ?? {}).length) {
    console.log(`${"rules (p95, ms)".padEnd(22)} ${"plans".padStart(6)} ${"pass".padStart(6)}`)
    for (const [id, t] of Object.entries(res.rules)) console.log(`${id.padEnd(22)} ${t.plans.toFixed(2).padStart(6)} ${t.pass.toFixed(2).padStart(6)}`)
  }
  const file = join(outDir, `browser-${Date.now()}.json`)
  writeFileSync(file, JSON.stringify(result, null, 2))
  console.log(`results in ${file}`)
}

ws.close()
// Chromium can still write to the profile after kill() sends the signal.
const exited = new Promise((resolve) => chrome.once("exit", resolve))
chrome.kill()
await Promise.race([exited, sleep(5000)])
server.close()
rmSync(userDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
process.exit(0)

async function startProfile(session) {
  await send("Profiler.enable", {}, session)
  await send("Profiler.setSamplingInterval", { interval: 100 }, session)
  await send("Profiler.start", {}, session)
}

async function stopProfile(session, name) {
  const { profile } = await send("Profiler.stop", {}, session)
  writeFileSync(join(outDir, `${name}.cpuprofile`), JSON.stringify(profile))
  const { self, inclusive } = profileTimes(profile)
  console.log(`\n${name}: top self time (ms)`)
  for (const row of self.slice(0, 15)) console.log(`${row.ms.toFixed(0).padStart(7)}  ${row.name}`)
  console.log(`\n${name}: top inclusive time of JS functions (ms; WASM time goes to its JS caller)`)
  for (const row of inclusive.slice(0, 40)) console.log(`${row.ms.toFixed(0).padStart(7)}  ${row.name}`)
}

// manifold's WASM has no names, so its time goes to the JS functions above it on the stack.
function profileTimes(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const parent = new Map()
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const label = (f) => `${f.functionName || "(anonymous)"} ${f.url ? `${f.url.split("/").pop()}:${f.lineNumber + 1}` : ""}`.trim()
  const self = new Map()
  const incl = new Map()
  const { samples, timeDeltas } = profile
  for (let i = 0; i < samples.length; i++) {
    const ms = (timeDeltas[i + 1] ?? 0) / 1000
    const n = byId.get(samples[i])
    self.set(label(n.callFrame), (self.get(label(n.callFrame)) ?? 0) + ms)
    const seen = new Set()
    for (let id = samples[i]; id !== undefined; id = parent.get(id)) {
      const f = byId.get(id).callFrame
      if (!f.url || f.url.endsWith(".wasm")) continue
      const key = label(f)
      if (seen.has(key)) continue
      seen.add(key)
      incl.set(key, (incl.get(key) ?? 0) + ms)
    }
  }
  const sorted = (m) => [...m.entries()].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms)
  return { self: sorted(self), inclusive: sorted(incl) }
}
