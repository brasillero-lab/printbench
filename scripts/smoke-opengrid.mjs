#!/usr/bin/env node
// Drives /opengrid/placa/ in the production build in headless Chromium over CDP: preview, timing readout, a size edit, 3MF export, the snap and the fit-test kit.
//   TMPDIR=/var/tmp node scripts/smoke-opengrid.mjs [--no-build] [--shots <dir>]
import { checkPreviewControls } from "./check-preview-controls.mjs"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { serveApp } from "./app-server.mjs"
import { holdRequests } from "./hold-requests.mjs"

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
const url = `${server.origin}/opengrid/placa/`

const userDir = mkdtempSync(join(tmpdir(), "pb-smoke-opengrid-"))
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
    "--window-size=1400,850",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDir}`,
    "about:blank",
  ],
  { stdio: "ignore" }
)
const cleanup = () => {
  for (const stop of [() => chrome.kill(), () => server.close(), () => rmSync(userDir, { recursive: true, force: true })]) {
    try {
      stop()
    } catch {}
  }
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
await new Promise((ok, fail) => {
  ws.addEventListener("open", ok)
  ws.addEventListener("error", fail)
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
    downloads.set(m.params.guid, d)
  }
  if (m.id !== undefined && pending.has(m.id)) {
    const { ok, fail, timer } = pending.get(m.id)
    clearTimeout(timer)
    pending.delete(m.id)
    if (m.error) fail(new Error(`${m.error.message} ${m.error.data ?? ""}`))
    else ok(m.result)
  }
})

const send = (method, params = {}, sessionId, timeoutMs = 30000) =>
  new Promise((ok, fail) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      fail(new Error(`CDP timeout after ${timeoutMs}ms: ${method}`))
    }, timeoutMs)
    pending.set(id, { ok, fail, timer })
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
const shot = async (name) => {
  if (!shots) return
  const { data } = await send("Page.captureScreenshot", { format: "png" }, page)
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

await send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: downloadDir, eventsEnabled: true })
await send("Runtime.enable", {}, page)
await send("Page.enable", {}, page)
await send("Page.navigate", { url }, page)

await waitFor("document.querySelector('canvas') ? 1 : 0")
await evaluate(`window.__s = {
  // The readout's trace id changes with every measured edit.
  trace: () => document.querySelector("[data-preview-stats]")?.dataset.traceId ?? "",
  seen: "",
  fresh() {
    return this.trace() !== "" && this.trace() !== this.seen
  },
  take() {
    this.seen = this.trace()
    return document.querySelector("[data-preview-stats]").textContent.trim()
  },
  shown: () => JSON.parse(document.querySelector("main[data-preview-settings]")?.dataset.previewSettings ?? "null"),
  num(label, v) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === label)
    if (!lab) throw new Error("no label " + label)
    const input = document.getElementById(lab.htmlFor)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(v))
    input.dispatchEvent(new Event("input", { bubbles: true }))
  },
  button: (text) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text),
  input(label) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === label)
    return document.getElementById(lab.htmlFor)
  },
  async bed(v) {
    const trigger = document.querySelector('header button[aria-label^="Mesa "]')
    if (!trigger) throw new Error("no bed settings button")
    trigger.click()
    for (let i = 0; i < 40 && !document.querySelector('[aria-label="Mesa X (mm)"]'); i++) await new Promise((r) => setTimeout(r, 25))
    for (const axis of ["X", "Y"]) {
      const input = document.querySelector(\`[aria-label="Mesa \${axis} (mm)"]\`)
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(v))
      input.dispatchEvent(new Event("input", { bubbles: true }))
      input.blur()
    }
    document.querySelector('[data-slot="dialog-close"]')?.click()
    for (let i = 0; i < 40 && document.querySelector('[data-slot="dialog-content"]'); i++) await new Promise((r) => setTimeout(r, 25))
  },
  async tab(label) {
    // Another part is another page: a client-side navigation to the sibling address, as the library links do.
    window.next.router.push(location.pathname.replace(/[^/]+.$/, label.toLowerCase().replaceAll(" ", "-") + "/"))
    for (let i = 0; i < 600; i++) {
      if (document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === label && document.querySelector('[data-slot="workbench"] canvas')) {
        // The new editor's preview timer numbers its traces from 1 again.
        this.seen = ""
        return
      }
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error("could not open " + label)
  },
  /** The preview's measured total, ms. */
  ms: () => Number(document.querySelector("[data-preview-stats]").dataset.totalMs),
}`)
const key = async (k, code, keyCode) => {
  for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: keyCode }, page)
}

