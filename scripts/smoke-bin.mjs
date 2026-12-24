#!/usr/bin/env node
// Drives the production build in headless Chromium over the DevTools protocol.
//   TMPDIR=/var/tmp node scripts/smoke-bin.mjs [--no-build] [--shots <dir>] [--section-only] [--resize-only] [--tab-text-only]
import { checkPreviewControls } from "./check-preview-controls.mjs"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { serveApp } from "./app-server.mjs"

const root = resolve(import.meta.dirname, "..")
const { values: args } = parseArgs({ options: { "no-build": { type: "boolean", default: false }, shots: { type: "string", default: "/var/tmp/printbench-smoke-bin" }, "section-only": { type: "boolean", default: false }, "resize-only": { type: "boolean", default: false }, "tab-text-only": { type: "boolean", default: false } } })
const shots = resolve(args.shots)
mkdirSync(shots, { recursive: true })
const chromePath = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!args["no-build"]) {
  const b = spawnSync("pnpm", ["build"], { cwd: root, stdio: "inherit" })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const server = await serveApp()
const url = `${server.origin}/gridfinity/caixa/`

const userDir = mkdtempSync(join(tmpdir(), "pb-smoke-"))
const downloadDir = join(userDir, "downloads")
mkdirSync(downloadDir, { recursive: true })
const downloads = new Map()
const chrome = spawn(chromePath, ["--headless=new", "--accept-lang=pt-BR", "--no-sandbox", "--password-store=basic", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1920,1080", "--remote-debugging-port=0", `--user-data-dir=${userDir}`, "about:blank"], { stdio: "ignore" })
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
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data)
  if (m.method === "Browser.downloadWillBegin") downloads.set(m.params.guid, { suggestedFilename: m.params.suggestedFilename, state: "inProgress", filePath: join(downloadDir, m.params.guid) })
  else if (m.method === "Browser.downloadProgress") {
    const d = downloads.get(m.params.guid) ?? { filePath: join(downloadDir, m.params.guid) }
    d.state = m.params.state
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
// Another part is another page: a client-side navigation to the sibling address, as the library links do.
const tab = (label) =>
  evaluate(`(async () => {
    window.next.router.push(location.pathname.replace(/[^/]+.$/, ${JSON.stringify(label.toLowerCase())} + "/"))
    for (let i = 0; i < 600; i++) {
      if (document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === ${JSON.stringify(label)} && document.querySelector('[data-slot="workbench"] canvas')) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error("could not open ${label}")
  })()`)
await send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: downloadDir, eventsEnabled: true })
await send("Runtime.enable", {}, page)
await send("Page.enable", {}, page)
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
    if (!lab) throw new Error("no label " + text)
    return document.getElementById(lab.htmlFor)
  },
  button(text) {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === text || x.getAttribute("aria-label") === text)
    if (!b) throw new Error("no button " + text)
    return b
  },
  click(text) { this.button(text).click() },
  /** The collapsible trigger of a group, whatever its open/flag marks. */
  trigger(title) {
    const b = [...document.querySelectorAll("button[aria-label]")].find((x) => x.getAttribute("aria-label").startsWith(title))
    if (!b) throw new Error("no trigger " + title)
    return b
  },
  toggle(text) { this.label(text).click() },
  num(text, v) {
    const input = this.label(text)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(v))
    input.dispatchEvent(new Event("input", { bubbles: true }))
  },
  radio(group, text) {
    const g = document.querySelector('[aria-label="' + group + '"]')
    const item = [...g.querySelectorAll("button")].find((b) => b.textContent.trim() === text)
    item.click()
  },
  text: () => document.body.innerText,
  summary: () => document.querySelector('[data-slot=issue-trigger]')?.getAttribute('aria-description') ?? "",
  stats: () => (document.querySelector("aside [data-preview-error]") ? "" : (document.querySelector("[data-preview-stats]")?.textContent ?? "")) + (document.querySelector("aside [data-preview-status]")?.textContent ?? "") + " #" + (document.querySelector("[data-preview-stats]")?.dataset.traceId ?? ""),
  async settle(ms = 400) {
    // Until the current part's preview is on screen (the app marks it pending until then: on a slow machine a build
    // outlasts any fixed quiet time) and the stats line stops changing for ms, or 15 s pass.
    let last = this.stats()
    const t0 = performance.now()
    while (performance.now() - t0 < 15000) {
      await new Promise((r) => setTimeout(r, ms))
      const s = this.stats()
      if (s === last && !document.querySelector("[data-preview-pending]")) return s
      last = s
    }
    throw new Error("settle: no settled preview after 15 s (" + (document.querySelector("[data-preview-pending]") ? "still pending" : "still changing") + "): " + last)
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
const key = async (k, code = k, vk = 0) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(k === "Enter" ? { text: "\r" } : {}) }, page)
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }, page)
}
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

