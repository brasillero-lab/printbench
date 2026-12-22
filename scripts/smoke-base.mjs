#!/usr/bin/env node
// Drives the built app (out/) in headless Chromium over the DevTools protocol; exits 1 on a failed check.
//   TMPDIR=/var/tmp node scripts/smoke-base.mjs [--no-build] [--shots <dir>] [--dist <dir>] [--perf-only] [--section-only] [--resize-only] [--paint-only] [--sizing-only] [--runs 8]
import { checkPreviewControls } from "./check-preview-controls.mjs"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { serveStatic } from "./static-server.mjs"

const root = resolve(import.meta.dirname, "..")
const { values: args } = parseArgs({
  options: {
    "no-build": { type: "boolean", default: false },
    shots: { type: "string", default: "/var/tmp/p2base/shots" },
    dist: { type: "string" },
    "perf-only": { type: "boolean", default: false },
    "section-only": { type: "boolean", default: false },
    "resize-only": { type: "boolean", default: false },
    "sizing-only": { type: "boolean", default: false },
    "paint-only": { type: "boolean", default: false },
    runs: { type: "string", default: "8" },
  },
})
const shots = resolve(args.shots)
mkdirSync(shots, { recursive: true })
const chromePath = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!args["no-build"] && !args.dist) {
  const b = spawnSync("pnpm", ["build"], { cwd: root, stdio: "inherit" })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const dist = args.dist ? resolve(args.dist) : join(root, "out")
const server = await serveStatic(dist)
const url = `http://127.0.0.1:${server.address().port}/gridfinity/caixa/`

const userDir = mkdtempSync(join(tmpdir(), "pb-smoke-"))
const chrome = spawn(chromePath, ["--headless=new", "--no-sandbox", "--password-store=basic", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1400,900", "--remote-debugging-port=0", `--user-data-dir=${userDir}`, "about:blank"], { stdio: "ignore" })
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
const downloadDir = join(userDir, "downloads")
mkdirSync(downloadDir, { recursive: true })
const cdpDownloads = new Map()
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data)
  if (m.id !== undefined && pending.has(m.id)) {
    const { ok, reject, timer } = pending.get(m.id)
    clearTimeout(timer)
    pending.delete(m.id)
    if (m.error) reject(new Error(`${m.error.message} ${m.error.data ?? ""}`))
    else ok(m.result)
    return
  }
  if (m.method === "Browser.downloadWillBegin") {
    cdpDownloads.set(m.params.guid, {
      guid: m.params.guid,
      suggestedFilename: m.params.suggestedFilename,
      state: "inProgress",
      filePath: join(downloadDir, m.params.guid),
    })
  } else if (m.method === "Browser.downloadProgress") {
    const entry = cdpDownloads.get(m.params.guid) ?? { guid: m.params.guid }
    entry.state = m.params.state
    entry.receivedBytes = m.params.receivedBytes
    if (m.params.filePath) entry.filePath = m.params.filePath
    cdpDownloads.set(m.params.guid, entry)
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
await send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: downloadDir, eventsEnabled: true })
await send("Runtime.enable", {}, page)
await send("Page.enable", {}, page)
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] }, page)
await send("Page.navigate", { url }, page)
for (let i = 0; i < 200; i++) {
  if ((await evaluate("document.querySelector('canvas') ? 1 : 0").catch(() => 0)) === 1) break
  await sleep(100)
}

async function openIssues() {
  await evaluate("document.querySelector('[data-slot=issue-trigger][aria-expanded=false]')?.click()")
  await waitFor(`Boolean(document.querySelector('[aria-label="Problemas da peça"][data-state="open"]'))`)
}

const H = `window.__s = {
  label(text) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.trim().startsWith(text))
    if (lab) return document.getElementById(lab.htmlFor)
    const input = [...document.querySelectorAll("input[aria-label]")].find((i) => i.getAttribute("aria-label").startsWith(text))
    if (!input) throw new Error("no label " + text)
    return input
  },
  buttons(text) {
    return [...document.querySelectorAll("button,[role=menuitem]")].filter((x) => x.textContent.trim() === text || x.getAttribute("aria-label") === text)
  },
  button(text) {
    const b = this.buttons(text)[0]
    if (!b) throw new Error("no button " + text)
    return b
  },
  press(el) {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
    el.click()
  },
  click(text) { this.press(this.button(text)) },
  async tab(label) {
    // Another part is another page: a client-side navigation to the sibling address, as the library links do.
    window.next.router.push(location.pathname.replace(/[^/]+.$/, label.toLowerCase().replaceAll(" ", "-") + "/"))
    for (let i = 0; i < 600; i++) {
      if (document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === label && document.querySelector('[data-slot="workbench"] canvas')) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error("could not open " + label)
  },
  toggle(text) { this.label(text).click() },
  isAutoSplit() {
    return this.label("Dividir automaticamente")?.getAttribute("aria-checked") === "true"
  },
  autoSplit(on) {
    const sw = this.label("Dividir automaticamente")
    if (sw && (sw.getAttribute("aria-checked") === "true") !== on) sw.click()
    if (!on) {
      const clear = this.buttons("Limpar cortes")[0]
      if (clear) clear.click()
    }
  },
  num(text, v) {
    const input = this.label(text)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(v))
    input.dispatchEvent(new Event("input", { bubbles: true }))
  },
  async bed(x, y = null) {
    const trigger = document.querySelector('header button[aria-label^="Mesa "]')
    if (!trigger) throw new Error("no bed settings button")
    trigger.click()
    for (let i = 0; i < 40 && !document.querySelector('[aria-label="Mesa X (mm)"]'); i++) await new Promise((r) => setTimeout(r, 25))
    this.num("Mesa X", x)
    this.label("Mesa X").blur()
    if (y !== null) {
      this.num("Mesa Y", y)
      this.label("Mesa Y").blur()
    }
    document.querySelector('[data-slot="dialog-close"]')?.click()
    for (let i = 0; i < 40 && document.querySelector('[data-slot="dialog-content"]'); i++) await new Promise((r) => setTimeout(r, 25))
  },
  /** Enters a 3D mode; clicking the active one would leave it. */
  mode(text) {
    const b = [...document.querySelectorAll('[role=group][aria-label="Modo do 3D"] button')].find((x) => x.textContent.trim() === text)
    if (b && b.getAttribute("aria-pressed") !== "true") b.click()
  },
  radio(group, text) {
    const g = document.querySelector('[aria-label="' + group + '"]')
    const item = [...g.querySelectorAll("button")].find((b) => b.textContent.trim() === text)
    item.click()
  },
  selected(group) {
    return document.querySelector('[aria-label="' + group + '"] [data-state=on]')?.textContent.trim() ?? ""
  },
  text: () => document.body.innerText,
  summary: () => document.querySelector('[data-slot=issue-trigger]')?.getAttribute('aria-description') ?? "",
  bedNote: () => document.querySelector('[aria-label="Encaixe na mesa"]')?.innerText ?? "",
  stats: () => (document.querySelector("aside [data-preview-error]") ? "" : (document.querySelector("[data-preview-stats]")?.textContent ?? "")) + (document.querySelector("aside [data-preview-status]")?.textContent ?? "") + " #" + (document.querySelector("[data-preview-stats]")?.dataset.traceId ?? ""),
  async settle(ms = 400) {
    let last = this.stats()
    const t0 = performance.now()
    while (performance.now() - t0 < 20000) {
      await new Promise((r) => setTimeout(r, ms))
      const s = this.stats()
      if (s === last) return s
      last = s
    }
    return last
  },
  frames: () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  // Edit → painted preview: until the stats line has been stable for 1.5 s (the time is its last change, then two
  // frames). A preview whose line reads the same (same triangles, same ms) cannot be seen: after 20 s it reports
  // shown 0, and the caller measures another edit (the loop used to run 60 s, past the 30 s CDP timeout).
  async measure(action) {
    let last = this.stats()
    let changed = 0
    let painted = 0
    const t0 = performance.now()
    action()
    while (performance.now() - t0 < 20000) {
      await new Promise((r) => setTimeout(r, 5))
      const s = this.stats()
      if (s !== last && /ms/.test(s)) {
        last = s
        changed = performance.now() - t0
        await this.frames()
        painted = performance.now() - t0
      } else if (changed && performance.now() - t0 - changed > 1500) break
    }
    return { shown: Math.round(changed), painted: Math.round(painted) }
  },
}`
await evaluate(H)
const check = (ok, what, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`)
  if (!ok) errors.push(what)
}
const shot = async (name) => {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, page)
  const file = join(shots, `${name}.png`)
  writeFileSync(file, Buffer.from(data, "base64"))
  console.log(`     screenshot ${file}`)
}
const settle = () => evaluate("__s.settle()")
const waitFor = async (expr, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await evaluate(expr)
    if (last) return last
    await sleep(50)
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms: ${expr} (last=${JSON.stringify(last)})`)
}