const first = await waitFor(`__s.fresh() && /triângulos · \\d+ ms/.test(document.querySelector("[data-preview-stats]").textContent) ? __s.take() : ""`)
await checkPreviewControls(evaluate, check)
check(/triângulos · \d+ ms/.test(first), "initial board preview with its timing readout", first)
const initial = await evaluate("__s.shown()")
check(initial?.kind === "board" && initial.columns === 4 && initial.rows === 4, "the default 4 × 4 board is on screen", JSON.stringify(initial))
await sleep(300)
await shot("opengrid-default")

await evaluate("__s.num('Colunas', 6)")
const edited = await waitFor(`__s.fresh() && __s.shown()?.columns === 6 ? __s.take() : ""`)
check(edited.split(" ")[0] !== first.split(" ")[0], "a size edit updates the preview and its readout", `${first} → ${edited}`)
await sleep(300)
await shot("opengrid-6x4")

// Cell painting: click, multi-cell drag, non-destructive resize, live split, pinch vertex and empty board.
const canvasPoint = (dx, dy) =>
  evaluate(`(() => { const r = document.querySelector("canvas").getBoundingClientRect(); return { x: r.left + r.width / 2 + ${dx}, y: r.top + r.height / 2 + ${dy} } })()`)
const clickCanvas = async (dx, dy) => {
  const { x, y } = await canvasPoint(dx, dy)
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, page)
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, page)
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, page)
}
const dragCanvas = async (dx0, dy0, dx1, dy1) => {
  const a = await canvasPoint(dx0, dy0)
  const b = await canvasPoint(dx1, dy1)
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x, y: a.y }, page)
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", clickCount: 1 }, page)
  for (const t of [0.25, 0.5, 0.75, 1]) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, button: "left", buttons: 1 }, page)
  }
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", clickCount: 1 }, page)
}
await evaluate("__s.button('Vista de cima').click(); __s.button('Células').click()")
await sleep(300)
await dragCanvas(20, 20, 120, 20)
const cut = await waitFor(`__s.fresh() && (__s.shown()?.offCells?.length ?? 0) >= 2 ? __s.take() : ""`)
const draggedOff = await evaluate("__s.shown()?.offCells?.length ?? 0")
const openCellGrid = async () => {
  await evaluate(`(() => {
    const t = document.querySelector('[data-slot="cell-mask-toggle"]')
    if (t && t.getAttribute('aria-expanded') !== 'true') t.click()
  })()`)
  await waitFor(`document.querySelector('[role=grid][aria-label^="Células da placa"] [role=gridcell]') ? 1 : 0`)
}
await openCellGrid()
const hasGrid = await evaluate("document.querySelectorAll('[role=grid][aria-label^=\"Células da placa\"] [role=gridcell]').length === 24")
check(hasGrid && draggedOff >= 2 && cut.split(" ")[0] !== edited.split(" ")[0], "dragging across cells in Células mode excludes multiple cells in one stroke", `${edited} → ${cut} (${draggedOff} off)`)
await sleep(250)
await shot("opengrid-cells")
// Shrinking columns keeps out-of-bounds offCells even if the user paints inside the smaller grid, until expanded back or pruned.
const tapCell = async (label) => {
  await evaluate(`(() => {
    const b = document.querySelector(\`[role=gridcell][aria-label^=${JSON.stringify(label)}]\`)
    b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }))
  })()`)
  await waitFor(`document.querySelector(\`[role=gridcell][aria-label^=${JSON.stringify(label)}]\`)?.getAttribute('aria-pressed') === 'false'`)
}
await evaluate("__s.num('Colunas', 2)")
const outAlert = await waitFor(`[...document.querySelectorAll('[role=alert]')].map((n) => n.textContent).find((t) => /fora da grade/.test(t)) ?? ""`)
await tapCell("Célula 1, 1:")
await evaluate("__s.num('Colunas', 6)")
// The preview on screen until now also has 6 columns: wait for the one with the painted cell.
const shownOff = "(__s.shown()?.offCells?.length ?? 0)"
const keptCount = await waitFor(`__s.shown()?.columns === 6 && ${shownOff} > ${draggedOff} ? ${shownOff} : 0`).catch(() => evaluate(shownOff))
check(Boolean(outAlert) && keptCount === draggedOff + 1, "shrinking, painting inside and restoring columns preserves out-of-bounds excluded cells", `${outAlert} → restored ${keptCount}`)
await evaluate("__s.button('Tudo').click()")
await waitFor(`__s.fresh() && !__s.shown()?.offCells?.length ? __s.take() : ""`)
// Pinch vertex (3 × 3 with (1, 1) and (2, 2) off via 2D mini-grid): marks exact vertex and blocks export.
await evaluate("__s.num('Colunas', 3); __s.num('Linhas', 3)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 3 && __s.shown()?.rows === 3 ? __s.take() : ""`)
await openCellGrid()
await tapCell("Célula 1, 1:")
await tapCell("Célula 2, 2:")
const pinchAlert = await waitFor(`[...document.querySelectorAll('[role=alert]')].map((n) => n.textContent).find((t) => /só pelo canto/.test(t)) ?? ""`)
await waitFor(`document.querySelector('[data-paint-alert][aria-label="Contato só pelo canto"]') !== null`)
const pinchCount = await evaluate("document.querySelector('canvas')?.dataset.paintPinches ?? ''")
const pinchBlocked = await evaluate("__s.button('Exportar 3MF').disabled")
check(Boolean(pinchAlert) && pinchCount === "1" && pinchBlocked, "diagonal corner pinch marks the exact vertex in 3D and blocks export", `${pinchAlert} (pinches=${pinchCount})`)
await evaluate("__s.button('Tudo').click()")
await waitFor(`__s.fresh() && !__s.shown()?.offCells?.length ? __s.take() : ""`)
// Empty board (1 × 1 off): clears the mesh (no ghost solid) and shows Placa vazia.
await evaluate("__s.num('Colunas', 1); __s.num('Linhas', 1)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 1 && __s.shown()?.rows === 1 ? __s.take() : ""`)
await tapCell("Célula 1, 1:")
const emptyParts = await waitFor(`document.querySelector('[data-preview-parts]')?.dataset.previewParts === "0" ? "0" : ""`)
const emptyBadge = await evaluate("document.body.textContent.includes('Placa vazia')")
check(emptyParts === "0" && emptyBadge, "empty board clears the 3D mesh (no ghost solid) and shows Placa vazia")
await evaluate("__s.button('Tudo').click()")
await waitFor(`__s.fresh() && !__s.shown()?.offCells?.length ? __s.take() : ""`)
// Live split (3 × 1 middle off): renders split shells live, highlights detached part, Manter só a maior fixes it.
await evaluate("__s.num('Colunas', 3); __s.num('Linhas', 1)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 3 && __s.shown()?.rows === 1 ? __s.take() : ""`)
await evaluate("__s.button('Vista de cima').click()")
await sleep(300)
const center = await canvasPoint(0, 0)
const startStroke = async () => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...center }, page)
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...center, button: "left", clickCount: 1 }, page)
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...center, x: center.x + 10, button: "left", buttons: 1 }, page)
  await waitFor(`document.querySelector('canvas').style.cursor === 'crosshair'`)
  await sleep(100)
}
const endStroke = () => send("Input.dispatchMouseEvent", { type: "mouseReleased", ...center, x: center.x + 10, button: "left", clickCount: 1 }, page)
await startStroke()
check(await evaluate(`document.querySelector('canvas').dataset.paintDetached === '0' &&
  !document.querySelector('[data-paint-alert]') && !__s.button('Exportar 3MF').disabled`), "a pending stroke across the bridge shows no island error")