async function section() {
  const nextPaint = () => evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))")
  const mouse = async (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons: buttons ?? (type === "mousePressed" ? 1 : 0), clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const clickAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    await mouse("mousePressed", x, y)
    await mouse("mouseReleased", x, y)
  }
  const dragFrom = async (from, dx) => {
    await mouse("mouseMoved", ...from)
    await mouse("mousePressed", ...from)
    for (let i = 1; i <= 8; i++) await mouse("mouseMoved", from[0] + (dx * i) / 8, from[1], 1)
    await sleep(100)
    await mouse("mouseReleased", from[0] + dx, from[1])
    await evaluate("__s.settle()")
  }
  const cursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("document.querySelector('canvas').style.cursor")
  }
  // Pointer events update React outside a React event, so a read right after the move can show the previous pixel's cursor.
  const settledCursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  }
  const top = async () => {
    await evaluate("__s.click('Vista de cima')")
    await sleep(600)
  }
  await evaluate(`(() => {
    if (window.__builds !== undefined) return
    window.__builds = 0
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m && m.type === "build") window.__builds++
      return post.call(this, m, ...rest)
    }
  })()`)
  const panel = `document.querySelector('[role=dialog][aria-label="Plano de corte"]')`
  const panelButton = (text) => evaluate(`[...${panel}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`)
  const kept = () => evaluate(`${panel}?.innerText.match(/Mantém: (\\S+)/)?.[1] ?? ""`)
  const closePanel = async () => {
    if (await evaluate(`Boolean(${panel})`)) await evaluate("__s.click('Ajustar o plano de corte')")
    await waitFor(`!${panel}`)
  }
  const openPanel = async () => {
    if (!(await evaluate(`Boolean(${panel})`))) await evaluate("__s.click('Ajustar o plano de corte')")
    await waitFor(`Boolean(${panel})`)
  }
  const field = (sel) => `document.querySelector(${JSON.stringify(sel)})`
  const editor = `document.querySelector('[role=dialog][aria-label="Medidas: Bolsão livre 1"]')`
  const pocketX = () => evaluate(`Number(${field('#sec-bin-bolsoes input[aria-label="X"]')}?.value.replace(',', '.'))`)

  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Selecionar')")
  await top()
  const c = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  await clickAt(...c)
  await waitFor("/Compartimento 1/.test(__s.text())")
  await evaluate("__s.click('Adicionar bolsão')")
  await waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Usar topo do piso de 10,65 mm e adicionar')")
  await evaluate("__s.click('Usar topo do piso de 10,65 mm e adicionar')")
  await evaluate("__s.settle()")
  await waitFor(`Boolean(${editor})`)
  await evaluate("__s.click('Abrir no painel')")
  await waitFor(`Boolean(${field('#sec-bin-bolsoes input[aria-label="X"]')})`)
  // The sidebar focuses its selector again on the next frame, which would dismiss the popover.
  await nextPaint()
  await waitFor(`document.activeElement === ${field('#sec-bin-bolsoes [aria-label="Bolsões a editar"]')}`)
  const x0 = await pocketX()

  const b0 = await evaluate("window.__builds")
  await evaluate("__s.click('Plano de corte')")
  await waitFor(`${panel}?.getAttribute("data-state") === "open" && ${panel}.contains(document.activeElement)`)
  if ((await kept()) !== "esquerda") await panelButton("Inverter lado")
  await evaluate(`(() => {
    const input = [...${panel}.querySelectorAll("input")].find((i) => i.getAttribute("inputmode") === "decimal")
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "38,75")
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
  })()`)
  await waitFor(`${panel}.querySelector("[role=slider]").getAttribute("aria-valuetext") === "38,75 mm"`)
  // Neither Escape may reach the page's, which would clear the pocket's selection and its editor.
  const positionInput = `[...${panel}.querySelectorAll("input")].find((i) => i.getAttribute("inputmode") === "decimal")`
  await evaluate(`${positionInput}.select()`)
  await send("Input.insertText", { text: "12" }, page)
  await waitFor(`${positionInput}.value === "12" && document.activeElement === ${positionInput}`)
  await nextPaint()
  await key("Escape", "Escape", 27)
  await waitFor(`!${panel} || ${positionInput}.value === "38,75"`)
  const afterDraft = await evaluate(`({ panel: ${panel}?.getAttribute("data-state") ?? null, value: ${panel} ? ${positionInput}.value : null, editor: Boolean(${editor}) })`)
  check(afterDraft.panel === "open" && afterDraft.value === "38,75" && afterDraft.editor, "section (bin): Escape with a typed position cancels it, the panel and the selection stay", JSON.stringify(afterDraft))
  await evaluate(`${panel}.querySelector("[role=slider]").focus()`)
  await key("Escape", "Escape", 27)
  const closed = await waitFor(`!${panel}`).catch(() => false)
  const afterClose = { closed, editor: await evaluate(`Boolean(${editor})`) }
  check(afterClose.closed && afterClose.editor, "section (bin): Escape closes the panel and keeps the selection", JSON.stringify(afterClose))
  await closePanel()
  await top()
  check((await evaluate("window.__builds")) === b0, "section (bin): turning it on and placing it posts no build", `${(await evaluate("window.__builds")) - b0}`)
  check(await evaluate(`Boolean(${editor})`), "section (bin): the pocket's editor stays while its anchor is cut away")
  let handle = null
  for (let dx = 4; dx < 160 && !handle; dx += 2) if ((await cursorAt(c[0] + dx, c[1])) === "ew-resize") handle = dx
  check(handle === null, "section (bin): the width handle on the removed side neither shows nor grabs", String(handle))
  await openPanel()
  await panelButton("Inverter lado")
  await closePanel()
  for (let dx = 4; dx < 160 && !handle; dx += 2) if ((await cursorAt(c[0] + dx, c[1])) === "ew-resize") handle = dx
  check(handle !== null, "section (bin): flipped, the handle is back", String(handle))
  // The pick disk is 10 px around the anchor.
  const disk = []
  for (let dx = handle - 6; dx < handle + 30; dx++) if ((await settledCursorAt(c[0] + dx, c[1])) === "ew-resize") disk.push(dx)
  const anchorPx = (disk[0] + disk[disk.length - 1]) / 2
  const num = (label) => evaluate(`Number(${field(`#sec-bin-bolsoes input[aria-label="${label}"]`)}?.value.replace(',', '.'))`)
  const reach = (await num("Ø")) / 2 + (await num("Folga")) / 2 + (await num("Chanfro"))
  const pxPerMm = anchorPx / reach
  // Plane 0,5 mm past the anchor: the disk stops at the plane.
  await openPanel()
  await panelButton("Inverter lado")
  const spanMm = await evaluate(`Number(${panel}.querySelector("[id$=units]").textContent.match(/de\\s([\\d,]+)\\smm/)[1].replace(",", "."))`)
  const planeMm = x0 + reach + 0.5
  await evaluate(`(() => {
    const input = ${positionInput}
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(String(+(spanMm / 2 + planeMm).toFixed(2)).replace(".", ","))})
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
  })()`)
  await closePanel()
  const near = []
  for (let dx = Math.floor(anchorPx) - 14; dx < anchorPx + 14; dx++) if ((await settledCursorAt(c[0] + dx, c[1])) === "ew-resize") near.push(dx)
  const planePx = anchorPx + 0.5 * pxPerMm
  check(
    disk.length >= 18 && near.length > 0 && Math.max(...near) <= planePx + 1 && Math.min(...near) === disk[0],
    "section (bin): a kept handle is grabbed only on the kept side of the plane",
    `pick disk ${disk[0] - anchorPx}…${disk[disk.length - 1] - anchorPx} px around the anchor, with the plane to ${Math.max(...near) - anchorPx} px (plane at ${(planePx - anchorPx).toFixed(1)} px, ${pxPerMm.toFixed(2)} px/mm)`
  )
  // A press just past the cut, inside the pick radius, then a drag: it orbits and edits nothing.
  const d0 = await num("Ø")
  await dragFrom([c[0] + Math.ceil(planePx) + 3, c[1]], 30)
  check((await num("Ø")) === d0, "section (bin): a drag started just past the cut does not resize the pocket", `${d0} → ${await num("Ø")}`)
  await top()
  await openPanel()
  await evaluate(`(() => {
    const input = ${positionInput}
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "38,75")
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
  })()`)
  await closePanel()
  // 5 mm radius + clearance.
  const k = (handle ?? 45) / 5.2
  await dragFrom([c[0] + 1.5 * k, c[1]], 30)
  check((await pocketX()) === x0, "section (bin): a press on the pocket's cut-away half does not move it (it orbits)", `${await pocketX()}`)
  await top()
  await dragFrom([c[0] - 4 * k, c[1]], 8 * k)
  const moved = await pocketX()
  check(moved > x0 + 5, "section (bin): a drag from the kept half follows the pointer across the plane", `${x0} → ${moved}`)
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check((await pocketX()) === x0, "section (bin): one undo takes the drag back")
  await evaluate(`(() => { const i = ${field('[aria-label="Profundidade do bolsão (mm)"]')}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "4"); i.dispatchEvent(new Event("input", { bubbles: true })) })()`)
  await waitFor(`${field('#sec-bin-bolsoes input[aria-label="Fundo"]')}?.value === "4"`)
  await shot("10-section-pocket")
  await evaluate("__s.click('Desfazer')")
  await waitFor(`${field('#sec-bin-bolsoes input[aria-label="Fundo"]')}?.value === "5"`)
  check(true, "section (bin): the depth edited in the editor with the section on, one undo restores it")

  await evaluate("__s.click('Divisórias')")
  await top()
  await mouse("mouseMoved", c[0], c[1] - 300)
  await clickAt(c[0] + 15 * k, c[1] + 10 * k)
  await evaluate("__s.settle()")
  check(!/Compartimentos \(2\)/.test(await evaluate("__s.text()")), "section (bin): no split from a click on the removed side")
  await mouse("mouseMoved", c[0], c[1] - 300)
  await clickAt(c[0] - 15 * k, c[1] + 10 * k)
  await evaluate("__s.settle()")
  const split = /Compartimentos \(2\)/.test(await evaluate("__s.text()"))
  await shot("10b-section-divider")
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check(split && !/Compartimentos \(2\)/.test(await evaluate("__s.text()")), "section (bin): a click on the kept side splits, one undo")

  await evaluate("__s.click('Recortes')")
  await top()
  // The rim sits higher than the floor the scale came from.
  let rimY = null
  for (let y = c[1] + 12 * k; y < c[1] + 40 * k && rimY === null; y += 2) if ((await cursorAt(c[0] - 20 * k, y)) === "pointer") rimY = y + 3
  check(rimY !== null, "section (bin): the front rim is found on the kept side")
  rimY ??= c[1] + 20.5 * k
  const hits = []
  for (let x = c[0] - 50 * k; x < c[0] + 50 * k; x += 4) if ((await cursorAt(x, rimY)) === "pointer") hits.push(x)
  const planeX = c[0] - 3 * k
  check(hits.length > 0 && Math.max(...hits) < planeX + 4, "section (bin): the front rim answers only on the kept side", `${hits.length} hits, last ${Math.round(Math.max(...hits) - planeX)} px from the plane`)
  if (hits.length) {
    await clickAt(hits[Math.floor(hits.length / 2)], rimY)
    await waitFor(`Boolean(document.querySelector('[role=dialog][aria-label="Recorte: Parede frente"]'))`)
    await shot("10c-section-cutout")
    await evaluate("__s.click('Desfazer')")
    await evaluate("__s.settle()")
    check(!(await evaluate(`Boolean(document.querySelector('[role=dialog][aria-label="Recorte: Parede frente"]'))`)), "section (bin): a rim click on the kept side selects the cutout, one undo")
    // R3F still counts the pointer as over the strip, so no pointer-over fires again: the next move must restore the hover.
    const px = hits[Math.floor(hits.length / 2)]
    const hovered = await settledCursorAt(px, rimY)
    await openPanel()
    const slider = `${panel}.querySelector("[role=slider]")`
    const shownPosition = () => evaluate(`${positionInput}.value`)
    const before = await shownPosition()
    await evaluate(`${slider}.focus()`)
    await key("ArrowRight", "ArrowRight", 39)
    await waitFor(`${positionInput}.value !== ${JSON.stringify(before)}`)
    // "" once the reset rendered, or "pointer" when Chromium's own move after the re-render reached the strip first.
    const dropped = await evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
    const restored = await settledCursorAt(px + 1, rimY)
    check(hovered === "pointer" && restored === "pointer", "section (bin): after a plane step, a move along the kept rim restores its hover", `${hovered} → ${JSON.stringify(dropped)} → ${JSON.stringify(restored)}`)
    // End reaches the span; Left Arrow moves back from it.
    const valueText = () => evaluate(`${slider}.getAttribute("aria-valuetext")`)
    const stepped = { text: await valueText(), shown: await shownPosition() }
    await evaluate(`${slider}.focus()`)
    await key("End", "End", 35)
    await waitFor(`${positionInput}.value !== ${JSON.stringify(stepped.shown)}`)
    const span = await evaluate(`${panel}.innerText.match(/de ([\\d.,]+) mm/)?.[1] ?? ""`)
    const atEnd = { text: await valueText(), shown: await shownPosition(), now: await evaluate(`${slider}.getAttribute("aria-valuenow")`) }
    await key("ArrowLeft", "ArrowLeft", 37)
    await sleep(100)
    const back = await shownPosition()
    check(
      stepped.text === `${stepped.shown} mm` && atEnd.shown === span && atEnd.text === `${span} mm` && back !== atEnd.shown,
      "section (bin): the slider announces the distance, End reaches the span, Left Arrow moves back from it",
      JSON.stringify({ stepped, span, atEnd, back })
    )
    await closePanel()
  }
  const pressed = () => evaluate("__s.button('Plano de corte').getAttribute('aria-pressed')")
  const wasOn = await pressed()
  await tab("Base")
  await evaluate("__s.settle()")
  const onBase = await pressed()
  await tab("Caixa")
  await evaluate("__s.settle()")
  check(wasOn === "true" && onBase === "false" && (await pressed()) === "false", "section (bin): a part tab change turns it off", `${wasOn} → ${onBase}`)
  await evaluate("__s.click('Selecionar')")
  await evaluate("__s.settle()")
}