async function sizing() {
  await evaluate("__s.tab('Base')")
  await settle()
  check(await evaluate("__s.selected('Dimensionamento') === 'Por grade'"), "Base opens in grid units")
  await checkPreviewControls(evaluate, check)
  await evaluate("__s.radio('Dimensionamento', 'Por gaveta')")
  await waitFor("__s.selected('Preenchimento') === 'Automático'")
  await evaluate("__s.num('Largura interna', 450)")
  await evaluate("__s.num('Profundidade interna', 380)")
  const readout = "document.querySelector('[data-slot=drawer-summary]')?.textContent"
  await waitFor(`${readout}?.includes('10 × 9')`)
  await waitFor("!document.querySelector('[data-preview-pending]')", 20000)
  check(await evaluate(`${readout}.includes("450 × 380 mm") && ${readout}.includes("420 × 378 mm")`), "drawer and grid footprints are distinct")
  await evaluate(`document.querySelector('[data-slot="cell-mask-toggle"][aria-expanded=false]')?.click()`)
  const corner = (state) => `document.querySelector('[aria-label="Célula 10, 1: ${state}"]')`
  await evaluate(`${corner("ligada")}.click()`)
  await waitFor(`!!${corner("desligada")}`)
  const changeWidth = async (values) => {
    await evaluate("__s.label('Largura interna').focus()")
    for (const v of values) await evaluate(`__s.num('Largura interna', ${v})`)
    await evaluate("__s.label('Largura interna').blur()")
  }
  await changeWidth([4, 46, 460])
  check(await evaluate(`!!${corner("desligada")} && ${readout}.includes("460 × 380 mm")`), "intermediate digits do not prune the outline")
  await changeWidth([254])
  await waitFor("__s.text().includes('Redimensionamento removeu')")
  await evaluate("__s.click('Desfazer')")
  check(await evaluate(`!!${corner("desligada")} && __s.label('Largura interna').value === "460"`), "undo brings back the last confirmed width and outline")
  await evaluate(`${corner("desligada")}.click()`)
  await evaluate("__s.num('Largura interna', 450)")
  await evaluate("__s.num('Folga por lado', 1)")
  await waitFor(`${readout}?.includes('448 × 378 mm')`)
  await evaluate("__s.radio('Preenchimento', 'Manual')")
  await evaluate("__s.num('Colunas', 8)")
  await evaluate("__s.num('Largura interna', 400)")
  await waitFor(`${readout}?.includes('8 × 9')`)
  check(await evaluate("__s.label('Colunas').value === '8'"), "manual count survives a change in drawer width")
  await evaluate("__s.radio('Preenchimento', 'Automático')")
  await waitFor(`${readout}?.includes('9 × 9')`)
  await evaluate("__s.click('Desfazer')")
  await waitFor("__s.selected('Preenchimento') === 'Manual' && __s.label('Colunas').value === '8'")
  check(true, "undo restores manual sizing in one step")
  await evaluate("__s.radio('Dimensionamento', 'Por grade')")
  await waitFor("__s.selected('Dimensionamento') === 'Por grade'")
  check(await evaluate("__s.label('Largura').value === '8' && __s.label('Profundidade').value === '9'"), "back in grid mode the counts survive")
  await evaluate("__s.click('Restaurar padrão')")
  await settle()
}