await endStroke()
const splitAlert = await waitFor(`[...document.querySelectorAll('[role=alert]')].map((n) => n.textContent).find((t) => /peça só/.test(t)) ?? ""`)
const splitShown = await waitFor(`__s.fresh() && (__s.shown()?.offCells?.length ?? 0) === 1 ? __s.take() : ""`)
await waitFor(`document.querySelector('[data-paint-alert][aria-label="Parte solta"]') !== null`)
const detachedCount = await evaluate("document.querySelector('canvas')?.dataset.paintDetached ?? ''")
const splitBlocked = await evaluate("__s.button('Exportar 3MF').disabled")
check(
  Boolean(splitAlert) && Boolean(splitShown) && detachedCount === "1" && splitBlocked,
  "disconnecting the board renders the live split, highlights the detached part and blocks export",
  `${splitAlert} (detached=${detachedCount})`
)
await sleep(250)
await shot("opengrid-split")
await startStroke()
check(await evaluate(`document.querySelector('canvas').dataset.paintDetached === '1' && !document.querySelector('[data-paint-alert]') &&
  !document.querySelector('main').innerText.includes('Placa dividida em')`),
  "repair hides the marker while keeping the committed detached count")
await key("Escape", "Escape", 27)
await endStroke()
await waitFor(`document.querySelector('[data-paint-alert]') !== null`)
check(await evaluate(`__s.button('Células').getAttribute('aria-pressed') === 'true' && __s.shown()?.offCells?.length === 1`),
  "Escape reverts the repair stroke and leaves cell editing active")