async function resize() {
  const mouse = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons: buttons ?? (type === "mousePressed" ? 1 : 0), clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const settledCursorAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(document.querySelector('canvas').style.cursor))))")
  }
  const width = () => evaluate("Number(__s.label('Largura').value)")
  const builds = () => evaluate("window.__builds")
  const readout = () => evaluate("document.querySelector('[data-resize-readout]')?.textContent ?? null")
  await evaluate(`(() => {
    if (window.__builds !== undefined) return
    window.__builds = 0
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m && m.type === "build") window.__builds++
      return post.call(this, m, ...rest)
    }
  })()`)
  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Redimensionar')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  check(/Arraste uma alça para mudar a medida · Esc cancela/.test(await evaluate("__s.text()")), "resize: the mode's hint")
  const c = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  const halfWidth = await evaluate("document.querySelector('canvas').getBoundingClientRect().width / 2")
  let from = null
  for (let dx = 20; dx < halfWidth && from === null; dx += 2) if ((await settledCursorAt(c[0] + dx, c[1])) === "ew-resize") from = dx
  check(from !== null, "resize: the width handle is found by hovering right of the centre", String(from))
  if (from === null) return
  let to = from
  while (to < from + 40 && (await settledCursorAt(c[0] + to + 1, c[1])) === "ew-resize") to++
  const handle = [c[0] + (from + to) / 2, c[1]]
  await settledCursorAt(...handle)
  const label = await evaluate("[...document.querySelectorAll('[role=status]')].map((e) => e.textContent).find((t) => /Redimensionar/.test(t)) ?? ''")
  check(label === "Redimensionar largura", "resize: hovering it names it", label)
  // Face at 41,75 mm: 25 mm outward is 2 + 50/42 = 3,19 u, snapped to 3.
  const pxPerMm = (handle[0] - c[0]) / 41.75
  const w0 = await width()
  const b0 = await builds()
  const drag = async (start, dx, during) => {
    await mouse("mouseMoved", ...start)
    await mouse("mousePressed", ...start)
    for (let i = 1; i <= 10; i++) await mouse("mouseMoved", start[0] + (dx * i) / 10, start[1], 1)
    await sleep(200)
    const seen = during ? await during() : null
    await mouse("mouseReleased", start[0] + dx, start[1])
    return seen
  }
  const mid = await drag(handle, 25 * pxPerMm, async () => {
    await shot("11-resize-drag")
    return { builds: (await builds()) - b0, readout: await readout(), width: await width() }
  })
  check(mid.builds === 0 && mid.width === w0, "resize: nothing is built or edited while dragging", JSON.stringify(mid))
  check(mid.readout === "3 × 1 u · 125,5 × 41,5 mm", "resize: the live readout of the snapped size", String(mid.readout))
  await evaluate("__s.settle()")
  const after = { width: await width(), builds: (await builds()) - b0, readout: await readout() }
  check(w0 === 2 && after.width === 3, "resize: the release sets the panel's width", `${w0} → ${after.width}`)
  check(after.builds === 1, "resize: exactly one build after the release", String(after.builds))
  check(after.readout === null, "resize: the readout goes with the drag")
  await shot("11b-resize-released")
  // The press must land on the canvas.
  const findHandle = async () => {
    const cc = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
    let a = null
    for (let dx = 20; dx < halfWidth && a === null; dx += 2) if ((await settledCursorAt(cc[0] + dx, cc[1])) === "ew-resize") a = dx
    if (a === null) return null
    let b = a
    while (b < a + 40 && (await settledCursorAt(cc[0] + b + 1, cc[1])) === "ew-resize") b++
    return { centre: cc, at: [cc[0] + (a + b) / 2, cc[1]] }
  }
  const onCanvas = (p) => evaluate(`document.elementFromPoint(${p[0]}, ${p[1]}) === document.querySelector('canvas')`)
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  const found = await findHandle()
  const grab = found?.at ?? null
  check(!!grab && (await onCanvas(grab)), "resize: the handle of the new face is found on the canvas after reframing", JSON.stringify(grab))
  // Face at 62,75 mm.
  const px3 = grab ? (grab[0] - found.centre[0]) / 62.75 : pxPerMm
  if (grab) {
    const b1 = await builds()
    const seen = await drag(grab, 30 * px3, async () => {
      const r = await readout()
      await key("Escape", "Escape", 27)
      return r
    })
    check(seen === "4 × 1 u · 167,5 × 41,5 mm", "resize: the live readout is up before Escape", String(seen))
    await evaluate("__s.settle()")
    check((await width()) === 3 && (await builds()) === b1 && (await readout()) === null, "resize: Escape cancels the drag (no edit, no build)", `${await width()}, ${(await builds()) - b1} builds`)
  }
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check((await width()) === 2, "resize: one undo takes the drag back (Escape left no step)", String(await width()))
  await evaluate("__s.click('Refazer')")
  await evaluate("__s.settle()")
  check((await width()) === 3, "resize: redo applies it again", String(await width()))
  // A view change mid-drag cancels the gesture: the outline follows the new view, so nothing is recorded.
  if (grab) {
    const b3 = await builds()
    await mouse("mouseMoved", ...grab)
    await mouse("mousePressed", ...grab)
    for (let i = 1; i <= 10; i++) await mouse("mouseMoved", grab[0] + 3 * i * px3, grab[1], 1)
    await sleep(150)
    const before = await readout()
    await evaluate("__s.click('De baixo')")
    await sleep(500)
    const afterView = await readout()
    for (const dx of [40 * px3, -40 * px3, 60 * px3]) {
      await mouse("mouseMoved", grab[0] + dx, grab[1], 1)
      await sleep(60)
    }
    const afterMoves = await readout()
    await mouse("mouseReleased", grab[0] + 60 * px3, grab[1])
    await evaluate("__s.settle()")
    check(before === "4 × 1 u · 167,5 × 41,5 mm", "resize: the live readout is up before the view change", String(before))
    check(afterView === null && afterMoves === null, "resize: a view change mid-drag cancels the gesture (the readout goes, moves after it do nothing)", `${afterView}, ${afterMoves}`)
    check((await width()) === 3 && (await builds()) === b3, "resize: the cancelled gesture records nothing (no edit, no build)", `${await width()}, ${(await builds()) - b3} builds`)
    await evaluate("__s.click('Desfazer')")
    await evaluate("__s.settle()")
    check((await width()) === 2, "resize: no undo step from the cancelled gesture (one undo goes back to 2)", String(await width()))
    await evaluate("__s.click('Refazer')")
    await evaluate("__s.settle()")
    await evaluate("__s.click('Vista de cima')")
    await sleep(600)
  }
  // A touch whose capture the system releases while the finger is down: reverted.
  if (grab) {
    const b4 = await builds()
    const touch = (type, p) => send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p[0], y: p[1], id: 1 }] : [] }, page)
    await evaluate(`(() => {
      window.__touchId = null
      window.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch") window.__touchId = e.pointerId }, { capture: true, once: true })
    })()`)
    await touch("touchStart", grab)
    for (let i = 1; i <= 10; i++) await touch("touchMove", [grab[0] + (25 * px3 * i) / 10, grab[1]])
    await sleep(150)
    const held = await readout()
    const released = await evaluate(`(() => {
      const c = document.querySelector('canvas')
      const id = window.__touchId
      if (id === null || !c.hasPointerCapture(id)) return false
      c.releasePointerCapture(id)
      return true
    })()`)
    // lostpointercapture fires when the browser next processes the pointer (pending capture), so the finger moves on.
    await touch("touchMove", [grab[0] + 25 * px3 + 2, grab[1]])
    await sleep(300)
    const whileDown = { width: await width(), readout: await readout(), builds: (await builds()) - b4 }
    await touch("touchEnd")
    await evaluate("__s.settle()")
    check(held === "4 × 1 u · 167,5 × 41,5 mm" && released, "resize: a touch drag shows its size, then loses its capture", `${held}, released ${released}`)
    check(whileDown.width === 3 && whileDown.readout === null && whileDown.builds === 0, "resize: a lost capture reverts the drag while the finger is still down", JSON.stringify(whileDown))
    check((await width()) === 3 && (await builds()) === b4, "resize: the touch's end records nothing either", `${await width()}, ${(await builds()) - b4} builds`)
  }
  const b2 = await builds()
  const corner = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + 80, r.bottom - 120] })()")
  await drag(corner, 120)
  await sleep(300)
  const moved = grab ? (await settledCursorAt(...grab)) !== "ew-resize" : true
  check(moved && (await width()) === 3 && (await builds()) === b2, "resize: a drag on empty space orbits, nothing edited", JSON.stringify({ moved, width: await width(), builds: (await builds()) - b2 }))
  await shot("11c-resize-orbit")
  // At 320 px the mode buttons wrap: no horizontal page scroll.
  await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 800, deviceScaleFactor: 1, mobile: false }, page)
  await sleep(600)
  const narrow = await evaluate(`(() => {
    const g = document.querySelector('[role=group][aria-label="Modo do 3D"]')
    const rights = [...g.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().right))
    return { scroll: document.documentElement.scrollWidth, maxRight: Math.max(...rights), buttons: rights.length }
  })()`)
  check(narrow.buttons === 5 && narrow.scroll <= 320 && narrow.maxRight <= 320, "resize: at 320 px every mode button fits, no page scroll", JSON.stringify(narrow))
  await shot("11d-resize-320")
  await send("Emulation.clearDeviceMetricsOverride", {}, page)
  await sleep(600)
  await evaluate("__s.click('Selecionar')")
  await evaluate("__s.settle()")
}