// Each edit of the clip side is a fresh joint plan.
async function perf() {
  await evaluate("__s.tab('Base')")
  await settle()
  await evaluate(`(() => { const t = document.querySelector('[data-slot="cell-mask-toggle"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
  await evaluate("__s.num('Largura', 10); __s.num('Profundidade', 8)")
  await settle()
  await evaluate("__s.radio('Tipo de base', 'Frame (vazada)')")
  await evaluate("__s.autoSplit(true)")
  await settle()
  const rows = []
  const n = Number(args.runs)
  let unseen = 0
  for (let i = 0; rows.length < n && i < 2 * n + 4; i++) {
    // A different clip side each time forces a cold joint plan and clip template.
    const v = +(10.05 + i * 0.1).toFixed(2)
    const r = await evaluate(`__s.measure(() => __s.num('Lado do clipe', ${v}))`)
    if (!r.shown) unseen++
    else if (i > 0) rows.push(r) // the first is a warm-up
  }
  check(rows.length === n, `perf: ${n} edits measured`, `${unseen} edit(s) whose stats line did not change, re-measured with another value`)
  const q = (xs, f) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(f * xs.length))]
  const painted = rows.map((r) => r.painted)
  console.log(`perf 10×8 Frame clips, clip side edit → painted (${rows.length} edits): median ${q(painted, 0.5)} ms, max ${Math.max(...painted)} ms; ${JSON.stringify(painted)}`)
  return painted
}

// The cap is checked on screenshot pixels: a unit test cannot see the stencil.
async function section() {
  await evaluate(`window.__sec = {
    builds: 0,
    // Counts preview and export jobs posted to the geometry workers.
    install() {
      if (window.__secInstalled) return
      window.__secInstalled = true
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (m, ...rest) {
        if (m && m.type === "build") window.__sec.builds++
        return post.call(this, m, ...rest)
      }
    },
    async load(b64) {
      const img = new Image()
      img.src = "data:image/png;base64," + b64
      await img.decode()
      const c = document.createElement("canvas")
      c.width = img.width
      c.height = img.height
      const g = c.getContext("2d")
      g.drawImage(img, 0, 0)
      this.img = g.getImageData(0, 0, c.width, c.height)
    },
    // c: section cap (the rose tint), b: background, p: part faces (and anything else).
    kind(x, y) {
      const d = this.img.data
      const i = 4 * (Math.round(y) * this.img.width + Math.round(x))
      const [r, g, b] = [d[i], d[i + 1], d[i + 2]]
      if (r > g + 30 && r > b + 5) return "c"
      // A stencil edge can blend the rose cap and the teal face in one pixel.
      if (r > b + 5 && b > g && r > g + 10) return "a"
      if (g > r + 30 && b > r + 20) return "t"
      if (r + g + b < 120) return "b"
      return "p"
    },
    row(y, x0, x1) {
      let s = ""
      for (let x = Math.round(x0); x < x1; x++) s += this.kind(x, y)
      return s
    },
    // The 3MF's entries by name, CRC-32 and size from the zip's central directory: the content, not the zip's dates.
    async exportEntries() {
      const orig = URL.createObjectURL
      let blob = null
      URL.createObjectURL = (b) => { blob = b; return orig(b) }
      const t0 = performance.now()
      ;[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Exportar 3MF").click()
      while (!blob && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 20))
      URL.createObjectURL = orig
      if (!blob) return null
      const v = new DataView(await blob.arrayBuffer())
      let end = v.byteLength - 22
      while (end > 0 && v.getUint32(end, true) !== 0x06054b50) end--
      const out = []
      for (let at = v.getUint32(end + 16, true), n = v.getUint16(end + 10, true); n > 0; n--) {
        const name = new TextDecoder().decode(new Uint8Array(v.buffer, at + 46, v.getUint16(at + 28, true)))
        out.push(name + ":" + v.getUint32(at + 16, true).toString(16) + ":" + v.getUint32(at + 24, true))
        at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true)
      }
      return out.join(" ")
    },
  }`)
  await evaluate("__sec.install()")
  const builds = () => evaluate("__sec.builds")
  const panel = `document.querySelector('[role=dialog][aria-label="Plano de corte"]')`
  const openPanel = async () => {
    if (!(await evaluate(`Boolean(${panel})`))) await evaluate("__s.press(__s.button('Ajustar o plano de corte'))")
    await waitFor(`Boolean(${panel})`)
  }
  const closePanel = async () => {
    if (await evaluate(`Boolean(${panel})`)) await evaluate("__s.press(__s.button('Ajustar o plano de corte'))")
    await waitFor(`!${panel}`)
  }
  const axis = async (a) => {
    await openPanel()
    await evaluate(`[...document.querySelectorAll('[aria-label="Eixo do plano de corte"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(a)}).click()`)
  }
  /** mm from the lower side. */
  const position = async (mm) => {
    await openPanel()
    await evaluate(`(() => {
      const input = [...${panel}.querySelectorAll("input")].find((i) => i.getAttribute("inputmode") === "decimal")
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(String(mm).replace(".", ","))})
      input.dispatchEvent(new Event("input", { bubbles: true }))
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    })()`)
  }
  const kept = () => evaluate(`${panel}?.innerText.match(/Mantém: (\\S+)/)?.[1] ?? ""`)
  const canvas = () => evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()")
  const grab = async () => {
    await closePanel()
    await sleep(700)
    const { data } = await send("Page.captureScreenshot", { format: "png" }, page)
    await evaluate(`__sec.load(${JSON.stringify(data)})`)
  }
  const span = async (widthMm) => {
    const c = await canvas()
    const y = c.y + c.h / 2
    const r = await evaluate(`__sec.row(${y}, ${c.x}, ${c.x + c.w})`)
    const first = r.indexOf("c")
    const last = r.lastIndexOf("c")
    return { c, y, first: c.x + first, last: c.x + last, k: (last - first) / widthMm, row: r.slice(first, last + 1) }
  }
  const share = (row, ch) => (row.length ? row.split("").filter((v) => v === ch).length / row.length : 0)
  const gaps = (row) => row.replace(/^[^c]+|[^c]+$/g, "").split(/c+/).filter(Boolean).length

  await evaluate("__s.tab('Base')")
  await settle()
  await evaluate(`(() => { const t = document.querySelector('[data-slot="cell-mask-toggle"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.bed(260)")
  await evaluate("__s.num('Largura', 6); __s.num('Profundidade', 4)")
  await evaluate("__s.radio('Tipo de base', 'Weighted (com piso)')")
  await settle()
  if ((await evaluate("__s.label('Furos de ímã (Ø6,5)').getAttribute('aria-checked')")) !== "true") await evaluate("__s.toggle('Furos de ímã (Ø6,5)')")
  await evaluate("__s.autoSplit(false)")
  await settle()
  await evaluate("__s.click('Vista de cima')")
  await settle()
  check((await evaluate("__s.summary()")) === "", "section: a valid Weighted 6 × 4 plate with magnets")
  const export0 = await evaluate("__sec.exportEntries()")
  await settle()

  // Floor top 6,4 mm, holes 2,4 mm deep.
  const b0 = await builds()
  await evaluate("__s.click('Plano de corte')")
  await waitFor(`Boolean(${panel})`)
  check((await evaluate("__s.button('Plano de corte').getAttribute('aria-pressed')")) === "true", "section: the toggle is pressed and its panel opens")
  await axis("Z")
  check((await kept()) === "baixo", "section: a Z plane from above keeps the lower half", await kept())
  await position(5.2)
  const s1 = await (async () => { await grab(); return span(252) })()
  const holeRow = await evaluate(`__sec.row(${s1.y - 8 * s1.k}, ${s1.first}, ${s1.last})`)
  check(s1.k > 1 && share(s1.row, "c") > 0.97, "section: the cap fills the cut between the holes (middle row)", `${(100 * share(s1.row, "c")).toFixed(1)} % cap, ${s1.k.toFixed(2)} px/mm`)
  const holes = [...holeRow.matchAll(/t+/g)]
  const aligned = holes.every((hole, index) => {
    const centre = (hole.index + hole[0].length / 2) / s1.k
    const expected = Math.floor(index / 2) * 42 + (index % 2 === 0 ? 8 : 34)
    return Math.abs(centre - expected) < 1 && Math.abs(hole[0].length / s1.k - 6.5) < 1
  })
  check(holes.length === 12 && aligned && gaps(holeRow.replace(/cac/g, "ccc")) === 12, "section: all 12 magnet holes are open at their expected centres and diameters", `${holes.length} teal spans, ${s1.k.toFixed(2)} px/mm`)
  await shot("8-section-z-holes")

  // A position exactly on a face: the cap below it must be uniform (no z-fight).
  await position(6.4)
  const s2 = await (async () => { await grab(); return span(252) })()
  const cellRow = await evaluate(`__sec.row(${s2.y - 21 * s2.k}, ${s2.first}, ${s2.last})`)
  check(share(cellRow, "c") > 0.99 && share(s2.row, "c") > 0.99, "section: on the floor's top face the cap is uniform (no z-fight)", `cell row ${(100 * share(cellRow, "c")).toFixed(2)} % cap, middle ${(100 * share(s2.row, "c")).toFixed(2)} %`)
  await shot("9-section-coplanar")

  // Split plate with section plane on X.
  await evaluate("__s.bed(150)")
  await evaluate("__s.autoSplit(true)")
  await settle()
  await position(5.2)

  await axis("X")
  if ((await kept()) !== "esquerda") await evaluate(`[...${panel}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Inverter lado").click()`)
  check((await kept()) === "esquerda", "section: X keeps the left half")
  await closePanel()
  await evaluate("__s.mode('Cortes')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  const c4 = await canvas()
  const pieces = () => evaluate("(__s.text().match(/\\d+ sub-placas/) ?? ['1 peça'])[0]")
  const before4 = await pieces()
  const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const cursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("document.querySelector('canvas').style.cursor")
  }
  const y4 = c4.y + c4.h / 2 + 40
  let removedLine = null
  for (let x = c4.x + c4.w / 2 + 6; x < c4.x + c4.w - 40 && !removedLine; x += 2) if ((await cursorAt(x, y4)) !== "") removedLine = x
  let keptLine = null
  for (let x = c4.x + c4.w / 2 - 6; x > c4.x + 40 && !keptLine; x -= 2) if ((await cursorAt(x, y4)) === "pointer") keptLine = x
  check(removedLine === null && keptLine !== null, "section: no cut line answers on the removed side; a free line on the kept side does", `removed ${removedLine}, kept ${keptLine}, ${before4}`)
  if (keptLine !== null) {
    await mouse("mouseMoved", c4.x + c4.w / 2 + 150, y4)
    await mouse("mousePressed", c4.x + c4.w / 2 + 150, y4)
    await mouse("mouseReleased", c4.x + c4.w / 2 + 150, y4)
    await settle()
    check((await pieces()) === before4, "section: a click on the removed side adds no cut", await pieces())
    await mouse("mousePressed", keptLine, y4)
    await mouse("mouseReleased", keptLine, y4)
    await settle()
    const added = await pieces()
    await evaluate("__s.click('Desfazer')")
    await settle()
    check(added !== before4 && (await pieces()) === before4, "section: a click on the kept side adds the cut, one undo removes it", `${before4} → ${added} → ${await pieces()}`)
  }
  await shot("11-section-split")
  const b1 = await builds()

  const before = await builds()
  await position(30)
  await evaluate(`[...${panel}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Inverter lado").click()`)
  await axis("Y")
  await sleep(500)
  check((await builds()) === before, "section: moving, flipping and turning the plane posts no build", `${(await builds()) - before} builds`)
  await evaluate("__s.autoSplit(false)")
  await evaluate("__s.bed(260)")
  await settle()
  const export1 = await evaluate("__sec.exportEntries()")
  check(!!export0 && export0 === export1, "section: the 3MF has the same entries (CRC-32, size) with the section on", `${export0} / ${export1}`)
  console.log(`     builds while the section was edited (only the part edits): ${b1 - b0}`)
  await evaluate("__s.click('Plano de corte')")
  await settle()
}

async function resize() {
  const mouse = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons: buttons ?? (type === "mousePressed" ? 1 : 0), clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const key = (k, code, vk) => send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk }, page).then(() => send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }, page))
  const cursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  }
  // A split plate's preview posts one message per share, all with the request's revision: a request is a distinct revision.
  await evaluate(`(() => {
    if (window.__rb !== undefined) return
    window.__rb = new Set()
    window.__rbMessages = 0
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m && m.type === "build") {
        window.__rb.add(m.revision ?? "m" + m.id)
        window.__rbMessages++
      }
      return post.call(this, m, ...rest)
    }
  })()`)
  const builds = () => evaluate("window.__rb.size")
  const width = () => evaluate("Number(__s.label('Largura').value)")
  const readout = () => evaluate("document.querySelector('[data-resize-readout]')?.textContent ?? null")
  const cuts = () => evaluate("(__s.text().match(/Cortes manuais \\((\\d+)\\)/) ?? ['', '0'])[1]")
  const pieces = () => evaluate("(__s.text().match(/\\d+ sub-placas/) ?? ['1 peça'])[0]")
  const notices = () => evaluate("(__s.text().match(/Redimensionamento removeu[^\\n]*/g) ?? [])")
  const pressed = (text) => evaluate(`[...document.querySelectorAll('[role=group][aria-label="Modo do 3D"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)})?.getAttribute('aria-pressed') ?? null`)
  const disabled = (text) => evaluate(`[...document.querySelectorAll('[role=group][aria-label="Modo do 3D"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)})?.disabled ?? null`)
  const centre = () => evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.left, r.width] })()")
  const rowCursors = async () => {
    const [, cy, left, w] = await centre()
    const seen = new Set()
    for (let x = left + 20; x < left + w - 20; x += 3) seen.add(await cursorAt(x, cy))
    return seen
  }
  // The first pixel along `dir` with `cursor`, then the middle of its pick disk.
  const findHandle = async (row = 0, dir = [1, 0], cursor = "ew-resize") => {
    const [cx, cy0] = await centre()
    const cy = cy0 + row
    const at = (t) => [cx + dir[0] * t, cy + dir[1] * t]
    let a = null
    for (let t = 20; t < 500 && a === null; t += 2) if ((await cursorAt(...at(t))) === cursor) a = t
    if (a === null) return null
    let b = a
    while (b < a + 40 && (await cursorAt(...at(b + 1))) === cursor) b++
    return { centre: [cx, cy], at: at((a + b) / 2) }
  }

  await evaluate("__s.tab('Base')")
  await settle()
  await evaluate(`(() => { const t = document.querySelector('[data-slot="cell-mask-toggle"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.bed(260)")
  await evaluate("__s.num('Largura', 4)")
  await settle()
  await evaluate("__s.autoSplit(false)")
  await settle()
  await evaluate("__s.mode('Cortes')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  // Find the 3 vertical grid lines of the 4 × 2 plate (columns 1, 2, 3) below the Y=1 midline and click columns 2 and 3 in 3D Cortes mode.
  {
    const [, cy, left, w] = await centre()
    const scanY = cy + 25
    const freeXs = []
    let runStart = null
    for (let x = left + 20; x < left + w - 20; x += 2) {
      if ((await cursorAt(x, scanY)) === "pointer") {
        if (runStart === null) runStart = x
      } else if (runStart !== null) {
        freeXs.push(Math.round((runStart + x - 2) / 2))
        runStart = null
      }
    }
    if (runStart !== null) freeXs.push(Math.round((runStart + left + w - 20) / 2))
    for (const cutX of freeXs.slice(-2)) {
      await mouse("mouseMoved", cutX, scanY)
      await mouse("mousePressed", cutX, scanY)
      await mouse("mouseReleased", cutX, scanY)
      await settle()
    }
  }
  await evaluate(`(() => { const t = document.querySelector('[data-slot="cell-mask-toggle"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
  await evaluate("document.querySelector('[aria-label=\"Célula 4, 1: ligada\"]').click()")
  await settle()
  check((await cuts()) === "2" && /^3 sub-placas/.test(await pieces()) && (await evaluate("Boolean(document.querySelector('[aria-label=\"Célula 4, 1: desligada\"]'))")), "resize (base): a 4 × 2 plate cut after columns 2 and 3, cell [4, 1] off", `${await cuts()} ${await pieces()}`)
  check((await pressed("Cortes")) === "true" && (await pressed("Redimensionar")) === "false", "resize (base): the tab's modes, Cortes on")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  check((await rowCursors()).has("pointer"), "resize (base): in Cortes a free grid line takes a cut (pointer cursor)")

  await evaluate("__s.mode('Redimensionar')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  check((await pressed("Redimensionar")) === "true" && /Arraste uma alça: as células entram ou saem do lado arrastado · Esc cancela/.test(await evaluate("__s.text()")), "resize (base): the mode is on, with its hint")
  const row = await rowCursors()
  check(!row.has("pointer") && !row.has("grab"), "resize (base): the cut editor is unavailable in this mode (no line takes a cut)", [...row].join(","))
  // Cell [4, 1] is off, so the +X handle sits on the back cell, 21 mm behind the centre's row (plateHandleAlong).
  const centreRow = await findHandle()
  check(centreRow === null, "resize (base): no width handle on the centre's row (its edge's front cell is off)", JSON.stringify(centreRow))
  const back = await findHandle(0, [0, -1], "ns-resize")
  check(!!back, "resize (base): the +Y handle is found above the centre", JSON.stringify(back))
  if (!back) return
  const pxy = (back.centre[1] - back.at[1]) / 42
  const found = await findHandle(-21 * pxy)
  check(!!found, "resize (base): the width handle is found right of the centre, on the on cell's row (21 mm back)", JSON.stringify(found))
  if (!found) return
  await cursorAt(...found.at)
  const label = await evaluate("[...document.querySelectorAll('[role=status]')].map((e) => e.textContent).find((t) => /Redimensionar/.test(t)) ?? ''")
  check(label === "Redimensionar largura", "resize (base): hovering it names it", label)
  // +X face at 84 mm: in by 44 mm is 4 − 88/42 = 1,9 → 2 cells; back to 23 mm in, 4 − 46/42 = 2,9 → 3.
  const px = (found.at[0] - found.centre[0]) / 84
  const w0 = await width()
  const b0 = await builds()
  const m0 = await evaluate("window.__rbMessages")
  await mouse("mouseMoved", ...found.at)
  await mouse("mousePressed", ...found.at)
  for (let i = 1; i <= 10; i++) await mouse("mouseMoved", found.at[0] - (44 * px * i) / 10, found.at[1], 1)
  await sleep(150)
  const shrunk = await readout()
  for (let i = 1; i <= 5; i++) await mouse("mouseMoved", found.at[0] - 44 * px + (21 * px * i) / 5, found.at[1], 1)
  await sleep(150)
  const mid = { readout: await readout(), builds: (await builds()) - b0, messages: (await evaluate("window.__rbMessages")) - m0, width: await width(), cuts: await cuts() }
  await shot("12-base-resize-drag")
  await mouse("mouseReleased", found.at[0] - 23 * px, found.at[1])
  await settle()
  check(shrunk === "2 × 2 células · 84 × 84 mm" && mid.readout === "3 × 2 células · 126 × 84 mm", "resize (base): the live readout follows the snapped count (in by two, back by one)", `${shrunk} → ${mid.readout}`)
  check(mid.builds === 0 && mid.messages === 0 && mid.width === w0 && mid.cuts === "2", "resize (base): nothing is built or edited while dragging", JSON.stringify(mid))
  const after = { width: await width(), builds: (await builds()) - b0, messages: (await evaluate("window.__rbMessages")) - m0, readout: await readout(), cuts: await cuts(), pieces: await pieces(), notices: await notices() }
  // One request posts a share per worker up to the pieces (planShares; workerCount up to 4, a core left for the page).
  const pool = await evaluate("Math.max(1, Math.min(4, (navigator.hardwareConcurrency ?? 2) - 1))")
  const shares = pool < 2 ? 1 : Math.min(pool, 2)
  check(w0 === 4 && after.width === 3 && after.builds === 1 && after.messages === shares && after.readout === null, "resize (base): the release sets the panel's width, one preview request (its shares only), the readout gone", JSON.stringify({ ...after, shares }))
  // Released at 3: the cut after column 2 stays though the drag passed it.
  check(after.cuts === "1" && /^2 sub-placas/.test(after.pieces) && !(await evaluate("Boolean(document.querySelector('[aria-label^=\"Célula 4, 1\"]'))")), "resize (base): the cut after column 3 and the cell [4, 1] go; the cut after column 2 stays", `${after.cuts} ${after.pieces}`)
  check(after.notices.length === 1 && after.notices[0] === "Redimensionamento removeu 1 corte manual e 1 célula desligada fora da grade.", "resize (base): the prune notice shows once (under the viewport)", JSON.stringify(after.notices))
  await shot("12b-base-resize-released")
  await evaluate("__s.click('Desfazer')")
  await settle()
  check((await width()) === 4 && (await cuts()) === "2" && (await evaluate("Boolean(document.querySelector('[aria-label=\"Célula 4, 1: desligada\"]'))")) && (await notices()).length === 0, "resize (base): one undo brings the width, the cut and the cell back, the notice goes", `${await width()} ${await cuts()}`)
  await evaluate("__s.click('Refazer')")
  await settle()
  check((await width()) === 3 && (await cuts()) === "1" && (await notices()).length === 0, "resize (base): redo applies the step again, without the notice", `${await width()} ${await cuts()}`)

  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  const again = await findHandle()
  check(!!again, "resize (base): the handle of the new face is found after reframing")
  if (again) {
    const pxa = (again.at[0] - again.centre[0]) / 63
    const b1 = await builds()
    await mouse("mouseMoved", ...again.at)
    await mouse("mousePressed", ...again.at)
    for (let i = 1; i <= 10; i++) await mouse("mouseMoved", again.at[0] + (25 * pxa * i) / 10, again.at[1], 1)
    await sleep(150)
    const seen = await readout()
    await key("Escape", "Escape", 27)
    await mouse("mouseReleased", again.at[0] + 25 * pxa, again.at[1])
    await settle()
    check(seen === "4 × 2 células · 168 × 84 mm" && (await width()) === 3 && (await builds()) === b1 && (await readout()) === null, "resize (base): Escape cancels the drag (no edit, no build)", `${seen}, ${await width()}, ${(await builds()) - b1} builds`)
  }

  await evaluate("__s.mode('Cortes')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  check((await pressed("Cortes")) === "true" && (await rowCursors()).has("pointer"), "resize (base): back in Cortes, a free line takes a cut again")

  // 257 > 256 cells: no usable handle from above; hint points to Desfazer or the panel.
  await evaluate("__s.autoSplit(true)")
  await evaluate("__s.num('Largura', 7)")
  await settle()
  check(/^2 sub-placas/.test(await pieces()), "resize (base): a 7 × 2 plate on a 260 mm bed splits in 2", await pieces())
  // Past the history's 1 s merge window, so 257 is its own undo step.
  await sleep(1100)
  await evaluate("__s.num('Largura', 257)")
  await settle()
  await evaluate("__s.mode('Redimensionar')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  const noHandle = /Nenhuma alça visível nesta vista · use Desfazer ou o painel/.test(await evaluate("__s.text()"))
  check(noHandle && (await findHandle()) === null, "resize (base): 257 × 2 from above, no handle usable, the hint points to Desfazer or the panel")
  await shot("12d-base-resize-no-handle")
  await evaluate("__s.click('Desfazer')")
  await settle()
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  const restored = { width: await width(), hint: /Arraste uma alça: as células entram ou saem/.test(await evaluate("__s.text()")), handle: !!(await findHandle()) }
  check(restored.width === 7 && restored.hint && restored.handle, "resize (base): one undo brings 7 cells, the handles and the hint back", JSON.stringify(restored))
  await evaluate("__s.mode('Cortes')")
  await evaluate("__s.autoSplit(false)")
  await settle()
}

async function paint() {
  const mouse = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons: buttons ?? (type === "mousePressed" ? 1 : 0), clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const touch = (type, x, y) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] }, page)
  const key = (k, code, vk) => send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk }, page).then(() => send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }, page))
  const cursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  }
  await evaluate(`(() => {
    if (window.__rb !== undefined) return
    window.__rb = new Set()
    window.__rbMessages = 0
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m && m.type === "build") {
        window.__rb.add(m.revision ?? "m" + m.id)
        window.__rbMessages++
      }
      return post.call(this, m, ...rest)
    }
  })()`)
  const builds = () => evaluate("window.__rb.size")
  const pressed = (text) => evaluate(`[...document.querySelectorAll('[role=group][aria-label="Modo do 3D"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)})?.getAttribute('aria-pressed') ?? null`)
  const disabled = (text) => evaluate(`[...document.querySelectorAll('[role=group][aria-label="Modo do 3D"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)})?.disabled ?? null`)
  /** Back row first, e.g. "1110/1111/1111". */
  const mask = () => evaluate("[...document.querySelectorAll('[role=grid][aria-label^=\"Células da base\"]')].map((g) => { const c = [...g.querySelectorAll('[role=gridcell]')]; const w = Number(getComputedStyle(g).gridTemplateColumns.split(' ').length); const rows = []; for (let i = 0; i < c.length; i += w) rows.push(c.slice(i, i + w).map((b) => b.getAttribute('aria-pressed') === 'true' ? '1' : '0').join('')); return rows.join('/') })[0] ?? ''")
  const tint = () => evaluate("(() => { const d = document.querySelector('canvas').dataset; return d.paintRemove === undefined ? null : d.paintAdd + '+/' + d.paintRemove + '-' })()")
  const canvasShot = async () => (await send("Page.captureScreenshot", { format: "png" }, page)).data
  const invalid = () => evaluate("/Parâmetros inválidos: mostrando a última peça válida/.test(__s.text())")
  /** OrbitControls' damping goes on for many SwiftShader frames after an orbit. */
  const still = async () => {
    let last = await canvasShot()
    for (let i = 0; i < 60; i++) {
      await sleep(300)
      const next = await canvasShot()
      if (next === last) return
      last = next
    }
  }
  await evaluate("__s.tab('Base')")
  await settle()
  await evaluate(`(() => { const t = document.querySelector('[data-slot="cell-mask-toggle"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.bed(260)")
  await evaluate("__s.num('Largura', 4); __s.num('Profundidade', 3)")
  await settle()
  check((await mask()) === "1111/1111/1111", "paint (base): a full 4 × 3 plate", await mask())
  await evaluate("__s.mode('Células')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  check((await pressed("Células")) === "true" && (await pressed("Cortes")) === "false" && (await pressed("Redimensionar")) === "false", "paint (base): 'Células' is the third mode, exclusive")
  check((await evaluate("__s.text()")).includes("Clique ou arraste para desligar (−) ou ligar (+) · Esc fecha"), "paint (base): the mode's hint (as in openGrid)")
  // Crosshair along the centre row (168 mm) and column (126 mm).
  const [cx, cy, left, top, w, h] = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.left, r.top, r.width, r.height] })()")
  const edge = async (dx, dy) => {
    let last = null
    for (let t = 0; t < 600; t += 2) {
      const x = cx + dx * t
      const y = cy + dy * t
      if (x < left + 2 || x > left + w - 2 || y < top + 2 || y > top + h - 2) break
      if ((await cursorAt(x, y)) === "crosshair") last = t
      else if (last !== null) break
    }
    return last
  }
  const right = await edge(1, 0)
  const up = await edge(0, -1)
  check(right !== null && up !== null, "paint (base): the cells answer with the crosshair from above", `${right} ${up}`)
  if (right === null || up === null) return
  const kx = right / 84
  const ky = up / 63
  /** Plate x −84…84, y −63…63. */
  const cell = (ix, iy) => [cx + (-63 + 42 * ix) * kx, cy - (-42 + 42 * iy) * ky]
  // 10 mm past the right edge.
  check((await cursorAt(cx + 94 * kx, cy)) !== "crosshair", "paint (base): no cell answers past the envelope")
  await shot("13-base-paint-mode")

  const stroke = async (from, to, steps = 6, during) => {
    const a = cell(...from)
    const b = cell(...to)
    await mouse("mouseMoved", ...a)
    await mouse("mousePressed", ...a)
    for (let i = 1; i <= steps; i++) await mouse("mouseMoved", a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps, 1)
    await sleep(120)
    const seen = during ? await during() : null
    await mouse("mouseReleased", ...b)
    return seen
  }
  const b0 = await builds()
  const m0 = await evaluate("window.__rbMessages")
  const mid = await stroke([3, 2], [2, 2], 6, async () => ({ tint: await tint(), mask: await mask(), builds: (await builds()) - b0, messages: (await evaluate("window.__rbMessages")) - m0 }))
  check(mid.tint === "0+/2-" && mid.mask === "1111/1111/1111" && mid.builds === 0 && mid.messages === 0, "paint (base): during the stroke, a local draft only (two cells tinted, no edit, no worker message)", JSON.stringify(mid))
  await shot("13b-base-paint-stroke")
  await settle()
  check((await mask()) === "1100/1111/1111" && (await builds()) - b0 === 1, "paint (base): the release removes the notch, the panel follows, one preview request", `${await mask()} ${(await builds()) - b0}`)
  check((await tint()) === "0+/0-", "paint (base): the tint goes when the new mesh arrives", await tint())
  // A press on an off cell turns cells on.
  const b1 = await builds()
  await stroke([2, 2], [3, 2])
  await settle()
  check((await mask()) === "1111/1111/1111" && (await builds()) - b1 === 1, "paint (base): the next stroke restores the notch (brush: the first cell's opposite)", await mask())
  await evaluate("__s.click('Desfazer')")
  await settle()
  check((await mask()) === "1100/1111/1111", "paint (base): one undo per stroke (back to the notch, not the full plate)", await mask())
  await evaluate("__s.click('Desfazer')")
  await settle()
  check((await mask()) === "1111/1111/1111", "paint (base): a second undo removes the first stroke", await mask())

  // CDP sends no pointermove between press and release: the release must be sampled too.
  const bRel = await builds()
  await mouse("mouseMoved", ...cell(0, 0))
  await mouse("mousePressed", ...cell(0, 0))
  await mouse("mouseReleased", ...cell(3, 0))
  await settle()
  check((await mask()) === "1111/1111/0000" && (await builds()) - bRel === 1, "paint (base): a press released on the fourth cell with no move between paints the row to the release", await mask())
  await evaluate("__s.click('Desfazer')")
  await settle()
  check((await mask()) === "1111/1111/1111", "paint (base): its undo restores the row", await mask())

  // The second column off leaves the first apart: the preview still builds (as in openGrid), only the export is blocked.
  const detached = () => evaluate("document.querySelector('canvas').dataset.paintDetached ?? null")
  const alerts = () => evaluate("document.querySelectorAll('[data-paint-alert]').length")
  const b2 = await builds()
  await stroke([1, 0], [1, 2])
  await settle()
  const islands = {
    mask: await mask(),
    invalid: await invalid(),
    tint: await tint(),
    builds: (await builds()) - b2,
    detached: await detached(),
    alerts: await alerts(),
    pill: /Base dividida em 2 partes\. Ligue as partes pelos lados para exportar\./.test(await evaluate("__s.text()")),
    exportDisabled: await evaluate("__s.button('Exportar 3MF').disabled"),
    setDisabled: await evaluate("__s.button('Adicionar cópia ao conjunto').disabled"),
  }
  check(
    islands.mask === "1011/1011/1011" && !islands.invalid && islands.tint === "0+/0-" && islands.builds === 1 && islands.detached === "3" && islands.alerts === 1 && islands.pill && islands.exportDisabled && islands.setDisabled,
    "paint (base): islands build live (no frozen mesh, no tint left), the loose column gets one alert, export and set blocked",
    JSON.stringify(islands)
  )
  await shot("13c-base-paint-islands")
  check((await cursorAt(...cell(1, 1))) === "crosshair", "paint (base): painting stays available on the islands")
  // Esc leaves the mode; the alert stays on screen, passive (no crosshair).
  await key("Escape", "Escape", 27)
  await sleep(150)
  const passive = { cells: await pressed("Células"), alerts: await alerts(), cursor: await cursorAt(...cell(0, 1)) }
  check(passive.cells === "false" && passive.alerts === 1 && passive.cursor !== "crosshair", "paint (base): Esc leaves 'Células'; the island alert stays, passive", JSON.stringify(passive))
  await evaluate("__s.mode('Células')")
  await sleep(300)
  await stroke([1, 1], [1, 1], 1)
  await settle()
  const repaired = { mask: await mask(), invalid: await invalid(), builds: (await builds()) - b2, detached: await detached(), alerts: await alerts() }
  check(repaired.mask === "1011/1111/1011" && !repaired.invalid && repaired.builds === 2 && repaired.detached === "0" && repaired.alerts === 0, "paint (base): one more stroke joins it (one build, the alert goes)", JSON.stringify(repaired))
  check((await tint()) === "0+/0-", "paint (base): the repaired mesh arrives and the tint goes", await tint())
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.click('Desfazer')")
  await settle()

  // A resize to islands builds the new grid too (lines −63 | −21 | 21 | 63); 10 mm right of centre is its middle column.
  await stroke([1, 0], [1, 2])
  await settle()
  const bReq = await builds()
  await evaluate("__s.num('Largura', 3)")
  await settle()
  const resized = { mask: await mask(), invalid: await invalid(), builds: (await builds()) - bReq, detached: await detached(), tint: await tint() }
  check(resized.mask === "101/101/101" && !resized.invalid && resized.builds === 1 && resized.detached === "3" && resized.tint === "0+/0-", "paint (base): a resize into islands builds the new grid (no stale mesh, no 'Pedido')", JSON.stringify(resized))
  await shot("13e-base-paint-resized-islands")
  // The new grid's middle column spans x −21…21.
  check((await cursorAt(cx + 10 * kx, cy)) === "crosshair" && (await cursorAt(cx + 75 * kx, cy)) !== "crosshair", "paint (base): the pointer picks the new grid (x 10 in, x 75 past its 63 mm edge)")
  await stroke([73 / 42, 1], [73 / 42, 1], 1)
  await settle()
  const afterReq = { mask: await mask(), invalid: await invalid(), detached: await detached(), builds: (await builds()) - bReq }
  check(afterReq.mask === "101/111/101" && !afterReq.invalid && afterReq.builds === 2 && afterReq.detached === "0", "paint (base): the press joins the middle column, one more build", JSON.stringify(afterReq))
  await evaluate("__s.num('Largura', 4)")
  await settle()
  await evaluate("__s.click('Tudo')")
  await settle()
  check((await mask()) === "1111/1111/1111", "paint (base): back to the full 4 × 3", await mask())

  // Every cell off: no mesh at all (not the last valid one), the empty grid and a hint, as in openGrid.
  await evaluate("__s.click('Inverter')")
  await settle()
  const empty = {
    mask: await mask(),
    invalid: await invalid(),
    stats: await evaluate("Boolean(document.querySelector('[data-preview-stats]'))"),
    pill: (await evaluate("__s.text()")).includes("Nenhuma célula ligada — clique na grade para ligar."),
  }
  check(empty.mask === "0000/0000/0000" && !empty.invalid && !empty.stats && empty.pill, "paint (base): an empty plate clears the 3D and says how to turn cells on", JSON.stringify(empty))
  await shot("13f-base-paint-empty")
  // The empty grid still takes a click.
  await evaluate(`(() => { const t = document.querySelector('[data-slot="cell-mask-toggle"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  const back = { cells: await pressed("Células"), cursor: await cursorAt(...cell(0, 0)) }
  await stroke([0, 0], [0, 0], 1)
  await settle()
  back.mask = await mask()
  check(back.cells === "true" && back.cursor === "crosshair" && back.mask === "0000/0000/1000", "paint (base): the empty grid still answers and a click turns a cell on", JSON.stringify(back))
  await evaluate("__s.click('Desfazer')")
  await settle()
  await evaluate("__s.click('Inverter')")
  await settle()
  check((await mask()) === "1111/1111/1111", "paint (base): inverting again brings the plate back", await mask())
  // The restored mesh refits the camera: back to the top view the rest assumes.
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)

  const b3 = await builds()
  const esc = await stroke([0, 0], [3, 0], 6, async () => {
    const t = await tint()
    await key("Escape", "Escape", 27)
    await sleep(100)
    return t
  })
  await settle()
  check(esc === "0+/4-" && (await mask()) === "1111/1111/1111" && (await builds()) === b3 && (await tint()) === "0+/0-", "paint (base): Escape cancels the stroke (no edit, no build)", `${esc} ${await mask()}`)

  // Chromium dispatches lostpointercapture just before the next pointer event (here the release), so the draft is still drawn until then.
  const lost = await stroke([0, 0], [3, 0], 6, async () => {
    const held = await evaluate("document.querySelector('canvas').hasPointerCapture(1)")
    await evaluate("document.querySelector('canvas').releasePointerCapture(1)")
    return { held }
  })
  await settle()
  const afterLost = { ...lost, mask: await mask(), builds: (await builds()) - b3, captured: await evaluate("document.querySelector('canvas').hasPointerCapture(1)") }
  check(afterLost.held && (await tint()) === "0+/0-" && afterLost.mask === "1111/1111/1111" && afterLost.builds === 0 && !afterLost.captured, "paint (base): the stroke holds the pointer capture, and losing it reverts the stroke", JSON.stringify(afterLost))

  // 2 mm inside the right edge, a wheel zoom out (no pointer move) must drop the crosshair at the next frame.
  const nearEdge = [cx + 82 * kx, cy]
  const hoverBefore = await cursorAt(...nearEdge)
  for (let i = 0; i < 4; i++) await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: nearEdge[0], y: nearEdge[1], deltaX: 0, deltaY: 120 }, page)
  await sleep(500)
  const hoverAfter = await evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  check(hoverBefore === "crosshair" && hoverAfter !== "crosshair", "paint (base): a wheel zoom under a still pointer picks the hover again (off the plate now)", `${hoverBefore} → ${hoverAfter}`)

  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  const before = await canvasShot()
  // No toolbar there, so the drag runs right across the whole plate.
  const start = [cx - 110 * kx, cy + 21 * ky]
  check((await evaluate(`document.elementFromPoint(${start[0]}, ${start[1]}) === document.querySelector('canvas')`)) && (await cursorAt(...start)) !== "crosshair", "paint (base): the orbit starts on empty canvas")
  await mouse("mouseMoved", ...start)
  await mouse("mousePressed", ...start)
  for (let i = 1; i <= 10; i++) await mouse("mouseMoved", start[0] + 22 * kx * i, start[1] + 2 * ky * i, 1)
  await mouse("mouseReleased", start[0] + 220 * kx, start[1] + 20 * ky)
  await mouse("mouseMoved", start[0], start[1])
  await sleep(400)
  check((await canvasShot()) !== before && (await mask()) === "1111/1111/1111" && (await builds()) === b3, "paint (base): an empty-space drag across the plate orbits and paints nothing")

  await still()
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 }, page)
  const t0 = cell(0, 0)
  await touch("touchStart", ...t0)
  await touch("touchMove", t0[0] + 2, t0[1])
  await touch("touchEnd")
  await settle()
  check((await mask()) === "1111/1111/0111", "paint (base): a touch on a cell takes it (same ownership as the mouse)", await mask())
  const tb = await canvasShot()
  await touch("touchStart", ...start)
  for (let i = 1; i <= 10; i++) await touch("touchMove", start[0] + 22 * kx * i, start[1] + 2 * ky * i)
  await touch("touchEnd")
  await sleep(400)
  check((await canvasShot()) !== tb && (await mask()) === "1111/1111/0111", "paint (base): a touch drag from empty space orbits across the plate", await mask())
  await send("Emulation.setTouchEmulationEnabled", { enabled: false }, page)
  await evaluate("__s.click('Desfazer')")
  await settle()

  await still()
  await evaluate("__s.click('Plano de corte')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  const keptLeft = (await cursorAt(...cell(0, 1))) === "crosshair"
  const keptRight = (await cursorAt(...cell(3, 1))) === "crosshair"
  check(keptLeft !== keptRight, "paint (base): with the section on, only the kept half answers", `${keptLeft} ${keptRight}`)
  const cut = keptLeft ? [3, 1] : [0, 1]
  const keep = keptLeft ? [0, 1] : [3, 1]
  const b4 = await builds()
  await stroke(cut, cut, 1)
  await settle()
  check((await mask()) === "1111/1111/1111" && (await builds()) === b4, "paint (base): a press on the removed side paints nothing", await mask())
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  await stroke(keep, keep, 1)
  await settle()
  check((await mask()) === (keptLeft ? "1111/0111/1111" : "1111/1110/1111"), "paint (base): a press on the kept side paints", await mask())
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.click('Plano de corte')")
  await settle()

  // 320 px: no horizontal page scroll.
  await evaluate("__s.mode('Células')")
  await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: false }, page)
  await sleep(600)
  const narrow = await evaluate(`(() => {
    const hint = [...document.querySelectorAll("p")].find((p) => p.textContent === "Clique ou arraste para desligar (−) ou ligar (+) · Esc fecha")
    const group = document.querySelector('[role=group][aria-label="Modo do 3D"]')
    const r = (el) => el?.getBoundingClientRect()
    return { scroll: document.documentElement.scrollWidth, hint: r(hint) && [Math.round(r(hint).left), Math.round(r(hint).right), Math.round(r(hint).height)], group: r(group) && [Math.round(r(group).left), Math.round(r(group).right)] }
  })()`)
  // elementFromPoint checks that the pointer reaches the canvas, not a control.
  await evaluate("__s.click('Vista de cima')")
  await sleep(700)
  const [ncx, ncy, nleft, ntop, nw, nh] = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.left, r.top, r.width, r.height] })()")
  const nedge = async (dx, dy) => {
    let last = null
    for (let t = 0; t < 400; t += 1) {
      const x = ncx + dx * t
      const y = ncy + dy * t
      if (x < nleft + 1 || x > nleft + nw - 1 || y < ntop + 1 || y > ntop + nh - 1) break
      if ((await cursorAt(x, y)) === "crosshair") last = t
      else if (last !== null) break
    }
    return last
  }
  const nright = await nedge(1, 0)
  const ndown = await nedge(0, 1)
  const reach = nright === null || ndown === null ? null : await evaluate(`(() => {
    const canvas = document.querySelector('canvas')
    const hint = [...document.querySelectorAll("p")].find((p) => p.textContent === "Clique ou arraste para desligar (−) ou ligar (+) · Esc fecha")
    const group = document.querySelector('[role=group][aria-label="Modo do 3D"]')
    const rows = []
    const covers = new Set()
    const ys = []
    for (let iy = 2; iy >= 0; iy--) {
      let row = ""
      const y = ${ncy} - (-42 + 42 * iy) * ${ndown / 63}
      ys.push(Math.round(y))
      for (let ix = 0; ix < 4; ix++) {
        const x = ${ncx} + (-63 + 42 * ix) * ${nright / 84}
        const el = document.elementFromPoint(x, y)
        row += el === canvas ? "1" : "0"
        // What covers a cell: the toolbar (the modes' row of buttons) or the hint under it.
        if (el !== canvas) covers.add(hint?.contains(el) ? "hint" : group?.parentElement?.contains(el) ? "toolbar" : el?.tagName ?? "none")
      }
      rows.push(row)
    }
    const r = (el) => el && [Math.round(el.getBoundingClientRect().top), Math.round(el.getBoundingClientRect().bottom)]
    return { rows: rows.join("/"), covers: [...covers].sort().join(), ys, hint: r(hint), toolbar: r(group?.parentElement) }
  })()`)
  await shot("13d-base-paint-320")
  await evaluate("document.querySelector('[data-preview-stats]').click()")
  await sleep(350)
  check(await evaluate(`(() => {
    const scene = document.querySelector("canvas").getBoundingClientRect()
    const panel = document.querySelector('[aria-label="Tempos da prévia"]')
    return panel.getBoundingClientRect().right < scene.right - 44 &&
      [...panel.querySelectorAll('dt')].every(label => label.scrollWidth <= label.clientWidth)
  })()`), "paint (base): the open timings show every label and leave the axes reachable at 320 px")
  await evaluate("document.querySelector('[data-preview-stats]').click()")
  await evaluate("__s.num('Profundidade', 6)")
  await settle()
  for (const [width, height] of [[768, 560], [390, 640]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, page)
    await sleep(500)
    await evaluate("__s.click('Vista de cima')")
    await sleep(700)
    const centres = await evaluate(`(() => {
      const canvas = document.querySelector('canvas')
      const rect = canvas.getBoundingClientRect()
      const pitch = Math.min(rect.width / 4, rect.height / 6) / 1.25
      return Array.from({ length: 24 }, (_, index) => {
        const x = rect.left + rect.width / 2 + (index % 4 - 1.5) * pitch
        const y = rect.top + rect.height / 2 + (Math.floor(index / 4) - 2.5) * pitch
        return { x, y, free: document.elementFromPoint(x, y) === canvas }
      })
    })()`)
    check(centres.every(point => point.free), `paint (base): all 24 centres reachable at ${width} × ${height}`, JSON.stringify(centres.filter(point => !point.free)))
    const { x, y } = centres[width === 768 ? 0 : 21]
    await mouse("mouseMoved", x, y)
    await mouse("mousePressed", x, y)
    await mouse("mouseReleased", x, y)
    await settle()
    const painted = await mask()
    check(painted === (width === 768 ? "0111/1111/1111/1111/1111/1111" : "1111/1111/1111/1111/1111/1011"), `paint (base): pointer toggles the target at ${width} px`, painted)
    await evaluate("__s.click('Desfazer')")
    await settle()
  }
  await send("Emulation.clearDeviceMetricsOverride", {}, page)
  await sleep(400)
  check(narrow.scroll <= 320 && narrow.hint && narrow.hint[0] >= 0 && narrow.hint[1] <= 320 && narrow.group && narrow.group[1] <= 320, "paint (base): at 320 px the modes and the hint fit (no horizontal scroll)", JSON.stringify(narrow))
  check(reach?.rows === "1111/1111/1111" && reach.covers === "", "paint (base): at 320 px in 'Vista de cima', all twelve cell centres are reachable, including the back row", JSON.stringify({ reach, nright, ndown, canvas: [nleft, ntop, nw, nh] }))
  await evaluate("__s.mode('Cortes')")
  await settle()
}