// The repairs live in the export blocker's issue list.
await evaluate("document.querySelector('[data-slot=issue-trigger][aria-expanded=false]')?.click()")
await waitFor(`Boolean(__s.button('Manter só a maior'))`)
await evaluate("__s.button('Manter só a maior').click()")
await waitFor(`!__s.button('Exportar 3MF').disabled && (__s.shown()?.offCells?.length ?? 0) === 2`)
await evaluate("__s.button('Tudo').click()")
await waitFor(`__s.fresh() && !__s.shown()?.offCells?.length ? __s.take() : ""`)
await key("Escape", "Escape", 27)
const exitedPaint = await evaluate("__s.button('Células')?.getAttribute('aria-pressed') === 'false'")
check(exitedPaint, "Esc exits Células mode")
await evaluate("__s.num('Colunas', 6); __s.num('Linhas', 4)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 6 && __s.shown()?.rows === 4 ? __s.take() : ""`)

await evaluate("__s.num('Colunas', 10)")
const bedOverflow = await waitFor(`document.querySelector('header button[aria-label^="Mesa "]')?.dataset.bedOverflow === "true" ? document.querySelector('header button[aria-label^="Mesa "]').getAttribute('aria-label') : ""`)
const bedPreviewShown = await waitFor(`__s.fresh() && __s.shown()?.columns === 10 ? __s.take() : ""`)
const bedOnlyHasFix = await evaluate("Boolean(__s.button('Corrigir'))")
const bedExportEnabled = await evaluate("!__s.button('Exportar 3MF').disabled")
const noSidebarBanner = await evaluate("!document.querySelector('[aria-label=\"Encaixe na mesa\"]')")
check(
  /maior que a mesa/.test(bedOverflow) && Boolean(bedPreviewShown) && !bedOnlyHasFix && bedExportEnabled && noSidebarBanner,
  "a board wider than the bed marks the header Mesa button in warning amber (no sidebar banner), still renders in 3D, and keeps export enabled",
  bedOverflow
)
await evaluate("__s.button('Vista de cima').click(); __s.button('Cortes').click()")
await sleep(300)
await clickCanvas(0, 30)
await waitFor(`__s.shown()?.cutsX?.[0] === 5`)
check(await evaluate(`document.body.innerText.includes('2 sub-placas · 1 mesa')`), "a centre cut makes two 140 × 112 mm boards sharing one bed with pegs")
await clickCanvas(0, 30)
await waitFor(`!__s.shown()?.cutsX?.length && !__s.button('Outros formatos')`)
check(await evaluate(`__s.button('Cortes').getAttribute('aria-pressed') === 'true'`), "clicking a committed cut removes it without exiting the mode")
await key("Escape", "Escape", 27)
await evaluate("__s.num('Linhas', 1); __s.button('Cantos').click()")
const combined = await waitFor(`(() => {
  const bed = document.querySelector('header button[aria-label^="Mesa "]')?.dataset.bedOverflow === "true"
  const fix = __s.button('Corrigir')
  return bed && fix && __s.button('Exportar 3MF').disabled ? { bed } : null
})()`)
const focusedInvalid = await evaluate(`(() => {
  __s.button('Corrigir').click()
  return document.activeElement?.closest('[aria-invalid="true"]')?.getAttribute('aria-label') ?? ""
})()`)
check(Boolean(combined) && focusedInvalid === "Parafusos", "combined bed warning and field error blocks export, keeps Corrigir visible, and focuses the invalid field", focusedInvalid)
await evaluate("__s.button('Nenhum').click(); __s.num('Linhas', 4); __s.num('Colunas', 6)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 6 ? __s.take() : ""`)

// Real keys: emptying the field must not snap "1" back under the next key (that typed "12").
await evaluate("__s.num('Colunas', 1)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 1 ? __s.take() : ""`)
await evaluate("__s.input('Colunas').focus(); __s.input('Colunas').setSelectionRange(1, 1)")
await key("End", "End", 35)
await key("Backspace", "Backspace", 8)
const emptied = await evaluate("({ text: __s.input('Colunas').value, exportable: !__s.button('Exportar 3MF').disabled, alert: __s.input('Colunas').closest('[data-slot=field]').querySelector('[role=alert]')?.textContent ?? '' })")
await send("Input.insertText", { text: "2" }, page)
await waitFor(`__s.fresh() && __s.shown()?.columns === 2 ? __s.take() : ""`)
const retyped = await evaluate("__s.input('Colunas').value")
check(
  emptied.text === "" && !emptied.exportable && /Colunas: use um número inteiro/.test(emptied.alert) && retyped === "2",
  "Backspace on 1 then 2 gives 2 columns; the empty field is refused and blocks the export",
  JSON.stringify({ emptied, retyped })
)
await evaluate("__s.input('Colunas').blur()")
await evaluate("__s.num('Colunas', 6)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 6 ? __s.take() : ""`)

const before = [...downloads.values()].filter((d) => d.state === "completed").length
await evaluate("__s.button('Exportar 3MF').click()")
const deadline = Date.now() + 30000
let file
while (!file && Date.now() < deadline) {
  const done = [...downloads.values()].filter((d) => d.state === "completed")
  if (done.length > before) file = done[done.length - 1]
  else await sleep(100)
}
const bytes = file && existsSync(file.filePath) ? statSync(file.filePath).size : 0
check(file?.suggestedFilename === "opengrid-full-6x4.3mf" && bytes > 500, "3MF export downloaded", `${file?.suggestedFilename} (${bytes} bytes)`)

// The heaviest board the UI accepts, built in parallel strips.
await evaluate("__s.bed(560)")
await evaluate("__s.button('Todos').click()")
await waitFor(`__s.fresh() && __s.shown()?.screws === "todos" ? __s.take() : ""`)
await evaluate("__s.num('Colunas', 9); __s.num('Linhas', 9)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 9 && __s.shown()?.rows === 9 ? __s.take() : ""`, 30000)
await evaluate("__s.num('Linhas', 8)")
await waitFor(`__s.fresh() && __s.shown()?.rows === 8 ? __s.take() : ""`, 30000)
console.log(`     9 × 8 edit (Todos): ${await evaluate("__s.ms()")} ms`)
await evaluate("__s.num('Colunas', 20)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 20 && __s.shown()?.rows === 8 ? __s.take() : ""`, 30000)
// Rows alone, so the readout sampled below is the 20 × 20 trace and not the 20 × 8 one before it.
await evaluate("__s.num('Linhas', 20)")
const big = await waitFor(`__s.fresh() && __s.shown()?.columns === 20 && __s.shown()?.rows === 20 ? __s.take() : ""`, 30000)
const bigMs = await evaluate("__s.ms()")
const strips = await evaluate("document.querySelector('[data-preview-parts]')?.dataset.previewParts ?? ''")
// One strip per pool worker: workerCount in src/shared/worker/pool.ts (3 on a 4-core CI runner).
const poolSize = await evaluate("Math.max(1, Math.min(4, (navigator.hardwareConcurrency ?? 2) - 1))")
check(/triângulos/.test(big) && strips === String(poolSize), "Full 20 × 20 on a 560 mm bed previews in one strip per worker", `${big} (${bigMs} ms, ${strips} of ${poolSize} strips)`)
await evaluate("__s.num('Linhas', 19)")
await waitFor(`__s.fresh() && __s.shown()?.rows === 19 ? __s.take() : ""`, 30000)
console.log(`     20 × 19 edit: ${await evaluate("__s.ms()")} ms`)
await evaluate("__s.num('Linhas', 20)")
await waitFor(`__s.fresh() && __s.shown()?.rows === 20 ? __s.take() : ""`, 30000)
console.log(`     20 × 20 again: ${await evaluate("__s.ms()")} ms`)
await sleep(300)
await shot("opengrid-20x20")
const dl20 = [...downloads.values()].filter((d) => d.state === "completed").length
await holdRequests(evaluate, "export")
await evaluate("__s.button('Exportar 3MF').click()")
// Progress appears after 1 s, which a fast export may not reach.
const progress = await waitFor(`[...document.querySelectorAll("aside [role=status]")].map((n) => n.textContent).find((t) => /Gerando peças|Gravando o arquivo/.test(t))`).catch(() => "")
const exportStart = Date.now()
await evaluate("backlog.resume()")
let file20
while (!file20 && Date.now() < exportStart + 60000) {
  const done = [...downloads.values()].filter((d) => d.state === "completed")
  if (done.length > dl20) file20 = done[done.length - 1]
  else await sleep(50)
}
const exportMs = Date.now() - exportStart
check(
  file20?.suggestedFilename === "opengrid-full-20x20.3mf" && progress !== "",
  "the 20 × 20 export shows progress past 1 s and downloads",
  `${file20?.suggestedFilename}, ${exportMs} ms, progress "${progress}"`
)

// The other parts: each one's preview runs through the same timer.
const parts = () => evaluate("document.querySelector('[data-preview-parts]')?.dataset.previewParts ?? ''")
await evaluate("__s.tab('Snap')")
const snapShown = await waitFor(`__s.fresh() && __s.shown()?.kind === "snap" ? __s.take() : ""`)
check(/triângulos · \d+ ms/.test(snapShown) && (await parts()) === "1", "the snap previews with its timing readout", snapShown)
await sleep(300)
await shot("opengrid-snap")
await evaluate("__s.tab('Teste de encaixe')")
const kitShown = await waitFor(`__s.fresh() && __s.shown()?.kind === "kit" ? __s.take() : ""`)
check(/triângulos · \d+ ms/.test(kitShown) && (await parts()) === "6", "the fit-test kit previews its six distinct pieces (2 boards, 4 labeled snaps, 1 peg)", kitShown)
await sleep(300)
await shot("opengrid-kit")
const dlKit = [...downloads.values()].filter((d) => d.state === "completed").length
await evaluate("__s.button('Exportar 3MF').click()")
let fileKit
const kitDeadline = Date.now() + 30000
while (!fileKit && Date.now() < kitDeadline) {
  const done = [...downloads.values()].filter((d) => d.state === "completed")
  if (done.length > dlKit) fileKit = done[done.length - 1]
  else await sleep(100)
}
const kitBytes = fileKit && existsSync(fileKit.filePath) ? statSync(fileKit.filePath).size : 0
check(fileKit?.suggestedFilename === "opengrid-teste-encaixe-full.3mf" && kitBytes > 500, "the kit 3MF downloads", `${fileKit?.suggestedFilename} (${kitBytes} bytes)`)

// Reloading an invalid saved board (diagonal pinch) must not leave "Carregando motor de geometria…" stuck on screen.
await evaluate("__s.tab('Placa')")
await waitFor(`__s.input('Colunas') ? 1 : 0`)
await evaluate("__s.num('Colunas', 3); __s.num('Linhas', 3)")
await waitFor(`__s.fresh() && __s.shown()?.columns === 3 && __s.shown()?.rows === 3 ? __s.take() : ""`)
await openCellGrid()
await tapCell("Célula 1, 1:")
await tapCell("Célula 2, 2:")
await sleep(350)
await send("Page.reload", {}, page)
const reloadStatus = await waitFor(`document.querySelector('[data-preview-status]')?.textContent?.trim() || ""`)
check(
  reloadStatus === "Corrija os parâmetros para gerar a prévia.",
  "reloading an invalid board asks to fix parameters instead of claiming to load",
  reloadStatus
)

ws.close()
cleanup()
if (errors.length) {
  console.error(`\n${errors.length} smoke check(s) failed`)
  process.exit(1)
}
console.log("\nAll openGrid smoke checks passed.")
process.exit(0)