async function resizeHeight() {
  const mouse = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons: buttons ?? (type === "mousePressed" ? 1 : 0), clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const hoverLabel = async (x, y) => {
    await mouse("mouseMoved", x, y)
    return evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r([...document.querySelectorAll('[role=status]')].map((e) => e.textContent).find((t) => /Redimensionar/.test(t)) ?? ''))))")
  }
  const height = () => evaluate("Number(__s.label('Altura').value)")
  const builds = () => evaluate("window.__builds")
  const readout = () => evaluate("document.querySelector('[data-resize-readout]')?.textContent ?? null")
  const centre = () => evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  /** 12 px steps: the 10 px pick disk is never skipped. */
  const findHeight = async (guess, reach = 90) => {
    let hit = null
    for (let dy = -reach; dy <= reach && !hit; dy += 12) for (let dx = -reach; dx <= reach && !hit; dx += 12) if ((await hoverLabel(guess[0] + dx, guess[1] + dy)) === "Redimensionar altura") hit = [guess[0] + dx, guess[1] + dy]
    if (!hit) return null
    const extent = async (axis) => {
      let lo = 0
      let hi = 0
      const at = (d) => (axis === 0 ? [hit[0] + d, hit[1]] : [hit[0], hit[1] + d])
      while (lo > -30 && (await hoverLabel(...at(lo - 1))) === "Redimensionar altura") lo--
      while (hi < 30 && (await hoverLabel(...at(hi + 1))) === "Redimensionar altura") hi++
      return (lo + hi) / 2
    }
    const ox = await extent(0)
    hit = [hit[0] + ox, hit[1]]
    return [hit[0], hit[1] + (await extent(1))]
  }
  /** Negative `dir`: down. */
  const dragUntil = async (at, dir, until, during) => {
    await mouse("mouseMoved", ...at)
    await mouse("mousePressed", ...at)
    let dy = 0
    let seen = null
    while (Math.abs(dy) < 260) {
      dy -= 2 * dir
      await mouse("mouseMoved", at[0], at[1] + dy, 1)
      seen = await readout()
      if (seen && until.test(seen)) break
    }
    await sleep(200)
    const mid = during ? await during(seen) : null
    await mouse("mouseReleased", at[0], at[1] + dy)
    return { seen, mid, dy }
  }
  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Redimensionar')")
  await evaluate("__s.click('Enquadrar em 3D')")
  await sleep(800)
  const c = await centre()
  let grab = await findHeight([c[0] + 170, c[1] + 140], 130)
  check(!!grab, "resize Z: the height handle is found at the near corner, named on hover", JSON.stringify(grab))
  if (!grab) return
  await shot("12-resize-height")
  const h0 = await height()
  const b0 = await builds()
  const up = await dragUntil(grab, 1, /^4 u/, async () => ({ builds: (await builds()) - b0, height: await height() }))
  check(up.seen === "4 u · 28 mm de corpo + lip 3,8 mm", "resize Z: the live readout of the snapped height, the lip apart", String(up.seen))
  check(up.mid.builds === 0 && up.mid.height === h0, "resize Z: nothing is built or edited while dragging", JSON.stringify(up.mid))
  await evaluate("__s.settle()")
  const after = { height: await height(), builds: (await builds()) - b0, readout: await readout() }
  check(h0 === 3 && after.height === 4, "resize Z: the release sets the panel's height", `${h0} → ${after.height}`)
  check(after.builds === 1 && after.readout === null, "resize Z: exactly one build after the release, the readout gone", JSON.stringify(after))
  await shot("12b-resize-height-released")
  grab = await findHeight([grab[0], grab[1] + up.dy], 60)
  check(!!grab, "resize Z: the handle follows the new body top", JSON.stringify(grab))
  if (grab) {
    const b1 = await builds()
    const esc = await dragUntil(grab, 1, /^5 u/, async (seen) => {
      await key("Escape", "Escape", 27)
      return seen
    })
    await evaluate("__s.settle()")
    check(esc.mid === "5 u · 35 mm de corpo + lip 3,8 mm", "resize Z: the live readout is up before Escape", String(esc.mid))
    check((await height()) === 4 && (await builds()) === b1 && (await readout()) === null, "resize Z: Escape cancels the drag (no edit, no build)", `${await height()}, ${(await builds()) - b1} builds`)
  }
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check((await height()) === 3, "resize Z: one undo takes the drag back (Escape left no step)", String(await height()))
  await evaluate("__s.click('Refazer')")
  await evaluate("__s.settle()")
  check((await height()) === 4, "resize Z: redo applies it again", String(await height()))
  if (grab) {
    const b2 = await builds()
    const down = await dragUntil(grab, -1, /^2 u/)
    await evaluate("__s.settle()")
    check(down.seen === "2 u · 14 mm de corpo + lip 3,8 mm" && (await height()) === 2 && (await builds()) - b2 === 1, "resize Z: a drag down shrinks it, one build", `${down.seen}, ${await height()}, ${(await builds()) - b2} builds`)
    await evaluate("__s.click('Desfazer')")
    await evaluate("__s.settle()")
  }
  // From above or below, +Z points at the camera and a height drag would slide sideways or invert, so no height handle.
  for (const [view, name] of [["Vista de cima", "12d-resize-height-top"], ["De baixo", "12e-resize-height-bottom"]]) {
    await evaluate(`__s.click('${view}')`)
    await sleep(800)
    const cc = await centre()
    const along = async (label, dir) => {
      const span = await evaluate(`document.querySelector('canvas').getBoundingClientRect().${dir[0] ? "width" : "height"} / 2`)
      for (let d = 10; d < span; d += 2) if ((await hoverLabel(cc[0] + dir[0] * d, cc[1] + dir[1] * d)) === label) return d + 10
      return null
    }
    const ax = (await along("Redimensionar largura", [1, 0])) ?? (await along("Redimensionar largura", [-1, 0]))
    const ay = (await along("Redimensionar profundidade", [0, 1])) ?? (await along("Redimensionar profundidade", [0, -1]))
    check(ax !== null && ay !== null, `resize Z (${view}): the plan handles are found, placing the corners`, JSON.stringify({ ax, ay }))
    const seen = []
    if (ax !== null && ay !== null) {
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        for (let dy = -36; dy <= 36; dy += 12) {
          for (let dx = -36; dx <= 36; dx += 12) {
            const at = [cc[0] + sx * ax + dx, cc[1] + sy * ay + dy]
            if ((await hoverLabel(...at)) === "Redimensionar altura") seen.push(at)
          }
        }
      }
    }
    check(ax !== null && ay !== null && seen.length === 0, `resize Z (${view}): no height handle at any corner`, JSON.stringify(seen.slice(0, 4)))
    await shot(name)
  }
  // The same projected anchor is probed before and after (4 u = external 28 mm).
  await evaluate("__s.click('Enquadrar em 3D')")
  await sleep(800)
  const c2 = await centre()
  const anchor = await findHeight([c2[0] + 170, c2[1] + 130], 130)
  check(!!anchor, "resize Z: the height handle is found again in the 3/4 view before the mm switch", JSON.stringify(anchor))
  const nearAnchor = async () => {
    const out = []
    for (const [dx, dy] of [[0, 0], [-6, 0], [6, 0], [0, -6], [0, 6]]) if ((await hoverLabel(anchor[0] + dx, anchor[1] + dy)) === "Redimensionar altura") out.push([dx, dy])
    return out
  }
  if (anchor) check((await nearAnchor()).length === 5, "resize Z: its anchor and the 6 px around it name it in units mode")
  await evaluate("__s.radio('Como medir a altura', 'Externa mm')")
  await evaluate("__s.settle()")
  await sleep(300)
  check(/Arraste uma alça para mudar a medida · altura em mm: edite no painel · Esc cancela/.test(await evaluate("__s.text()")), "resize Z: in mm mode the hint sends the height to the panel")
  if (anchor) {
    const left = await nearAnchor()
    const cursor = await evaluate("document.querySelector('canvas').style.cursor")
    check(left.length === 0 && cursor !== "ns-resize", "resize Z: no height handle in mm mode at the same projected anchor", JSON.stringify({ left, cursor }))
  }
  await shot("12c-resize-height-mm")
  await evaluate("__s.radio('Como medir a altura', 'Unidades')")
  await evaluate("__s.settle()")
  await sleep(300)
  if (anchor) check((await nearAnchor()).length === 5, "resize Z: back in units, the height handle is at the same anchor")
  await evaluate("__s.click('Selecionar')")
  await evaluate("__s.settle()")
}