try {
  await evaluate("__s.settle(600)")
  if (args["sizing-only"]) {
    await sizing()
  } else if (args["perf-only"]) {
    await perf()
  } else if (args["section-only"]) {
    await section()
  } else if (args["resize-only"]) {
    await resize()
  } else if (args["paint-only"]) {
    await paint()
  } else {
    await sizing()
    {
      const modeState = () => evaluate(`[...document.querySelectorAll('[role=group][aria-label="Modo do 3D"] button')].map((b) => b.textContent.trim() + ":" + b.getAttribute('aria-pressed')).join(",")`)
      const opened = await modeState()
      await evaluate("__s.mode('Células')")
      const on = await modeState()
      await evaluate("__s.click('Células')")
      const toggled = await modeState()
      await evaluate("__s.mode('Redimensionar')")
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, page)
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, page)
      const escaped = await modeState()
      const none = "Cortes:false,Redimensionar:false,Células:false"
      check(
        opened === none && on === "Cortes:false,Redimensionar:false,Células:true" && toggled === none && escaped === none,
        "modes (base): a clean preview by default; clicking the active mode or Esc returns to it (as in openGrid)",
        JSON.stringify({ opened, on, toggled, escaped })
      )
    }
    await evaluate("__s.num('Largura', 7); __s.num('Profundidade', 7)")
    await settle()
    await evaluate("__s.autoSplit(false)")
    await settle()
    const overflow = () => evaluate(`document.querySelector('header button[data-bed-overflow="true"]')?.getAttribute('aria-label') ?? ""`)
    check((await overflow()) === "Mesa 260 × 260 mm — peça maior que a mesa", "whole 7 × 7: the header's Mesa button turns amber", await overflow())
    const sidebarBed = await evaluate("(() => { const a = document.querySelector('aside'); return { text: /não cabe na mesa/.test(a.innerText), repair: [...a.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Dividir automaticamente') } })()")
    check((await evaluate("__s.bedNote()")) === "" && !sidebarBed.text && !sidebarBed.repair, "whole 7 × 7: no bed warning or repair button in the sidebar (as in openGrid)", JSON.stringify(sidebarBed))
    check((await evaluate("__s.summary()")) === "", "a warning does not block (no summary error)")
    check(!(await evaluate("__s.button('Exportar 3MF').disabled")), "the plain 3MF stays enabled")
    check(!!(await evaluate("Boolean(__s.label('Dividir automaticamente'))")), "the 'Dividir automaticamente' switch is offered")
    await shot("1-bed-whole-plate")
    await evaluate("__s.autoSplit(true)")
    await settle()
    check((await overflow()) === "" && (await evaluate("__s.isAutoSplit()")) === true, "splitting automatically clears the amber Mesa button")
    await evaluate("__s.click('Desfazer')")
    await settle()
    check((await overflow()) !== "" && (await evaluate("__s.isAutoSplit()")) === false, "one undo brings the whole plate back")
    await evaluate("__s.click('Refazer')")
    await settle()
    check((await overflow()) === "", "redo splits again")

    // Clicking a free grid line in 3D Cortes freezes auto cuts into manual mode.
    await evaluate("__s.mode('Cortes')")
    await evaluate("__s.click('Vista de cima')")
    await sleep(600)
    {
      const r = await evaluate("(() => { const c = document.querySelector('canvas').getBoundingClientRect(); return [c.left, c.top, c.width, c.height] })()")
      const m = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
      let hit = null
      for (let x = r[0] + 40; x < r[0] + r[2] - 40 && !hit; x += 2) {
        await m("mouseMoved", x, r[1] + r[3] / 2 + 30)
        if ((await evaluate("document.querySelector('canvas').style.cursor")) === "pointer") hit = [x, r[1] + r[3] / 2 + 30]
      }
      if (hit) {
        await m("mousePressed", ...hit)
        await m("mouseReleased", ...hit)
        await settle()
      }
    }
    await evaluate("__s.bed(100)")
    await settle()
    check(/^Mesa 100 × 260 mm — peça maior que a mesa$/.test(await overflow()) && (await evaluate("__s.bedNote()")) === "", "manual pieces on a 100 mm bed: amber Mesa button, no sidebar banner", await overflow())
    await evaluate("__s.press(__s.button('Outros formatos'))")
    await waitFor("document.querySelectorAll('[role=menuitem]').length > 0")
    const item = await evaluate("(() => { const i = [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.startsWith('Um 3MF por mesa')); return i ? { disabled: i.getAttribute('aria-disabled') ?? i.getAttribute('data-disabled') } : null })()")
    check(!!item && (item.disabled === "true" || item.disabled === ""), "the 'Um 3MF por mesa' item is disabled", JSON.stringify(item))
    await shot("2-bed-zip-blocked")
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, page)
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, page)
    await waitFor("document.querySelectorAll('[role=menuitem]').length === 0")
    // The plain 3MF still downloads with pieces past the bed.
    const exportBox = await evaluate(`(() => {
      const b = __s.button('Exportar 3MF')
      b.scrollIntoView({ block: 'center' })
      const r = b.getBoundingClientRect()
      return { disabled: b.disabled, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }
    })()`)
    cdpDownloads.clear()
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: exportBox.cx, y: exportBox.cy, button: "left", clickCount: 1 }, page)
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: exportBox.cx, y: exportBox.cy, button: "left", clickCount: 1 }, page)
    const dlDeadline = Date.now() + 30000
    let completedDownload = null
    while (Date.now() < dlDeadline) {
      completedDownload = [...cdpDownloads.values()].find((d) => d.state === "completed" && /\.3mf$/i.test(d.suggestedFilename ?? ""))
      if (completedDownload) break
      await sleep(50)
    }
    const dlPath = completedDownload?.filePath
    const dlExists = !!dlPath && existsSync(dlPath)
    const dlSize = dlExists ? statSync(dlPath).size : 0
    const dlHead = dlExists && dlSize >= 4 ? readFileSync(dlPath).subarray(0, 4) : null
    const isZipHeader = !!dlHead && dlHead[0] === 0x50 && dlHead[1] === 0x4b && dlHead[2] === 0x03 && dlHead[3] === 0x04
    check(
      !exportBox.disabled && !!completedDownload && dlExists && dlSize > 0 && isZipHeader,
      "'Exportar 3MF' completes a real Chromium 3MF download with pieces past the bed",
      JSON.stringify({ disabled: exportBox.disabled, filename: completedDownload?.suggestedFilename, state: completedDownload?.state, size: dlSize, headerHex: dlHead?.toString("hex") ?? "" })
    )
    await send("Emulation.clearDeviceMetricsOverride", {}, page)
    await waitFor(`document.querySelector('header button[aria-label^="Mesa "]')?.textContent?.includes("100")`)
    await evaluate("__s.bed(260)")
    await evaluate("__s.autoSplit(true)")
    await settle()

    await evaluate("__s.num('Largura', 3); __s.num('Profundidade', 2)")
    await evaluate("__s.radio('Tipo de base', 'Weighted (com piso)')")
    await settle()
    await evaluate("__s.toggle('Furos de ímã (Ø6,5)')")
    await settle()
    await evaluate("__s.toggle('Chanfro de entrada')")
    await settle()
    await evaluate("__s.num('Prof. do bolso do peso', 6.2)")
    await waitFor("/abre a parede/.test(__s.summary())")
    const seat = await evaluate("__s.summary()")
    check(/O bolso do peso abre a parede de 24 furos de ímã\./.test(seat), "the pocket opening the seats is an error in the summary", seat)
    await openIssues()
    await evaluate("[...document.querySelectorAll('[aria-label=\"Problemas da peça\"] button')].find((b) => /abre a parede/.test(b.textContent)).click()")
    await waitFor("document.activeElement?.id === 'campo-baseplate-weightPocketDepth'")
    const active = await evaluate("({ id: document.activeElement?.id, invalid: document.activeElement?.getAttribute('aria-invalid') })")
    check(active.id === "campo-baseplate-weightPocketDepth" && active.invalid === "true", "the summary focuses the pocket depth, aria-invalid", JSON.stringify(active))
    await openIssues()
    const repairs = await evaluate("[...document.querySelectorAll('[data-slot=popover-content] button')].map((b) => b.textContent.trim()).filter((t) => t.startsWith('Usar') || t.startsWith('Desligar'))")
    check(repairs.length > 0, "a weighted pocket repair is reachable from the issue list", repairs.join(" · "))
    await shot("3-weighted-seat-opens")
    await evaluate(`__s.click(${JSON.stringify(repairs[0])})`)
    await settle()
    check((await evaluate("__s.summary()")) === "", `'${repairs[0]}' clears it`)
    await evaluate("__s.click('Desfazer')")
    await settle()
    check(/abre a parede/.test(await evaluate("__s.summary()")), "undo brings the error back")
    await evaluate("__s.click('Refazer')")
    await settle()
    check((await evaluate("__s.summary()")) === "", "redo applies the repair again")

    // Depth 6.3, chamfer 6.2.
    await evaluate("__s.num('Prof. do bolso do peso', 0.5)")
    await evaluate("__s.num('Prof. do ímã', 6.3)")
    await settle()
    await evaluate("__s.num('Chanfro (a mais no raio)', 6.2)")
    await waitFor("/atravessa a lateral/.test(__s.summary())")
    const side = await evaluate("__s.summary()")
    check(/O chanfro do ímã atravessa a lateral da base na célula \[1, 1\] e em mais 5 células\./.test(side), "the chamfer through the side, by cell", side)
    await evaluate("document.getElementById('campo-baseplate-magnetChamfer').scrollIntoView({ block: 'center' })")
    await shot("4-weighted-chamfer-side")
    await openIssues()
    await evaluate("__s.click('Usar chanfro do ímã de 1,85 mm')")
    await settle()
    check(!/chanfro/.test(await evaluate("__s.summary()")), "'Usar chanfro do ímã de 1,85 mm' clears it")

    await evaluate("__s.tab('Tampa')")
    await settle()
    await evaluate("__s.radio('Subdivisão do pé', '½')")
    await settle()
    await evaluate("__s.num('Largura', 0.5)")
    await settle()
    let text = await evaluate("__s.text()")
    check(/Furos de ímã exigem pelo menos uma célula inteira\./.test(text) && !/Prof\. do ímã/.test(text), "lid ½ × 1: magnets need a whole cell, the depth folds away")
    await shot("5-lid-magnets-whole-cell")
    await evaluate("__s.num('Largura', 1)")
    await evaluate("__s.radio('Topo da tampa', 'Plano')")
    await settle()
    text = await evaluate("__s.text()")
    check(/Inativo com topo plano/.test(text) && /Voltar a Receptor/.test(text), "flat top: magnets inactive, the way back offered")
    await shot("6-lid-flat-top")
    await evaluate("__s.click('Voltar a Receptor')")
    await settle()
    check((await evaluate("__s.selected('Topo da tampa')")) === "Receptor (empilha)", "'Voltar a Receptor' restores the receiver")
    const solidFeet = await evaluate("__s.stats()")
    await evaluate("__s.radio('Tipo de pé', 'Econômico')")
    await settle()
    text = await evaluate("__s.text()")
    check((await evaluate("__s.stats()")) !== solidFeet && /rebaixo de 3 mm de profundidade/.test(text) && (await evaluate("__s.summary()")) === "", "the lid takes recessed feet with a new preview")

    // A tap: a click with no hover before it, after the view moved.
    await evaluate("__s.tab('Base')")
    await settle()
    await evaluate("__s.num('Largura', 6); __s.num('Profundidade', 4)")
    await evaluate("__s.autoSplit(false)")
    await settle()
    await evaluate("__s.mode('Cortes')")
    await evaluate("__s.click('Vista de cima')")
    await sleep(600)
    const pieces = () => evaluate("(__s.text().match(/\\d+ sub-placas/) ?? ['1 peça'])[0]")
    const before5b = await pieces()
    const r5 = await evaluate("(() => { const c = document.querySelector('canvas').getBoundingClientRect(); return [c.left, c.top, c.width, c.height] })()")
    const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
    let line = null
    for (let x = r5[0] + 40; x < r5[0] + r5[2] - 40 && !line; x += 2) {
      await mouse("mouseMoved", x, r5[1] + r5[3] / 2)
      if ((await evaluate("document.querySelector('canvas').style.cursor")) === "pointer") line = [x, r5[1] + r5[3] / 2]
    }
    check(!!line && before5b === "1 peça", "a free grid line found by hovering, one piece", `${JSON.stringify(line)} ${before5b}`)
    if (line) {
      await mouse("mouseMoved", line[0], r5[1] + 5)
      await sleep(200)
      await mouse("mousePressed", ...line)
      await mouse("mouseReleased", ...line)
      await settle()
      check(/^2 sub-placas/.test(await pieces()), "a click on the line with no hover before it adds the cut", await pieces())
      await shot("5b-cut-by-click")
    }
    await evaluate("__s.autoSplit(false)")
    await settle()

    await section()

    await resize()

    await paint()

    await perf()
    await shot("7-frame-10x8-clips")
  }
} catch (e) {
  errors.push(String(e))
  console.log("FAIL", e)
  await shot("error").catch(() => {})
} finally {
  ws.close()
  const exited = new Promise((r) => chrome.once("exit", r))
  chrome.kill()
  await Promise.race([exited, sleep(5000)])
  server.close()
  rmSync(userDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
console.log(errors.length ? `\n${errors.length} check(s) failed` : "\nall checks passed")
process.exit(errors.length ? 1 : 0)