async function tabText() {
  const mouse = async (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  const clickAt = async (x, y) => {
    await mouse("mouseMoved", x, y)
    await mouse("mousePressed", x, y)
    await mouse("mouseReleased", x, y)
  }
  const setValue = (selector, v) =>
    evaluate(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(String(v))}); i.dispatchEvent(new Event("input", { bubbles: true })) })()`)
  const textOf = (n) => `input[aria-label="Texto da etiqueta do compartimento ${n}"]`
  // A key at a time, the next a task later: a popover in the 3D view renders in its own React root after the
  // editor's, and a key typed before that root rendered would land on the old text.
  const typeInto = (selector, text) =>
    evaluate(`(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set
      const at = () => document.querySelector(${JSON.stringify(selector)})
      const lost = []
      let typed = ""
      set.call(at(), typed)
      at().dispatchEvent(new Event("input", { bubbles: true }))
      for (const ch of ${JSON.stringify(text)}) {
        await new Promise((r) => setTimeout(r, 0))
        typed = at().value + ch
        set.call(at(), typed)
        at().dispatchEvent(new Event("input", { bubbles: true }))
        if (at().value !== typed) lost.push(ch + "→" + at().value)
      }
      return lost
    })()`)
  const popoverInput = (n) => evaluate(`document.querySelector(${JSON.stringify(textOf(n))})?.value ?? null`)
  const tris = () => evaluate(`Number((__s.stats().match(/([\\d.]+) triângulos/) ?? [])[1]?.replace(/\\./g, "") ?? NaN)`)

  if (!(await evaluate("__s.button('Restaurar padrão').disabled"))) await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.radio('Etiqueta (padrão de todos os compartimentos)', 'Inteira')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Selecionar')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(600)
  const c = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  await clickAt(...c)
  await waitFor("/Compartimento 1/.test(__s.text())")
  await evaluate("__s.click('Dividir em 2 no eixo X')")
  await evaluate("__s.settle()")
  const blank = await tris()

  await evaluate("document.getElementById('campo-bin-tabText').scrollIntoView({ block: 'center' })")
  await setValue("#campo-bin-tabText", "Parafusos")
  await evaluate("__s.settle()")
  const withDefault = await tris()
  check(withDefault > blank && (await evaluate("__s.summary()")) === "", "the default tab text engraves both tabs (more triangles, no problem)", `${blank} → ${withDefault}`)

  await clickAt(c[0] - 70, c[1])
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(textOf(1))}))`)
  check((await popoverInput(1)) === "Parafusos" && !(await evaluate("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Usar padrão')")), "the popover shows the inherited default, without Usar padrão")
  await setValue(textOf(1), "Ímãs Ø6")
  await evaluate("__s.settle()")
  const own = await tris()
  check(own !== withDefault && (await popoverInput(1)) === "Ímãs Ø6", "typing an accented text in the popover changes the live mesh", `${withDefault} → ${own}`)
  await shot("12-tab-text-popover")
  await evaluate(`document.querySelector(${JSON.stringify(textOf(1))}).focus()`)
  await key("Escape", "Escape", 27)
  await waitFor("document.activeElement?.id === 'previa'")
  check((await popoverInput(1)) === null, "Escape in the label closes the compartment editor and focuses the preview")
  await clickAt(c[0] - 70, c[1])
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(textOf(1))}))`)
  check((await popoverInput(1)) === "Ímãs Ø6", "Escape preserves the edited label")
  await evaluate("__s.click('Usar padrão')")
  await evaluate("__s.settle()")
  check((await popoverInput(1)) === "Parafusos" && (await tris()) === withDefault, "Usar padrão goes back to the default text and mesh")
  await setValue(textOf(1), "Ímãs Ø6")
  await evaluate("__s.settle()")

  await evaluate("__s.radio('Altura das letras', 'mm')")
  await evaluate("__s.settle()")
  await setValue("#campo-bin-tabTextSize", 9)
  await waitFor("/o texto não cabe na etiqueta/.test(__s.summary())")
  const s2 = await evaluate("__s.summary()")
  check(/Compartimento \d: o texto não cabe na etiqueta\. Encurte o texto ou use até \d+(,\d)? mm\./.test(s2), "an overflowing fixed size is named in the summary", s2)
  // The page scrolls when the summary focuses a field.
  const inGroup = "document.getElementById('campo-bin-tabText').getBoundingClientRect().top - document.getElementById('sec-bin-etiqueta').getBoundingClientRect().top"
  const inputTop = await evaluate(inGroup)
  await openIssues()
  await evaluate(`[...document.querySelectorAll('[aria-label="Problemas da peça"] button')].find((b) => /não cabe na etiqueta/.test(b.textContent)).click()`)
  await waitFor("document.activeElement?.id === 'campo-bin-tabTextSize'")
  check(true, "the summary focuses the letter height field")
  await openIssues()
  const repair = await evaluate(`[...document.querySelectorAll('button')].map((b) => b.textContent.trim()).find((t) => /^Usar letras de \\d+(,\\d)? mm$/.test(t)) ?? ""`)
  check(!!repair, "the size that fits is offered as a repair", repair)
  await shot("12b-tab-text-overflow")
  await key("Escape", "Escape", 27)
  await evaluate("__s.radio('Altura das letras', 'Automático')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "automatic size clears it")
  const inputTop2 = await evaluate(inGroup)
  check(Math.abs(inputTop2 - inputTop) < 1, "the default text input stays put while validation changes", `${inputTop} → ${inputTop2}`)

  await clickAt(c[0] + 70, c[1])
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(textOf(2))}))`)
  const snapped = await typeInto(textOf(2), "Brocas ✓")
  check(snapped.length === 0, "a text typed key by key in the popover shows every key as it is typed", JSON.stringify(snapped))
  await waitFor("/não tem o caractere “✓”/.test(__s.summary())")
  const kept = await evaluate(`JSON.stringify({ value: document.querySelector(${JSON.stringify(textOf(2))})?.value ?? null, popovers: [...document.querySelectorAll('input[aria-label^="Texto da etiqueta do compartimento"]')].map((i) => i.getAttribute("aria-label")), focus: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName })`)
  check(JSON.parse(kept).value === "Brocas ✓", "an invalid text keeps its popover open (it is fixed there)", kept)
  await evaluate("__s.click('Fechar')")
  await waitFor(`!document.querySelector(${JSON.stringify(textOf(2))})`)
  await openIssues()
  await evaluate(`[...document.querySelectorAll('[aria-label="Problemas da peça"] button')].find((b) => /✓/.test(b.textContent)).click()`)
  await waitFor(`document.activeElement?.getAttribute("aria-label") === "Texto da etiqueta do compartimento 2"`)
  check(true, "the summary opens compartment 2's popover and focuses its text")
  const msg = await evaluate(`document.querySelector(${JSON.stringify(textOf(2))}).closest('.flex-col').innerText`)
  check(/não tem o caractere “✓”/.test(msg), "the popover shows the compartment's message under its text", msg.replace(/\n/g, " | "))
  await setValue(textOf(2), "Brocas")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "fixing the text clears it")

  await clickAt(c[0] - 70, c[1])
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(textOf(1))}))`)
  const beforeOff = await tris()
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Etiqueta do compartimento 1"]'); s.value = "none"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
  await evaluate("__s.settle()")
  check(!(await evaluate(`Boolean(document.querySelector(${JSON.stringify(textOf(1))}))`)) && (await tris()) < beforeOff && (await evaluate("__s.summary()")) === "", "the tab off: no text field, the text dormant, no problem")
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Etiqueta do compartimento 1"]'); s.value = ""; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
  await evaluate("__s.settle()")
  check((await popoverInput(1)) === "Ímãs Ø6" && (await tris()) === beforeOff, "the tab back: its own text comes back", String(await popoverInput(1)))

  await evaluate("__s.click('Fechar')")
  const ownCount = () => evaluate(`document.getElementById('campo-bin-tabText').closest('[data-slot=field]').innerText.match(/(\\d+) com texto próprio/)?.[1] ?? "0"`)
  check((await ownCount()) === "2", "two compartments have their own text", await ownCount())
  const twoComps = await tris()
  await evaluate("__s.click('Limpar divisórias')")
  await evaluate("__s.settle()")
  const afterClear = await ownCount()
  check(afterClear !== "2", "clearing the dividers prunes the removed compartment's text in the same change", afterClear)
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  await clickAt(c[0] + 70, c[1])
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(textOf(2))}))`)
  check((await ownCount()) === "2" && (await popoverInput(2)) === "Brocas" && (await tris()) === twoComps, "one undo brings the dividers and the compartment's text back", String(await popoverInput(2)))
  await shot("12c-tab-text")

  // 3 mm relief: these short labels take more than 1, their pockets well back from the front edge.
  await evaluate("document.getElementById('campo-bin-tabText').scrollIntoView({ block: 'center' })")
  check(
    await evaluate("Boolean(document.getElementById('campo-bin-tabTextDepth')) && !document.getElementById('campo-bin-tabTextRelief') && !document.getElementById('campo-bin-tabTextReliefGap')"),
    "engraved: the depth field, no relief nor gap"
  )
  await evaluate("__s.radio('Estilo do texto', 'Em relevo')")
  await evaluate("__s.settle()")
  const raised = await tris()
  check(
    raised !== twoComps && (await evaluate("__s.summary()")) === "" && (await evaluate("Boolean(document.getElementById('campo-bin-tabTextRelief')) && Boolean(document.getElementById('campo-bin-tabTextReliefGap')) && !document.getElementById('campo-bin-tabTextDepth')")),
    "Em relevo changes the live mesh and shows Altura do relevo and Folga em volta das letras",
    `${twoComps} → ${raised}`
  )
  await shot("12d-tab-text-raised")
  // A wider pocket has the same topology, so the triangle count may not move.
  await setValue("#campo-bin-tabTextReliefGap", 1)
  await evaluate("__s.settle()")
  check((await evaluate("document.getElementById('campo-bin-tabTextReliefGap').value")) === "1" && (await evaluate("__s.summary()")) === "", "Folga em volta das letras takes 1 mm")
  await setValue("#campo-bin-tabTextReliefGap", -1)
  await waitFor("/folga em volta das letras/.test(__s.summary())")
  check(true, "a negative gap is named in the summary")
  await setValue("#campo-bin-tabTextReliefGap", 0.45)
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "" && (await tris()) === raised, "the default gap brings the mesh back", String(await tris()))
  await setValue("#campo-bin-tabTextRelief", 3)
  await waitFor("/o relevo de 3 mm na etiqueta/.test(__s.summary())")
  const s3 = await evaluate("__s.summary()")
  check(/Compartimento \d: o relevo de 3 mm na etiqueta .*\. Use até \d,\d+ mm\./.test(s3), "a relief too high is named with its verified maximum", s3)
  await openIssues()
  await evaluate(`[...document.querySelectorAll('[aria-label="Problemas da peça"] button')].find((b) => /o relevo de 3 mm/.test(b.textContent)).click()`)
  await waitFor("document.activeElement?.id === 'campo-bin-tabTextRelief'")
  check(true, "the summary focuses the relief field")
  await openIssues()
  const fixRelief = await evaluate(`[...document.querySelectorAll('button')].map((b) => b.textContent.trim()).find((t) => /^Usar altura do relevo da etiqueta de \\d,\\d+ mm$/.test(t)) ?? ""`)
  check(!!fixRelief, "the relief that fits is offered as a repair", fixRelief)
  await shot("12e-tab-text-raised-too-high")
  await evaluate(`__s.click(${JSON.stringify(fixRelief)})`)
  await evaluate("__s.settle()")
  const fixedValue = await evaluate("document.getElementById('campo-bin-tabTextRelief').value")
  check((await evaluate("__s.summary()")) === "" && Number(String(fixedValue).replace(",", ".")) === Number(fixRelief.match(/(\d,\d+) mm$/)[1].replace(",", ".")), "the repair sets the relief and clears the error", fixedValue)
  await evaluate("__s.click('Desfazer')")
  await waitFor("/o relevo de 3 mm na etiqueta/.test(__s.summary())")
  check(true, "undo brings the error back (one step)")
  await evaluate("__s.click('Refazer')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "redo applies the repair again")

  downloads.clear()
  await evaluate("__s.click('Exportar 3MF')")
  const deadline = Date.now() + 60000
  let done = null
  while (Date.now() < deadline && !done) {
    done = [...downloads.values()].find((d) => d.state === "completed" && /\.3mf$/i.test(d.suggestedFilename ?? ""))
    if (!done) await sleep(100)
  }
  const head = done && existsSync(done.filePath) ? readFileSync(done.filePath).subarray(0, 4) : null
  check(!!head && head[0] === 0x50 && head[1] === 0x4b, "the labelled bin (raised text) exports a 3MF", JSON.stringify({ file: done?.suggestedFilename, state: done?.state }))
}

try {
  await waitFor("!!document.querySelector('[data-preview-stats]')", 20000)
  await checkPreviewControls(evaluate, check)
  await evaluate("__s.settle(600)")
  if (args["section-only"]) {
    await section()
  } else if (args["resize-only"]) {
    await resize()
    await resizeHeight()
  } else if (args["tab-text-only"]) {
    await tabText()
  } else {
  const warnOf = (field) => evaluate(`document.getElementById('campo-${field}')?.closest('[data-slot=field], div')?.parentElement?.innerText ?? ''`)

  await evaluate("__s.toggle('Tampa deslizante')")
  await evaluate("__s.settle()")
  await evaluate("__s.radio('Parede', 'Frente')")
  await evaluate("__s.toggle('Recorte em U nesta parede')")
  await waitFor("/corta o encaixe/.test(__s.summary())")
  const s1 = await evaluate("__s.summary()")
  check(/recorte.*frente.*tampa deslizante/i.test(s1), "the cutout is named in the summary", s1)
  // The summary must select the conflict's side first.
  await evaluate("__s.radio('Parede', 'Trás')")
  await waitFor(`/^Trás\\b/.test(document.querySelector('[aria-label="Parede"] [data-state=on]')?.textContent?.trim() ?? "")`)
  await evaluate(`document.querySelector('[aria-label="Parede"] [data-state=on]')?.focus()`)
  let reachedSummary = false
  for (let i = 0; i < 80; i++) {
    await key("Tab", "Tab", 9)
    const hit = await evaluate(`Boolean(document.activeElement?.matches('[data-slot=issue-trigger]') && /corta o encaixe/.test(document.activeElement?.textContent ?? ""))`)
    if (hit) {
      reachedSummary = true
      break
    }
  }
  check(reachedSummary, "Tab reaches the summary item")
  await key("Enter", "Enter", 13)
  await waitFor(`Boolean(document.activeElement?.closest('[aria-label="Problemas da peça"]'))`)
  await key("Enter", "Enter", 13)
  await waitFor("document.activeElement?.closest('[id^=campo-]')?.id === 'campo-bin-wallCutouts'")
  const a1 = await evaluate("({ id: document.activeElement?.closest('[id^=campo-]')?.id ?? document.activeElement?.id, tab: document.activeElement?.textContent?.trim() ?? '', selected: document.activeElement?.getAttribute('data-state') === 'on' || document.activeElement?.getAttribute('aria-checked') === 'true' || document.activeElement?.getAttribute('aria-pressed') === 'true', invalid: document.getElementById('campo-bin-wallCutouts')?.getAttribute('aria-invalid') })")
  check(a1.id === "campo-bin-wallCutouts" && a1.invalid === "true", "Enter focuses the cutouts field, aria-invalid", JSON.stringify(a1))
  check(/^Frente\b/.test(a1.tab) && a1.selected, "the conflict's side is selected and focused (Frente), not the side that was open", JSON.stringify(a1))
  await openIssues()
  const offered = await evaluate("[...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => /^Desligar/.test(t))")
  check(offered.includes("Desligar o recorte da parede frente") && offered.includes("Desligar a tampa deslizante"), "both repairs offered", offered.join(" | "))
  await shot("1-lid-cutout")
  await openIssues()
  await evaluate("__s.click('Desligar o recorte da parede frente')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "" && (await evaluate("__s.label('Tampa deslizante').getAttribute('aria-checked')")) === "true", "the repair turns the cutout off, keeps the lid")
  await evaluate("__s.click('Desfazer')")
  await waitFor("/corta o encaixe/.test(__s.summary())")
  check(/corta o encaixe/.test(await evaluate("__s.summary()")), "undo brings the conflict back (one step)")
  await evaluate("__s.click('Refazer')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "redo applies it again")
  await evaluate("__s.toggle('Tampa deslizante')")
  await evaluate("__s.settle()")

  await evaluate("__s.radio('Etiqueta (padrão de todos os compartimentos)', 'Inteira')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Sólido (sem cavidade)')")
  await evaluate("__s.settle()")
  const b2 = await evaluate("__s.text()")
  check(/Inativo no modo sólido: a caixa sólida não leva etiqueta/.test(b2), "label tab dormant in solid mode")
  check((await evaluate("__s.summary()")) === "", "no error for the dormant label")
  await evaluate("document.getElementById('campo-bin-solid')?.scrollIntoView({block:'center'})")
  await shot("2-solid-dormant")
  check(
    (await evaluate("__s.label('Sólido (sem cavidade)').getAttribute('aria-describedby') ?? ''")).includes("campo-bin-solid-estado"),
    "the solid switch is described by what it leaves inactive"
  )
  const solidStats = await evaluate("__s.stats()")
  await evaluate("__s.radio('Piso', 'Econômico')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.stats()")) !== solidStats && /ponte de até 19,6 mm/.test(await evaluate("__s.text()")), "solid bin shows the bridge span and a new preview")
  check(/faixa fixa de 4 mm/.test(await evaluate("__s.text()")) && !(await evaluate("!!document.getElementById('campo-bin-recessRim')")), "bed contact is fixed at 4 mm")
  check(/rebaixo de 4 mm de profundidade/.test(await evaluate("__s.text()")) && !(await evaluate("!!document.getElementById('campo-bin-recessDepth')")), "whole feet have a fixed 4 mm recess")
  await evaluate("__s.radio('Subdivisão do pé', '½')")
  await evaluate("__s.settle()")
  check(/rebaixo de 3 mm de profundidade.*ponte de até 0,6 mm/.test(await evaluate("__s.text()")) && (await evaluate("__s.summary()")) === "", "half feet have a fixed 3 mm recess")
  await evaluate("__s.radio('Subdivisão do pé', 'Pé inteiro')")
  await evaluate("__s.settle()")
  check(/ponte de até 19,6 mm/.test(await evaluate("__s.text()")), "returning to whole feet restores the bridge span")
  // By keyboard: Enter on the action, focus returns to the solid switch (not to the page).
  await evaluate("__s.button('Desativar modo sólido').focus()")
  await key("Enter", "Enter", 13)
  await evaluate("__s.settle()")
  check((await evaluate("__s.label('Sólido (sem cavidade)').getAttribute('aria-checked')")) === "false", "'Desativar modo sólido' turns solid off")
  check((await evaluate("document.activeElement?.id ?? document.activeElement?.tagName")) === "campo-bin-solid", "focus returns to the solid switch", await evaluate("document.activeElement?.id || document.activeElement?.tagName"))
  check((await evaluate("document.querySelector('[aria-label=\"Etiqueta (padrão de todos os compartimentos)\"] [data-state=on]')?.textContent ?? ''")) === "Inteira", "the label value came back")
  await evaluate("__s.radio('Etiqueta (padrão de todos os compartimentos)', 'Nenhuma')")
  await evaluate("__s.settle()")

  await evaluate("__s.radio('Piso', 'Leve (pés ocos)')")
  await evaluate("__s.toggle('Tampa deslizante')")
  await evaluate("__s.toggle('Fundo arredondado')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Sólido (sem cavidade)')")
  await waitFor("/piso leve/.test(__s.summary()) && /tampa deslizante/.test(__s.summary()) && /fundo arredondado/.test(__s.summary())")
  const s2 = await evaluate("__s.summary()")
  await openIssues()
  const fixes = await evaluate("[...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => /^(Usar o piso maciço|Desligar a tampa deslizante|Desligar o fundo arredondado)$/.test(t))")
  check(/piso leve/.test(s2) && /tampa deslizante/.test(s2) && /fundo arredondado/.test(s2), "solid conflicts listed together", s2.replace(/\n/g, " | "))
  check(fixes.includes("Usar o piso maciço") && fixes.includes("Desligar a tampa deslizante") && fixes.includes("Desligar o fundo arredondado"), "each conflict has its own repair", fixes.join(" | "))
  await shot("2b-solid-conflicts")
  await evaluate("__s.click('Usar o piso maciço')")
  await waitFor("!/piso leve/.test(__s.summary()) && /tampa deslizante/.test(__s.summary())")
  const afterFix = await evaluate("__s.summary()")
  check(!/piso leve/.test(afterFix) && /tampa deslizante/.test(afterFix), "clearing one removes it and leaves the others visible", afterFix.replace(/\n/g, " | "))
  await evaluate("__s.toggle('Sólido (sem cavidade)')")
  await evaluate("__s.toggle('Tampa deslizante')")
  await evaluate("__s.toggle('Fundo arredondado')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "back to a valid bin")

  await evaluate("__s.num('Largura', 1)")
  await evaluate("__s.num('Profundidade', 1)")
  // The newest edit is the screw, so the repair that keeps it (the floor) comes first.
  await evaluate("__s.num('Topo do piso (z)', 5.6)")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Thumbscrew central')")
  await waitFor("/thumbscrew/.test(__s.summary())")
  check(/Sobrariam 0,85 mm sobre o furo do thumbscrew/.test(await evaluate("__s.summary()")), "the roof error")
  await openIssues()
  const repairs3 = await evaluate("[...document.querySelectorAll('[data-slot=popover-content] button')].map((b) => b.textContent.trim()).filter((t) => /^(Usar|Desligar)/.test(t))")
  check(repairs3[0] === "Usar topo do piso de 5,65 mm" && repairs3.includes("Desligar o thumbscrew"), "the floor repair ranks before turning the screw off", repairs3.join(" | "))
  await evaluate("document.getElementById('campo-bin-floorTop')?.scrollIntoView({block:'center'})")
  await shot("3-thumbscrew-roof")
  await evaluate("__s.click('Usar topo do piso de 5,65 mm')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "the floor repair clears it")
  await evaluate("__s.toggle('Thumbscrew central')")
  await evaluate("__s.num('Topo do piso (z)', 7)")
  await evaluate("__s.settle()")

  await evaluate("__s.num('Topo do piso (z)', 30)")
  await evaluate("__s.settle()")
  check(/Piso limitado a 21 mm pela altura \(pedido: 30 mm\)/.test(await evaluate("__s.text()")) && (await evaluate("__s.summary()")) === "", "floor cap note, no error")
  await evaluate("document.getElementById('campo-bin-floorTop')?.scrollIntoView({block:'center'})")
  await shot("4-floor-cap")
  await evaluate("__s.num('Topo do piso (z)', 7)")
  await evaluate("__s.settle()")

  await evaluate("__s.num('Espessura da parede', 0.6)")
  await evaluate("__s.settle()")
  const t5 = await evaluate("__s.text()")
  check(/A parede mede 0,6 mm, abaixo de 2 perímetros com bico de 0,4 mm/.test(t5) && (await evaluate("__s.summary()")) === "", "thin wall warns without blocking")
  await evaluate("document.getElementById('campo-bin-wallThickness')?.scrollIntoView({block:'center'})")
  await shot("5-thin-wall")

  await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Tampa deslizante')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Recortes')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(500)
  const canvas = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()")
  const mouse = async (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  // The lid lies in front of the bin, below it on screen.
  let rim = null
  const cx = canvas.x + canvas.w / 2
  for (let y = canvas.y + canvas.h - 20; y > canvas.y + 100 && !rim; y -= 3) {
    await mouse("mouseMoved", cx, y)
    if ((await evaluate("document.querySelector('canvas').style.cursor")) === "pointer") rim = [cx, y]
  }
  check(!!rim, "the front rim is found by hovering")
  const dialog = "document.querySelector('[role=dialog][aria-label^=\"Recorte:\"]')"
  if (rim) {
    await mouse("mousePressed", ...rim)
    await mouse("mouseMoved", rim[0] + 40, rim[1])
    await mouse("mouseMoved", ...rim)
    await mouse("mouseReleased", ...rim)
    await sleep(300)
    check(!(await evaluate(`Boolean(${dialog})`)), "a drag back to its start pixel does not select the rim")
    // OrbitControls emits start on the press.
    await mouse("mouseMoved", ...rim)
    await mouse("mousePressed", ...rim)
    await mouse("mouseReleased", ...rim)
    await waitFor(`Boolean(${dialog})`)
    check((await evaluate(`${dialog}.getAttribute('aria-label')`)) === "Recorte: Parede frente", "a stationary rim click enables and selects the front cutout")
    await waitFor("/corta o encaixe/.test(__s.summary())")
    await sleep(400)
    const inv = await evaluate(`({ dialog: Boolean(${dialog}), disable: Boolean(${dialog}?.querySelector('button[aria-label="Desativar recorte"]')), panel: Boolean(${dialog}?.querySelector('button[aria-label="Abrir no painel"]')), label: /Parâmetros inválidos: mostrando a última peça válida/.test(__s.text()) })`)
    check(inv.dialog && inv.disable && inv.panel && inv.label, "the invalid cutout keeps its floating bar (Desativar, Abrir no painel) over the last valid mesh", JSON.stringify(inv))
    await shot("6-invalid-cutout")
    await evaluate("__s.click('Desfazer')")
    await sleep(300)
    check(!(await evaluate(`Boolean(${dialog})`)), "undo hides the popover (the cutout is off again)")

    // The undo dropped the 3D selection, so no popover appears.
    await evaluate("__s.radio('Parede', 'Frente')")
    await evaluate("__s.toggle('Recorte em U nesta parede')")
    await waitFor("/corta o encaixe/.test(__s.summary())")
    await sleep(300)
    check(!(await evaluate(`Boolean(${dialog})`)), "the selection dropped by undo does not come back when the cutout is enabled again")
    await evaluate("__s.click('Ver problema')")
    await waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Limpar destaque')")
    await evaluate(`(() => { window.__draws = 0; for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) for (const m of ["drawElements", "drawArrays"]) { const f = C.prototype[m]; C.prototype[m] = function (...a) { window.__draws++; return f.apply(this, a) } } })()`)
    await sleep(2500)
    await evaluate("window.__draws = 0")
    await sleep(900)
    const draws = await evaluate("window.__draws")
    check(draws === 0, "an idle highlight stops rendering (draw calls in 900 ms)", String(draws))
    await evaluate("__s.label('Topo do piso (z)').focus()")
    await key("Escape", "Escape", 27)
    await sleep(200)
    check(!/Limpar destaque/.test(await evaluate("__s.text()")), "Escape in a text field clears the highlight")
    await evaluate("__s.click('Ver problema')")
    await waitFor("/Limpar destaque/.test(__s.text())")
    await openIssues()
    await evaluate("__s.click('Desligar o recorte da parede frente')")
    await evaluate("__s.settle()")
    await evaluate("__s.click('Desfazer')")
    await waitFor("/corta o encaixe/.test(__s.summary())")
    await sleep(300)
    check(!/Limpar destaque/.test(await evaluate("__s.text()")), "after repair and undo the highlight stays cleared")
    await mouse("mouseMoved", ...rim)
    await mouse("mousePressed", ...rim)
    await mouse("mouseReleased", ...rim)
    await waitFor(`Boolean(${dialog})`)
    await tab("Base")
    await tab("Caixa")
    await evaluate("__s.settle()")
    check(!(await evaluate(`Boolean(${dialog})`)), "Caixa → Base → Caixa drops the cutout selection")
  }

  await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Selecionar')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(500)
  const c7 = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()")
  const mouse7 = async (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, page)
  await mouse7("mouseMoved", ...c7)
  await mouse7("mousePressed", ...c7)
  await mouse7("mouseReleased", ...c7)
  await waitFor("/Compartimento 1/.test(__s.text())")
  const opened = await evaluate(`(() => {
    let panel = [...document.querySelectorAll("button")].find((button) => /^Adicionar bolsão$/.test(button.textContent.trim()))
    while (panel && !/^Compartimento 1\\b/.test(panel.innerText)) panel = panel.parentElement
    return panel?.innerText ?? ""
  })()`)
  check(opened !== "" && !/bolsão livre|piso precisa/i.test(opened), "opening the compartment popover shows no pocket problem", opened.slice(0, 200))
  await evaluate("__s.click('Adicionar bolsão')")
  await waitFor("/precisa estar em pelo menos 10,65 mm/.test(__s.text())")
  const note = await evaluate("[...document.querySelectorAll('[role=status]')].map((n) => n.innerText).find((t) => /piso/.test(t)) ?? ''")
  check(/bolsão.*5 mm.*profundidade/i.test(note) && !/bolsão livre \d/i.test(note), "the refusal is about the pocket being added", note)
  const fixButtons = await evaluate("[...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => / e adicionar$/.test(t))")
  check(fixButtons.includes("Usar topo do piso de 10,65 mm e adicionar") && fixButtons.some((t) => /^Reduzir a profundidade do bolsão para/.test(t)), "both verified fixes offered", fixButtons.join(" | "))
  await shot("7-pocket-fixes")
  await evaluate("__s.click('Usar topo do piso de 10,65 mm e adicionar')")
  await evaluate("__s.settle()")
  const after7 = await evaluate("({ mode: [...document.querySelectorAll('[aria-label=\"Modo do 3D\"] button')].find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent.trim(), floor: __s.label('Topo do piso (z)').value, summary: __s.summary() })")
  check(after7.mode === "Bolsões" && after7.floor === "10,65" && after7.summary === "", "the fix raises the floor and adds the pocket, valid, in Bolsões", JSON.stringify(after7))
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.label('Topo do piso (z)').value")) === "7", "one undo takes both back")

  await evaluate("__s.click('Divisórias')")
  await sleep(300)
  await mouse7("mouseMoved", c7[0], c7[1] - 300)
  await sleep(200)
  await mouse7("mousePressed", ...c7)
  await mouse7("mouseReleased", ...c7)
  await evaluate("__s.settle()")
  check(/Compartimentos \(2\)/.test(await evaluate("__s.text()")), "a click with no hover before it splits the compartment")
  await shot("8-divider-by-click")
  await mouse7("mouseMoved", c7[0], c7[1] - 60)
  await sleep(200)
  await mouse7("mouseMoved", c7[0], c7[1] - 60)
  await mouse7("mousePressed", c7[0], c7[1] - 60)
  await mouse7("mouseReleased", c7[0], c7[1] - 60)
  const popover = `document.querySelector('[aria-label="Modo da divisória"]')`
  await waitFor(`Boolean(${popover})`, 5000).catch(() => {})
  check(await evaluate(`Boolean(${popover}?.closest("canvas, main"))`), "a click on a divider opens its popover")

  await evaluate("__s.click('Restaurar padrão')")
  await evaluate("__s.settle()")
  await evaluate("__s.click('Selecionar')")
  await evaluate("__s.click('Vista de cima')")
  await sleep(500)
  await mouse7("mouseMoved", ...c7)
  await mouse7("mousePressed", ...c7)
  await mouse7("mouseReleased", ...c7)
  await waitFor("/Compartimento 1/.test(__s.text())")
  await evaluate("__s.click('Adicionar bolsão')")
  await waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Usar topo do piso de 10,65 mm e adicionar')")
  await evaluate("__s.click('Usar topo do piso de 10,65 mm e adicionar')")
  await evaluate("__s.settle()")
  const editor = `document.querySelector('[role=dialog][aria-label="Medidas: Bolsão livre 1"]')`
  await waitFor(`Boolean(${editor})`)
  check(/Círculo/.test(await evaluate(`${editor}.innerText`)), "selecting a free pocket opens its 3D editor")
  await evaluate("__s.click('Abrir no painel')")
  await waitFor(`Boolean(document.querySelector('#sec-bin-bolsoes input[aria-label="X"]'))`)
  const field = (sel) => `document.querySelector(${JSON.stringify(sel)})`
  const pocketState = () =>
    evaluate(`({ d: Number(${field('[aria-label="Diâmetro do bolsão (mm)"]')}?.value.replace(',', '.')), panel: Number(${field('#sec-bin-bolsoes input[aria-label="Ø"]')}?.value.replace(',', '.')), x: Number(${field('#sec-bin-bolsoes input[aria-label="X"]')}?.value.replace(',', '.')), y: Number(${field('#sec-bin-bolsoes input[aria-label="Y"]')}?.value.replace(',', '.')), mode: [...document.querySelectorAll('[aria-label="Modo do 3D"] button')].find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent.trim(), editor: Boolean(${editor}) })`)
  const s0 = await pocketState()
  check(s0.d === 10 && s0.panel === 10 && s0.mode === "Bolsões", "the editor and the panel show the same Ø", JSON.stringify(s0))
  await shot("9-pocket-editor")
  const cursorAt = async (x, y) => {
    await mouse7("mouseMoved", x, y)
    return evaluate("document.querySelector('canvas').style.cursor")
  }
  const findHandle = async () => {
    for (let dx = 4; dx < 160; dx += 2) if ((await cursorAt(c7[0] + dx, c7[1])) === "ew-resize") return [c7[0] + dx, c7[1]]
    return null
  }
  const dragFrom = async (from, dx, dy, beforeRelease) => {
    await mouse7("mouseMoved", ...from)
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: from[0], y: from[1], button: "left", buttons: 1, clickCount: 1 }, page)
    for (let i = 1; i <= 6; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0] + (dx * i) / 6, y: from[1] + (dy * i) / 6, button: "left", buttons: 1 }, page)
    await sleep(100)
    if (beforeRelease) await beforeRelease()
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: from[0] + dx, y: from[1] + dy, button: "left", buttons: 0, clickCount: 1 }, page)
    await evaluate("__s.settle()")
  }
  const handle = await findHandle()
  check(!!handle, "the selected pocket shows a width handle on its +X side (resize cursor)")
  if (handle) {
    let editorDuringDrag = null
    await dragFrom(handle, 30, 0, async () => {
      editorDuringDrag = await evaluate(`Boolean(${editor})`)
    })
    const s1 = await pocketState()
    check(s1.d > 10 && Number.isInteger(s1.d * 2) && s1.panel === s1.d && s1.x === s0.x && s1.y === s0.y, "dragging the handle grows the Ø in 0,5 mm steps, centre fixed", JSON.stringify(s1))
    check(editorDuringDrag === false && s1.editor && s1.mode === "Bolsões", "the editor hides during the drag and comes back, mode kept", JSON.stringify({ editorDuringDrag, s1 }))
    await evaluate("__s.click('Desfazer')")
    await evaluate("__s.settle()")
    check((await pocketState()).d === 10, "one undo takes the whole handle drag back")
    await evaluate("__s.click('Refazer')")
    await evaluate("__s.settle()")
    check((await pocketState()).d === s1.d, "redo applies it again")
    const h2 = await findHandle()
    if (h2) {
      await dragFrom(h2, 30, 0, () => key("Escape", "Escape", 27))
      const s2 = await pocketState()
      check(s2.d === s1.d && s2.editor, "Escape during a handle drag reverts it (the editor stays)", JSON.stringify(s2))
      const back = await findHandle()
      check(!!back, "the handle is found again after Escape")
      if (back) {
        await dragFrom(back, 0, 0, async () => {
          for (const dx of [24, 0]) {
            await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: back[0] + dx, y: back[1], button: "left", buttons: 1 }, page)
          }
        })
        check((await pocketState()).d === s1.d, "returning the handle to its press pixel restores the initial measure")
      }
      await evaluate("__s.click('Desfazer')")
      await evaluate("__s.settle()")
      check((await pocketState()).d === 10, "neither Escape nor a drag back to the initial measure adds an undo step")
    } else check(false, "the handle is found again after the resize")
    await dragFrom(c7, 30, 0)
    const s3 = await pocketState()
    check(s3.x > s0.x && s3.y === s0.y && s3.d === 10, "dragging the body moves the pocket, size kept", JSON.stringify(s3))
    await evaluate("__s.click('Desfazer')")
    await evaluate("__s.settle()")
    const h3 = await findHandle()
    await dragFrom([c7[0] - 220, c7[1] + 120], 90, -40)
    const s4 = await pocketState()
    check(s4.x === s0.x && s4.d === 10 && !!h3 && (await cursorAt(...h3)) !== "ew-resize", "a drag on empty space orbits (the handle left its pixel), nothing edited", JSON.stringify(s4))
    await evaluate("__s.click('Vista de cima')")
    await sleep(500)
  }
  const setNum = (label, v) =>
    evaluate(`(() => { const i = ${field(`[aria-label="${label}"]`)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(String(v))}); i.dispatchEvent(new Event("input", { bubbles: true })) })()`)
  await setNum("Diâmetro do bolsão (mm)", 0)
  await waitFor("/Parâmetros inválidos: mostrando a última peça válida/.test(__s.text())")
  const inv9 = await evaluate(`${editor}?.innerText ?? ""`)
  check(/A largura do bolsão livre 1 deve ser maior que 0\./.test(inv9), "the invalid draft keeps the editor with its message", inv9.replace(/\n/g, " | "))
  await shot("9b-pocket-invalid")
  await setNum("Diâmetro do bolsão (mm)", 12)
  await evaluate("__s.settle()")
  const ok9 = await evaluate(`({ editor: ${editor}?.innerText ?? "", banner: /Parâmetros inválidos/.test(__s.text()), summary: __s.summary() })`)
  check(!/deve ser maior/.test(ok9.editor) && !ok9.banner && ok9.summary === "", "fixing it in the editor clears the message", JSON.stringify(ok9))
  await setNum("Profundidade do bolsão (mm)", 4)
  await waitFor(`${field('#sec-bin-bolsoes input[aria-label="Fundo"]')}?.value === "4"`)
  await evaluate("__s.click('Desfazer')")
  await waitFor(`${field('[aria-label="Profundidade do bolsão (mm)"]')}?.value === "5"`)
  check((await pocketState()).d === 12, "the depth field shares history with the panel and undoes independently of diameter")
  await evaluate(`[...document.querySelectorAll('#sec-bin-bolsoes button')].find((b) => b.textContent.trim() === 'Remover').click()`)
  await evaluate("__s.settle()")
  await evaluate("__s.click('Encher este compartimento com bolsões')")
  await evaluate("__s.settle()")
  await evaluate(`(() => { const s = ${field('#sec-bin-bolsoes [aria-label="Bolsões a editar"]')}; s.value = [...s.options].find((o) => o.value.startsWith("fill:")).value; s.dispatchEvent(new Event("change", { bubbles: true })) })()`)
  const grid = `document.querySelector('[role=dialog][aria-label="Medidas: Grade do compartimento 1"]')`
  await waitFor(`Boolean(${grid})`)
  const g1 = await evaluate(`${grid}.innerText`)
  check(/Vale para as \d+ cópias da grade/.test(g1) && (await evaluate("__s.summary()")) === "", "a grid's editor says it changes every copy", g1.replace(/\n/g, " | "))
  await setNum("Diâmetro do bolsão (mm)", 200)
  await waitFor(`/não gera nenhum bolsão/.test(${grid}?.innerText ?? "")`)
  const g2 = await evaluate(`${grid}.innerText`)
  check(/Nenhum bolsão cabe no compartimento 1/.test(g2), "a grid that places nothing keeps its editor and its message", g2.replace(/\n/g, " | "))
  await shot("9c-pocket-grid-empty")
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check(/Vale para as \d+ cópias da grade/.test(await evaluate(`${grid}?.innerText ?? ""`)), "undo brings the copies back")

  await section()
  await resize()
  await resizeHeight()
  await tabText()
  }
} catch (e) {
  errors.push(String(e))
  console.log("FAIL", e)
  await shot("error").catch(() => {})
} finally {
  ws.close()
  // Chromium may write to its profile late: wait for exit, then retry removal.
  const exited = new Promise((r) => chrome.once("exit", r))
  chrome.kill()
  await Promise.race([exited, sleep(5000)])
  server.close()
  rmSync(userDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
console.log(errors.length ? `\n${errors.length} check(s) failed` : "\nall checks passed")
process.exit(errors.length ? 1 : 0)
