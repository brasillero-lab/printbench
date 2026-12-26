#!/usr/bin/env node
// Drives the library navigation (systems, parts, search, favorites, recents, saved old links) in the production build over CDP.
//   TMPDIR=/var/tmp node scripts/smoke-nav.mjs [--no-build] [--chargers]
import { spawn, spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { serveApp } from "./app-server.mjs"

const root = resolve(import.meta.dirname, "..")
const { values: args } = parseArgs({
  options: {
    chargers: { type: "boolean", default: false },
    "no-build": { type: "boolean", default: false },
  },
})
const chromePath = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!args["no-build"]) {
  const b = spawnSync("pnpm", ["build"], { cwd: root, stdio: "inherit" })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const server = await serveApp()
const base = `${server.origin}`

const userDir = mkdtempSync(join(tmpdir(), "pb-smoke-nav-"))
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
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id)
    pending.delete(m.id)
    if (m.error) reject(new Error(m.error.message))
    else resolve(m.result)
  }
})
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
  })

const { targetId } = await send("Target.createTarget", { url: `${base}/` })
const { sessionId: page } = await send("Target.attachToTarget", { targetId, flatten: true })
await send("Page.enable", {}, page)
await send("Runtime.enable", {}, page)

const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, page)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const waitFor = async (expr, timeout = 15000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    const v = await evaluate(expr)
    if (v) return v
    await sleep(60)
  }
  throw new Error(`timeout waiting for: ${expr}`)
}

const failures = []
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`)
  if (!ok) failures.push(`${label}${detail ? `: ${detail}` : ""}`)
}

const crumb = () => evaluate(`document.querySelector('nav[aria-label="Caminho da peça"]')?.innerText.replace(/\\s+/g, " ").trim() ?? ""`)
const editorOpen = (label) => `document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === ${JSON.stringify(label)} && Boolean(document.querySelector('[data-slot="workbench"] canvas'))`
const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const key = async (k, code, keyCode, modifiers = 0) => {
  for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: keyCode, modifiers }, page)
}

if (args.chargers) {
  const { smokeChargers } = await import("./smoke-chargers.mjs")
  await smokeChargers({ evaluate, send, page, click, key, waitFor, check, userDir })
  ws.close()
  cleanup()
  process.exit(failures.length ? 1 : 0)
}

// 1. Home → system → part → breadcrumb back, all client-side links.
await waitFor(`document.querySelector(".pb-section") !== null`)
check((await evaluate(`document.title`)) === "printbench · Geradores 3D", "the home is the library", await evaluate(`document.title`))
await evaluate(`window.__spa = true`)
await click('.pb-posters a[href="/painel/"]')
await waitFor(`location.pathname === "/painel/" && document.querySelector(".pb-title h1")?.innerText.includes("Painel perfurado")`)
await click('.pb-tile a[href="/painel/prateleira/"]')
await waitFor(editorOpen("Prateleira"))
const shelfCrumb = await crumb()
const headerH = await evaluate(`Math.round(document.querySelector('header').getBoundingClientRect().height)`)
check(shelfCrumb === "Painel perfurado Prateleira" && !/SKÅDIS|IKEA/.test(await evaluate(`document.querySelector("header").innerText`)), "the panel editor's breadcrumb uses the neutral name", shelfCrumb)
check(headerH <= 46, "the editor header stays single-row (<=46px) at 1920px", `${headerH}px`)
check(await evaluate(`!document.querySelector('[data-slot="tool-rail"]') && !document.querySelector('[role="tablist"][aria-label="Peça"]')`), "the editor has no tool rail or part tabs")
await click('nav[aria-label="Caminho da peça"] a[href="/painel/"]')
await waitFor(`location.pathname === "/painel/" && Boolean(document.querySelector(".pb-tiles"))`)
await click('.pb-header a[aria-label^="printbench"]')
await waitFor(`location.pathname === "/" && document.querySelector(".pb-posters") !== null`)
check(await evaluate(`window.__spa === true`), "library and editor links navigate without reloading the page")

// 2. Ctrl+K focuses the search; a single match opens with Enter, here a configurable Gridfinity model.
await key("k", "KeyK", 75, 2)
check(await evaluate(`document.activeElement === document.querySelector('.pb-search input')`), "Ctrl+K focuses the library search")
await evaluate(`(() => {
  const inp = document.querySelector('.pb-search input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(inp, "tomada")
  inp.dispatchEvent(new Event("input", { bubbles: true }))
})()`)
await waitFor(`document.querySelectorAll(".pb-tile").length === 1`)
await key("Enter", "Enter", 13)
await waitFor(editorOpen("Porta-carregadores"), 30000)
const model = await evaluate(`location.pathname + " | " + document.body.innerText.includes("Folga por lado")`)
check(model === "/gridfinity/porta-carregadores/ | true", "Enter on the only result opens the charger holder with its own controls", model)

// 3. Favorites and recents survive a reload, under the keys saved before the move.
await click('nav[aria-label="Caminho da peça"] a[href="/gridfinity/"]')
await waitFor(`location.pathname === "/gridfinity/" && Boolean(document.querySelector(".pb-tiles"))`)
await click('.pb-tile button[aria-label="Favoritar Tampa"]')
await send("Page.navigate", { url: `${base}/favoritos/` }, page)
await waitFor(`location.pathname === "/favoritos/" && document.querySelector(".pb-content")?.getAttribute("aria-busy") === "false"`)
const favorites = await evaluate(`[...document.querySelectorAll(".pb-tile h3")].map((h) => h.textContent.trim()).join(",")`)
check(favorites === "Tampa" && (await evaluate(`localStorage.getItem("printbench:prototipos:favoritos")`)) === "lid", "a starred part is listed in Favoritos after a reload", favorites)
await send("Page.navigate", { url: `${base}/recentes/` }, page)
await waitFor(`location.pathname === "/recentes/" && document.querySelector(".pb-content")?.getAttribute("aria-busy") === "false"`)
const recents = await evaluate(`[...document.querySelectorAll(".pb-tile h3")].map((h) => h.textContent.trim()).join(",")`)
check(recents === "Porta-carregadores,Prateleira", "opened parts are listed in Recentes, newest first", recents)

// 4. Saved links from the old pages land on the canonical address.
for (const [from, to, label] of [
  ["/sofa/?part=chain", "/sofa/aba-articulada/", "Aba articulada"],
  ["/skadis/?part=shelf", "/painel/prateleira/", "Prateleira"],
  ["/skadis/", "/painel/", null],
  ["/gridfinity/?part=lid", "/gridfinity/tampa/", "Tampa"],
  ["/v1/opengrid/teste-de-encaixe/", "/opengrid/teste-de-encaixe/", "Teste de encaixe"],
  ["/gridfinity/porta-bits", "/gridfinity/", null],
  ["/v1/gridfinity/porta-pendrives", "/gridfinity/", null],
  ["/gridfinity/porta-pilhas/", "/gridfinity/", null],
  ["/v1/gridfinity/porta-cartoes/", "/gridfinity/", null],
  ["/v1/", "/", null],
]) {
  await send("Page.navigate", { url: base + from }, page)
  await waitFor(`location.pathname === ${JSON.stringify(to)} && !location.search && ${label ? editorOpen(label) : `Boolean(document.querySelector(".pb-title"))`}`, 30000)
  check(true, `${from} forwards to ${to}`)
}

// The skip links move the focus and leave the history alone, so going back from the library reopens the editor.
await send("Page.navigate", { url: `${base}/letras/chaveiro/` }, page)
await waitFor(editorOpen("Chaveiro"), 30000)
const steps = await evaluate("history.length")
for (const [label, id] of [["parâmetros", "parametros"], ["prévia", "previa"], ["exportação", "exportar"]]) {
  await evaluate(`document.querySelector('a[href="#${id}"]').focus()`)
  await key("Enter", "Enter", 13)
  await send("Input.dispatchKeyEvent", { type: "char", text: "\r" }, page)
  await waitFor(`document.activeElement.id === "${id}"`)
  check(await evaluate(`history.length === ${steps} && !location.hash`), `the skip link to ${label} moves the focus without a step in the history`)
}
// From the end of the page at 200% zoom, the form comes to its start.
await send("Emulation.setDeviceMetricsOverride", { width: 640, height: 360, deviceScaleFactor: 1, mobile: false }, page)
await evaluate(`scrollTo(0, document.documentElement.scrollHeight), document.querySelector('a[href="#parametros"]').focus({ preventScroll: true })`)
await key("Enter", "Enter", 13)
await send("Input.dispatchKeyEvent", { type: "char", text: "\r" }, page)
await waitFor(`Math.abs(document.getElementById("parametros").getBoundingClientRect().top) < 40`)
check(true, "the skip link to parâmetros brings the start of the form into sight")
// An address saved with a skip link.
await send("Page.navigate", { url: `${base}/letras/chaveiro/?s=1#exportar` }, page)
await waitFor(editorOpen("Chaveiro") + ' && location.search === "?s=1" && !location.hash', 30000)
await waitFor('document.activeElement.id === "exportar" && document.activeElement.getBoundingClientRect().top < innerHeight')
check(true, "a saved skip link focuses and reveals the destination")
await send("Emulation.clearDeviceMetricsOverride", {}, page)
await click('.pb-crumbs a[href="/"], header a[href="/"]')
await waitFor(`location.pathname === "/" && document.querySelector(".pb-posters") !== null`)
await evaluate("history.back()")
await waitFor(editorOpen("Chaveiro"), 30000)
check(true, "going back once from the library reopens the editor, also from a saved skip link")

// At 200% zoom the page scrolls, also from over the form.
for (const [width, height, scroller] of [[640, 360, "document.scrollingElement"], [720, 450, "document.scrollingElement"], [390, 844, `document.querySelector('[data-slot="inspector-body"]')`]]) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, page)
  await sleep(300)
  const at = JSON.parse(await evaluate(`(() => { const h = document.querySelector('[data-slot="section-header"]'); h.scrollIntoView({ block: "center" }); const r = h.getBoundingClientRect(); return JSON.stringify([r.x + 40, r.y + r.height / 2]) })()`))
  const top = await evaluate(`${scroller}.scrollTop`)
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: 200 }, page)
  await waitFor(`${scroller}.scrollTop > ${top} + 50`)
  await sleep(300)
  const next = await evaluate(`${scroller}.scrollTop`)
  await evaluate(`document.querySelector('[data-slot="inspector-body"] button[aria-label="Coração"]').focus({ preventScroll: true })`)
  await key("PageDown", "PageDown", 34)
  await waitFor(`${scroller}.scrollTop > ${next} + 50`)
  check(true, `the wheel and Page Down over the form scroll at ${width} × ${height}`)
}
// Where the panel scrolls around the form, both reach the export button.
for (const [width, height] of [[844, 390], [960, 540]])
  for (const by of ["wheel", "Page Down"]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, page)
    await sleep(300)
    const [x, y] = JSON.parse(await evaluate(`(() => {
      const body = document.querySelector('[data-slot="inspector-body"]')
      document.getElementById("parametros").scrollTop = 0
      body.scrollTop = ${width === 960 ? "body.scrollHeight" : "0"}
      body.querySelector('button[aria-label="Coração"]').focus({ preventScroll: true })
      const r = body.getBoundingClientRect()
      return JSON.stringify([r.x + 40, r.y + r.height / 2])
    })()`))
    const inSight = `Math.round(document.querySelector("#exportar [data-export]").getBoundingClientRect().bottom) <= innerHeight`
    const atEnd = '((p) => p.scrollTop + p.clientHeight >= p.scrollHeight - 1)(document.getElementById("parametros"))'
    if (width === 960) check(!(await evaluate(atEnd)), "the panel has room to scroll after the inner form ends")
    const reached = width === 960 ? atEnd : inSight
    let tries = 0
    while (!(await evaluate(reached)) && tries++ < 25) {
      if (by === "wheel") await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 300 }, page)
      else await key("PageDown", "PageDown", 34)
      await sleep(250)
    }
    check(tries > 0 && await evaluate(reached) && await evaluate(inSight), `the ${by} over the form reaches the export button at ${width} × ${height}`)
  }
await send("Emulation.clearDeviceMetricsOverride", {}, page)

// 5. Gridfinity drafts, undo and the Conjunto stay with the tab while parts open and close in it.
await send("Page.navigate", { url: `${base}/gridfinity/` }, page)
await waitFor(`location.pathname === "/gridfinity/" && Boolean(document.querySelector(".pb-tiles"))`)
const heavy = await evaluate(`performance.getEntriesByType("resource").map((e) => e.name).filter((n) => /\\.wasm|worker/i.test(n)).join(",")`)
check(heavy === "", "the Gridfinity catalog loads no geometry worker or WASM", heavy)
await evaluate(`window.__spa = "gridfinity"`)
const field = (label) => `[...document.querySelectorAll("label")].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}))?.control`
const width = () => evaluate(`${field("Largura")}?.value ?? ""`)
const typeMeasure = (label, v) => evaluate(`(() => { const i = ${field(label)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(String(v))}); i.dispatchEvent(new Event("input", { bubbles: true })) })()`)
const typeWidth = (v) => typeMeasure("Largura", v)
const button = (label) => `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(label)} || b.textContent.trim() === ${JSON.stringify(label)})`
const toCatalog = async () => {
  await click('nav[aria-label="Caminho da peça"] a[href="/gridfinity/"]')
  await waitFor(`location.pathname === "/gridfinity/" && Boolean(document.querySelector(".pb-tiles"))`)
}
const openTile = async (href, label) => {
  await click(`.pb-tile a[href="${href}"]`)
  await waitFor(editorOpen(label), 30000)
  await waitFor(`Boolean(${field("Largura")})`)
}
await openTile("/gridfinity/caixa/", "Caixa")
const binStart = await width()
await typeWidth(4)
await waitFor(`${field("Largura")}.value === "4" && !${button("Desfazer")}.disabled`)
await toCatalog()
await openTile("/gridfinity/base/", "Base")
const plateStart = await width()
await typeWidth(5)
await waitFor(`${field("Largura")}.value === "5"`)
await toCatalog()
await openTile("/gridfinity/caixa/", "Caixa")
check((await width()) === "4" && (await evaluate(`!${button("Desfazer")}.disabled`)), "Caixa → catálogo → Base → Caixa keeps the Caixa draft and its undo", await width())
await evaluate(`${button("Desfazer")}.click()`)
await waitFor(`${field("Largura")}.value === ${JSON.stringify(binStart)}`)
await evaluate(`${button("Refazer")}.click()`)
await waitFor(`${field("Largura")}.value === "4"`)
check(true, "undo and redo still walk the Caixa history after the round trip")
await toCatalog()
await openTile("/gridfinity/base/", "Base")
check((await width()) === "5" && plateStart !== "5", "the Base draft survives too", `${plateStart} → ${await width()}`)

// A Base and a Caixa share the Conjunto across routes.
await evaluate(`${button("Adicionar cópia ao conjunto")}.click()`)
await waitFor(`document.body.innerText.includes("adicionada ao conjunto")`)
await toCatalog()
await openTile("/gridfinity/caixa/", "Caixa")
await evaluate(`${button("Adicionar cópia ao conjunto")}.click()`)
await waitFor(`document.body.innerText.includes("adicionada ao conjunto")`)
await typeWidth(6)
await waitFor(`${field("Largura")}.value === "6"`)
await toCatalog()
await openTile("/gridfinity/tampa/", "Tampa")
const openEntry = async (n) => {
  await evaluate(`${button("Abrir o conjunto")}.click()`)
  await waitFor(`document.querySelectorAll('[role="dialog"] button[aria-label="Abrir no editor"]').length >= 2`)
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button[aria-label="Abrir no editor"]')].at(${n}).click()`)
}
await openEntry(-1)
await waitFor(`location.pathname === "/gridfinity/caixa/" && ${editorOpen("Caixa")}`)
check((await crumb()) === "Gridfinity Caixa" && (await width()) === "4", "opening a Caixa from the Conjunto on the Tampa moves the address and breadcrumb to it", `${await crumb()} · ${await width()}`)
await evaluate(`${button("Desfazer")}.click()`)
await waitFor(`${field("Largura")}.value === "6"`)
await evaluate(`${button("Refazer")}.click()`)
await waitFor(`${field("Largura")}.value === "4"`)
check(true, "undo after opening from the Conjunto returns to the Caixa draft it replaced")
await toCatalog()
await openTile("/gridfinity/base/", "Base")
await typeWidth(3)
await waitFor(`${field("Largura")}.value === "3"`)
await openEntry(-1)
await waitFor(`location.pathname === "/gridfinity/caixa/" && ${editorOpen("Caixa")}`)
check((await width()) === "4", "the set opens the Caixa from Base at its own address")
await evaluate(`history.back()`)
await waitFor(editorOpen("Base"), 30000)
check((await width()) === "3", "going back preserves the Base draft", await width())
check(await evaluate(`window.__spa === "gridfinity"`), "every Gridfinity step stayed in the same page load")
await evaluate(`localStorage.clear()`)

// The editor view checks below run on the Caixa.
await send("Page.navigate", { url: `${base}/gridfinity/caixa/` }, page)
await waitFor(editorOpen("Caixa"))
const draftNotice = `document.querySelector('[data-slot="draft-notice"]')`
await waitFor(`Boolean(${draftNotice})`)
check((await width()) === "4" && await evaluate(`${button("Desfazer")}.disabled`), "reloading offers the Caixa draft without its old undo history")
await evaluate(`${button("Começar do zero")}.click()`)
await waitFor(`!${draftNotice} && ${field("Largura")}.value === ${JSON.stringify(binStart)}`)
await evaluate(`${button("Desfazer")}.click()`)
await waitFor(`${field("Largura")}.value === "4"`)
check(await evaluate(`${button("Desfazer")}.disabled`), "one undo recovers the discarded draft and nothing older")

await send("Page.reload", {}, page)
await waitFor(`Boolean(${draftNotice})`)
const widthTop = () => evaluate(`${field("Largura")}.getBoundingClientRect().top`)
const beforeEdit = await widthTop()
await typeWidth(5)
await waitFor(`!${draftNotice} && ${field("Largura")}.value === "5"`)
check((await widthTop()) === beforeEdit, "editing dismisses the draft notice without moving the field")
await click('button[data-slot="field-reset"][aria-label^="Restaurar Largura para"]')
await waitFor(`${field("Largura")}.value === ${JSON.stringify(binStart)}`)
await evaluate(`${button("Desfazer")}.click()`)
await waitFor(`${field("Largura")}.value === "5"`)
check(true, "restoring a single field is an undo step separate from typing")
await evaluate(`${button("Desfazer")}.click()`)
await waitFor(`${field("Largura")}.value === "4"`)

// 6. 3D toolbar zones and top summary never overlap or clip (timing panel closed and open) across desktop widths
await waitFor(`Boolean(document.querySelector('[data-preview-stats]'))`)
for (const [w, h] of [[580, 700], [700, 600], [767, 700], [1280, 480], [1024, 850], [1071, 850], [1072, 850], [1100, 850], [1280, 850], [1384, 850], [1440, 900], [1624, 900], [1920, 1080]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }, page)
  await sleep(150)
  for (const openStats of [false, true]) {
    await evaluate(`(() => {
      const trigger = document.querySelector('[data-preview-stats]')
      const isOpen = trigger?.getAttribute('aria-expanded') === 'true'
      if (trigger && isOpen !== ${openStats}) trigger.click()
    })()`)
    await sleep(120)
    const layout = await evaluate(`(() => {
      const names = ["Visualização", "Modo do 3D", "Câmera"]
      const rects = names.map((n) => {
        const el = document.querySelector(\`[aria-label="\${n}"]\`)
        const r = el.getBoundingClientRect()
        return { n, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }
      })
      const overlaps = []
      const main = document.querySelector('main').getBoundingClientRect()
      const bar = document.querySelector('[data-slot="preview-controls"]').getBoundingClientRect()
      if (bar.left < main.left || bar.right > main.right || bar.bottom > main.bottom || main.bottom - bar.bottom > 20)
        overlaps.push("footer outside preview")
      if (main.width >= 850 && rects.some(r => r.top !== rects[0].top)) overlaps.push("toolbar wrapped")
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i], b = rects[j]
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
            overlaps.push(a.n + "×" + b.n)
          }
        }
      }
      const trigger = document.querySelector('[data-preview-stats]')
      const statsBox = trigger?.parentElement
      const summaryValues = document.querySelector('[data-slot="part-summary-values"]')
      const sr = statsBox?.getBoundingClientRect()
      const hr = summaryValues?.getBoundingClientRect()
      if (innerHeight <= 540 || innerWidth < 768) {
        const stage = document.querySelector('[data-slot="preview-stage"]').getBoundingClientRect()
        if (Math.abs(document.querySelector("canvas").getBoundingClientRect().height - stage.height) > 1)
          overlaps.push("empty space below canvas")
        if (sr.right > main.right - (innerWidth < 768 ? 80 : 110)) overlaps.push("timings cover axes")
        if (bar.top < document.querySelector("canvas").getBoundingClientRect().bottom) overlaps.push("footer covers short scene")
      }
      const hudVisible = Boolean(hr && hr.width > 0 && hr.height > 0)
      const summaryOverflow = hudVisible && summaryValues ? Math.max(0, summaryValues.scrollWidth - summaryValues.clientWidth) : 0
      if (sr && hr && sr.width > 0 && hr.width > 0 && sr.left < hr.right && sr.right > hr.left && sr.top < hr.bottom && sr.bottom > hr.top) {
        overlaps.push("PreviewStats×PartSummary")
      }
      return {
        rects,
        overlaps,
        hudVisible,
        summaryOverflow,
        statsRight: sr ? Math.round(sr.right) : 0,
        hudLeft: hr ? Math.round(hr.left) : 0,
        hudRight: hr ? Math.round(hr.right) : 0,
      }
    })()`)
    const label = openStats ? "open" : "closed"
    check(
      layout.hudVisible && layout.overlaps.length === 0 && layout.summaryOverflow === 0,
      `toolbar zones and HUD summary stay clean at ${w}×${h} (stats ${label})`,
      `hudVisible=${layout.hudVisible} summaryOverflow=${layout.summaryOverflow} statsRight=${layout.statsRight} hud=${layout.hudLeft}-${layout.hudRight} overlaps=${JSON.stringify(layout.overlaps)}`
    )
  }
}
await evaluate(`(() => {
  const trigger = document.querySelector('[data-preview-stats]')
  if (trigger?.getAttribute('aria-expanded') === 'true') trigger.click()
})()`)

await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false }, page)
await click('button[aria-label="Plano de corte"]')
await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Plano de corte"]')`)
await sleep(200)
check(await evaluate(`(() => {
  const panel = document.querySelector('[role="dialog"][aria-label="Plano de corte"]').getBoundingClientRect()
  return [...document.querySelectorAll('[data-slot="preview-controls"] button')].every(b => b.getBoundingClientRect().top >= panel.bottom)
})()`), "the cut panel opens above every docked toolbar button")
await key("Escape", "Escape", 27)
await click('button[aria-label="Plano de corte"]')

const fieldLayout = () => evaluate(`(() => {
  const body = document.querySelector('[data-slot="inspector-body"]')
  const input = ${field("Altura")}
  return JSON.stringify([input.getBoundingClientRect().top, body.clientHeight, body.scrollWidth, document.getElementById("exportar").getBoundingClientRect().top])
})()`)
const originalHeight = await evaluate(`${field("Altura")}.value`)
for (const w of [320, 1440]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: 850, deviceScaleFactor: 1, mobile: false }, page)
  await sleep(150)
  const before = await fieldLayout()
  await typeMeasure("Altura", 0)
  await waitFor(`!!document.querySelector('[data-slot="issue-trigger"]') && ${field("Altura")}.getAttribute('aria-invalid') === 'true'`)
  const invalid = await fieldLayout()
  await typeMeasure("Altura", originalHeight)
  await waitFor(`!document.querySelector('[data-slot="issue-trigger"]')`)
  const after = await fieldLayout()
  check(before === invalid && before === after, `validation leaves the field, form and export dock in place at ${w}px`, [before, invalid, after].join(" → "))
}

// 7. Header Mesa button turns amber (data-bed-overflow="true") when the piece exceeds the bed
await evaluate(`localStorage.setItem('printbench:mesa', JSON.stringify({ bedWidth: 50, bedDepth: 50 }))`)
await send("Page.reload", {}, page)
await waitFor(editorOpen("Caixa"))
const overflowBtn = await waitFor(`document.querySelector('button[data-bed-overflow="true"]')?.getAttribute('aria-label') ?? ""`)
check(
  overflowBtn.includes("peça maior que a mesa") && await evaluate(`(() => {
    const button = document.querySelector('button[data-bed-overflow="true"]')
    const swatch = document.createElement("span")
    swatch.style.color = "var(--warning)"
    document.body.appendChild(swatch)
    const matches = getComputedStyle(button).color === getComputedStyle(swatch).color
    swatch.remove()
    return matches
  })()`),
  "header Mesa button marks bed overflow in amber when piece exceeds bed",
  JSON.stringify(overflowBtn)
)
await evaluate(`localStorage.removeItem('printbench:mesa')`)
await send("Emulation.clearDeviceMetricsOverride", {}, page)

// Compare the same landmarks across short and scrollable library pages.
await send("Page.navigate", { url: base + "/" }, page)
await waitFor('document.querySelector(".pb-posters") !== null')
await evaluate("document.fonts.ready.then(() => true)")
const libraryWidths = [1440, 1024, 768, 390, 320]
const headerFits = `(() => {
  const header = document.querySelector(".pb-header")
  const brand = header.querySelector('a[aria-label^="printbench"]')
  const nav = header.querySelector(".pb-links")
  const github = header.querySelector('a[href="https://github.com/brasillero-lab/printbench"]')
  const coffee = header.querySelector('a[href="https://buymeacoffee.com/brasillero"]')
  const theme = header.querySelector('button[aria-label="Alternar tema"]')
  const box = (el) => el.getBoundingClientRect()
  const external = (link, name) => link?.target === "_blank" && link.relList.contains("noopener")
    && link.relList.contains("noreferrer") && link.querySelector("span")?.textContent === name
    && link.textContent.includes("abre em nova aba")
  if (!external(github, "GitHub") || !external(coffee, "Apoiar")) return false
  const mobile = innerWidth < 768
  const visible = (el) => el?.getBoundingClientRect().width > 1
  if (!visible(coffee.querySelector("span")) || !visible(github.querySelector("svg"))) return false
  if (visible(github.querySelector("span")) !== (innerWidth >= 768)
    || visible(coffee.querySelector("svg")) !== (innerWidth >= 360)) return false
  const style = getComputedStyle(coffee)
  if (style.backgroundColor !== "rgb(255, 221, 0)" || style.color !== "rgb(0, 0, 0)") return false

  const clickable = (el) => {
    const { left, right, top, width, height } = box(el)
    return width > 0 && height > 0 && left >= 0 && right <= document.documentElement.clientWidth
      && el.contains(document.elementFromPoint(left + width / 2, top + height / 2))
  }
  const row = [brand, theme, github, coffee]
  const links = [...nav.querySelectorAll("a")]
  const center = (el) => box(el).top + box(el).height / 2
  const aligned = (items) => items.every((el, i) =>
    clickable(el) && Math.abs(center(items[0]) - center(el)) < 1
      && (i === 0 || box(items[i - 1]).right <= box(el).left)
  )
  if (!aligned(row) || !aligned(links) || links.length !== 3) return false
  if (!mobile) return box(nav).left >= box(brand).right && box(nav).right <= box(theme).left
  return box(nav).top >= box(coffee).bottom && [theme, github, coffee].every(el => box(el).height >= 36)
    && links.every(el => Math.abs(box(el).width - box(nav).width / 3) < 1)
})()`
for (const theme of ["dark", "light"]) {
  if (!await evaluate(`document.documentElement.classList.contains("${theme}")`)) {
    await click('.pb-header button[aria-label="Alternar tema"]')
    await waitFor(`document.documentElement.classList.contains("${theme}")`)
  }
  for (const width of [1920, ...libraryWidths, 993, 992, 767, 640, 385, 375, 374, 360, 359]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 1080, deviceScaleFactor: 1, mobile: false }, page)
    check(await evaluate(headerFits), `GitHub and Buy Me a Coffee fit the ${theme} header and open in new tabs at ${width}px`)
  }
}
for (const width of libraryWidths) {
  await send("Emulation.setDeviceMetricsOverride", { width, height: 850, deviceScaleFactor: 1, mobile: false }, page)
  const positions = []
  const systems = ["gridfinity", "opengrid", "painel", "sofa", "moveis", "letras"]
  for (const name of [...systems, "favoritos", "recentes", ""]) {
    const path = name ? "/" + name + "/" : "/"
    await evaluate(`document.querySelector('a[href="${path}"]').click()`)
    await waitFor(`location.pathname === "${path}" && !!document.querySelector(".pb-title")`)
    const layout = await evaluate(`(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect()
      const brand = box(".pb-header a")
      const title = box(".pb-title h1")
      const search = box(".pb-search")
      return {
        anchors: [brand.left, brand.top, title.left, title.top, search.left, search.top, search.width, box(".pb-content").top],
        overflow: document.body.scrollWidth > document.documentElement.clientWidth,
      }
    })()`)
    positions.push(layout)
    if (name === "gridfinity") {
      const intro = await evaluate(`(() => {
        const panel = document.querySelector(".pb-explainer")
        const trays = panel.querySelectorAll(".pb-trays")
        const links = [...panel.querySelectorAll('a[data-slot="badge"][target="_blank"]')]
        return document.body.innerText.includes("Zack Freedman")
          && trays.length === 2 && trays[0].childElementCount === 4 && trays[1].childElementCount === 1
          && links.length === 2 && links.some(a => a.hostname === "www.youtube.com") && links.some(a => a.hostname === "gridfinity.xyz")
          && links.every(a => a.offsetWidth && a.querySelector("svg") && a.getBoundingClientRect().right <= panel.getBoundingClientRect().right)
      })()`)
      check(intro, `Gridfinity illustration, credit and badge links fit at ${width}px`)
    }
    if (name === "opengrid" || name === "painel" || name === "sofa" || name === "moveis" || name === "letras") {
      const intro = await evaluate(`(() => {
        const panel = document.querySelector(".pb-explainer")
        const links = [...panel.querySelectorAll('a[data-slot="badge"]')]
        const diagram = panel.querySelector(".pb-grid-example svg")
        const validLink = (a) => {
          if (location.pathname === "/moveis/") return a.pathname === "/moveis/puxador-de-alca/"
          if (location.pathname === "/letras/") return ["/letras/letreiro/", "/letras/chaveiro/"].includes(a.pathname)
          if (location.pathname === "/sofa/") return a.pathname === "/sofa/bandeja/"
          if (location.pathname === "/painel/") {
            return document.querySelector("h1").innerText.includes("Painel perfurado") && a.pathname === "/painel/corpo-de-prova/"
          }
          return a.target === "_blank" || a.pathname === "/opengrid/teste-de-encaixe/"
        }
        return diagram?.getBoundingClientRect().width > 0 && links.length > 0
          && links.every(validLink)
          && links.every(a => a.offsetWidth && a.querySelector("svg") && a.getBoundingClientRect().right <= panel.getBoundingClientRect().right)
      })()`)
      check(intro, `${name} illustration and badge links fit at ${width}px`)
    }
    if (systems.includes(name)) {
      await evaluate(`document.querySelector('.pb-links a[href="/"]').click()`)
      await waitFor('document.querySelector(".pb-posters") !== null')
    }
  }
  const stable = positions.every(({ anchors, overflow }) =>
    !overflow && anchors.every((value, i) => Math.abs(value - positions[0].anchors[i]) < 1)
  )
  check(stable, `library navigation, title, search and content stay aligned at ${width}px`, stable ? "" : JSON.stringify(positions))
}

// 8. The same studio opens from the gallery bookmark and every part route.
await send("Page.navigate", { url: base + "/editores/" }, page)
await waitFor(`location.pathname === "/gridfinity/base/" && ${editorOpen("Base")}`)
check(await evaluate(`!document.querySelector('select[aria-label="Versão do editor"]')`), "the old gallery link opens the Base without a layout switcher")
const searchInput = `document.querySelector('#parametros input[aria-label="Buscar nas seções"]')`
const changedToggle = `[...document.querySelectorAll('#parametros button[aria-pressed]')].find(b => b.textContent.startsWith("Alteradas"))`
const searchSections = (value) => evaluate(`(() => {
  const input = ${searchInput}
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)})
  input.dispatchEvent(new Event("input", { bubbles: true }))
})()`)
await typeWidth(6)
await waitFor(`${field("Largura")}.value === "6"`)
const stackedGroups = `(() => {
  const body = document.querySelector('[data-slot="inspector-body"]')
  const first = document.getElementById("sec-base-grade").getBoundingClientRect()
  const second = document.getElementById("sec-base-tipo").getBoundingClientRect()
  return first.width > 0 && first.width === second.width && first.left === second.left
    && second.top > first.bottom && body.scrollWidth === body.clientWidth
})()`
check(await evaluate(stackedGroups), "the studio shows the full form in one column at 320px")
await evaluate(`document.querySelector('[data-slot="inspector-body"]').scrollTop = 100`)
check(await evaluate(`(() => {
  const title = document.querySelector('#sec-base-grade [data-slot="section-header"]')
  const body = title.closest('[data-slot="inspector-body"]')
  return body.scrollTop > 0 && Math.abs(title.getBoundingClientRect().top - body.getBoundingClientRect().top) < 1
})()`), "the studio keeps the current group heading visible while scrolling")
check(await evaluate(`(() => {
  const input = ${searchInput}
  const changed = ${changedToggle}
  const bar = input.closest("label").parentElement
  return input?.placeholder === "Buscar nas seções" && changed?.innerText.includes("Alteradas · 1")
    && bar.scrollWidth === bar.clientWidth && input.getBoundingClientRect().top < document.querySelector('[data-slot="inspector-body"]').getBoundingClientRect().top
})()`), "the studio keeps the search and modified section count visible at 320px")
await evaluate(`${changedToggle}.click()`)
await waitFor(`document.getElementById('sec-base-grade').offsetWidth > 0 && !document.getElementById('sec-base-tipo').offsetWidth`)
await searchSections("divisao")
await waitFor(`!!${button("Mostrar todas")}`)
await evaluate(`${button("Mostrar todas")}.click()`)
await waitFor(stackedGroups)
check(await evaluate(`${searchInput}.value === "" && ${changedToggle}.getAttribute('aria-pressed') === 'false'`), "the studio clears a search with no modified matches")
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, page)
const rightPanel = `(() => {
  const panel = document.getElementById("parametros").getBoundingClientRect()
  const scene = document.getElementById("previa").getBoundingClientRect()
  return scene.left === 0 && panel.left >= scene.right && panel.right === innerWidth
})()`
await waitFor(rightPanel)
check(await evaluate(stackedGroups), "the studio stacks groups on the right at desktop width")
await searchSections("divisao")
await waitFor(`document.getElementById('sec-base-divisao').offsetWidth > 0 && !document.getElementById('sec-base-grade').offsetWidth`)
await searchSections("")
await waitFor(stackedGroups)
check(await evaluate(`!${button("Desfazer")}.disabled && ${field("Largura")}.value === "6"`), "search keeps the draft and undo history")

const sizingBox = `document.getElementById("campo-baseplate-sizing")`
const initialWidth = await evaluate(`${sizingBox}.getBoundingClientRect().width`)
await evaluate(`(() => {
  const control = ${sizingBox}.querySelector('[data-state=on]')
  const body = control.closest('[data-slot="inspector-body"]')
  const title = document.querySelector('#sec-base-grade [data-slot="section-header"]')
  control.focus({ preventScroll: true })
  body.scrollTop += control.getBoundingClientRect().top - title.getBoundingClientRect().top - 14
})()`)
await sleep(100)
check(await evaluate(`(() => {
  const control = document.activeElement
  const title = document.querySelector('#sec-base-grade [data-slot="section-header"]')
  const item = control.getBoundingClientRect()
  const y = title.getBoundingClientRect().bottom - 10
  return control.matches('[data-slot="toggle-group-item"]') && item.top < y && y < item.bottom
    && title.contains(document.elementFromPoint(item.left + item.width / 2, y))
})()`), "the sticky title covers a focused segment while scrolling")
await evaluate(`document.querySelector('[data-slot="inspector-body"]').scrollTop = 0`)
await evaluate(`${button("Por gaveta")}.click()`)
await waitFor(`!!document.querySelector('#campo-baseplate-fitWidth')`)
const aligned = `(() => {
  return ["sizing", "drawerFill", "alignX", "alignY"].every(name => {
    const group = document.getElementById("campo-baseplate-" + name)
    if (!group) return false
    const parent = group.closest('[data-parameter-subgroup], [data-parameter-group]')
    const bounds = parent.getBoundingClientRect()
    const style = getComputedStyle(parent)
    const left = bounds.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth)
    const right = bounds.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth)
    const box = group.getBoundingClientRect()
    const slot = group.parentElement.querySelector('[data-slot="choice-heading"] [data-slot="field-reset"]')?.getBoundingClientRect()
    return slot && slot.bottom <= box.top && Math.abs(slot.right - box.right) < 1 && Math.abs(right - box.right) < 1
      && Math.abs(box.left - left) < 1
  })
})()`
const typeDepth = (v) => evaluate(`(() => {
  const i = document.querySelector('#campo-baseplate-fitDepth')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, String(${v}))
  i.dispatchEvent(new Event("input", { bubbles: true }))
})()`)
await typeWidth(413)
await typeDepth(468)
await waitFor(`!!document.getElementById('campo-baseplate-alignY')`)
check(await evaluate(`${aligned} && ${sizingBox}.getBoundingClientRect().width === ${initialWidth}`), "drawer selectors fill their parent with the reset slot above")
await evaluate(`${button("Direita")}.click()`)
await waitFor(`!!document.querySelector('[aria-label^="Restaurar Alinhamento em X"]')`)
check(await evaluate(aligned), "changing alignment leaves the selectors in place")
await click('button[aria-label^="Restaurar Alinhamento em X"]')
await waitFor(`document.querySelector('#campo-baseplate-alignX [data-state="on"]').textContent === "Centro"`)
check(await evaluate(`document.activeElement.matches('#campo-baseplate-alignX [data-state="on"]') && ${aligned}`), "reset returns focus to the full-width selector")
await typeDepth(84)
await typeWidth(280)
await waitFor(`!!document.querySelector('#campo-baseplate-alignX')`)
await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 820, deviceScaleFactor: 1, mobile: false }, page)
await searchSections("margem")
await waitFor(`document.getElementById('sec-base-grade').offsetWidth > 0 && !document.getElementById('sec-base-tipo').offsetWidth`)
check(await evaluate(`(() => {
  const body = document.querySelector('[data-slot="inspector-body"]').getBoundingClientRect()
  const margins = document.querySelector('[data-slot="plate-margins"]').getBoundingClientRect()
  const heading = document.querySelector('#sec-base-grade [data-slot="section-header"]').getBoundingClientRect()
  return margins.top >= heading.bottom && margins.bottom <= body.bottom + 1
})()`), "the studio scrolls the margins into view below the sticky heading at 320px")
await searchSections("bordas")
check(await evaluate(`(() => {
  const margins = document.querySelector('#sec-base-grade [data-slot="plate-margins"]')
  return margins?.querySelector('#campo-baseplate-alignX')?.offsetWidth > 0
    && !margins.querySelector('#campo-baseplate-alignY')
    && margins.querySelector('[aria-label="Realçar margens no 3D"]')?.getAttribute("aria-pressed") === "true"
})()`), "margem and bordas find the margins subgroup with the 3D toggle and only the axis with space to distribute")
await waitFor(`document.querySelector("[data-preview-stats]") !== null`)
await evaluate(`${button("Manual")}.click()`)
await typeWidth(120)
await waitFor(`!!${button("Ver problema")}`)
await searchSections("divisao")
await waitFor(`!document.getElementById('sec-base-grade').offsetWidth`)
await evaluate(`${button("Ver problema")}.click()`)
await waitFor(`document.activeElement.id === "campo-baseplate-cellsX"`)
check(await evaluate(`${stackedGroups} && ${searchInput}.value === ""`), "the studio clears a filter to reveal and focus a hidden invalid drawer count")

const picker = `document.querySelector('select[aria-label="Trocar de peça"]')`
await evaluate(`(() => {
  const select = ${picker}
  select.value = "/opengrid/placa/"
  select.dispatchEvent(new Event("change", { bubbles: true }))
})()`)
await waitFor(`location.pathname === "/opengrid/placa/" && ${editorOpen("Placa")}`)
check(await evaluate(`${picker}.value === location.pathname && Boolean(${searchInput})`), "the part picker opens another system in the studio and follows the route")

// Without a browser: how the proxy picks the language, and what caches may keep.
const request = async (path, headers = {}) => {
  const res = await fetch(base + path, { headers, redirect: "manual" })
  const html = await res.text()
  return { status: res.status, lang: html.match(/<html lang="([^"]+)"/)?.[1], cache: res.headers.get("cache-control"), to: res.headers.get("location"), cookie: res.headers.get("set-cookie") ?? "" }
}
check((await request("/gridfinity/caixa/", { "accept-language": "en-US,en;q=0.9" })).lang === "en", "an English browser gets English")
check((await request("/gridfinity/caixa/", { "accept-language": "fr" })).lang === "pt-BR", "any other language falls back to pt-BR")
check((await request("/", { "accept-language": "en", cookie: "NEXT_LOCALE=pt-BR" })).lang === "pt-BR", "the saved choice beats the browser's language")
check((await request("/")).cache === "private, no-store" && (await request("/generators/bin.webp")).cache !== "private, no-store", "no cache keeps a page, images are cached as usual")
const prefixed = await request("/en/gridfinity/caixa/")
check(prefixed.status === 307 && prefixed.to?.endsWith("/gridfinity/caixa/") && !prefixed.to.includes("/en/") && prefixed.cookie.includes("NEXT_LOCALE=en"), "an address with a language sets it and drops the prefix", JSON.stringify(prefixed))
check((await request("/gridfinity/caixa/extra/")).status === 404, "an address past a part is a 404")
check((await request("/gridfinity/porta-pilhas/extra/")).status === 404, "an address past a retired part is a 404")
check((await request("/unknown/porta-pilhas/")).status === 404, "a retired slug under another prefix is a 404")
const pastMcp = await request("/mcp/extra/")
check(pastMcp.status === 404 && pastMcp.cache === "private, no-store", "an address past the MCP server is a 404 that no cache keeps", JSON.stringify(pastMcp))

// What crawlers and agents read: every page in the sitemap has its own head tags and a Markdown version.
const site = "https://printbench.dev"
const read = async (path, headers = {}) => {
  const r = await fetch(base + path, { headers })
  return { status: r.status, type: r.headers.get("content-type") ?? "", link: r.headers.get("link") ?? "", cache: r.headers.get("cache-control"), text: await r.text() }
}
const robots = await read("/robots.txt")
check(robots.status === 200 && robots.text.includes(`Sitemap: ${site}/sitemap.xml`) && robots.text.includes("Content-Signal: search=yes, ai-input=yes, ai-train=no"), "robots.txt points to the sitemap and states how the content may be used")
const sitemap = (await read("/sitemap.xml")).text
const addresses = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
check(addresses.length === 29 && addresses.every((url) => url.startsWith(`${site}/`)), "the sitemap lists the home, the systems, the parts and the site pages", String(addresses.length))
check([...sitemap.matchAll(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/g)].length === addresses.length, "every page in the sitemap has the day it last changed")
const broken = (await Promise.all(addresses.map(async (url) => {
  const path = url.slice(site.length)
  const [html, markdown] = await Promise.all([read(path), read(path, { accept: "text/markdown", "accept-language": "en" })])
  const ok = html.status === 200 && html.type.startsWith("text/html") && /<meta name="description" content="[^"]{20,}"/.test(html.text)
    && html.text.includes(`<link rel="canonical" href="${url}"/>`) && html.text.includes(`<link rel="alternate" type="text/markdown" href="${site}/md${path}"/>`)
    && markdown.status === 200 && markdown.type.startsWith("text/markdown") && markdown.cache === "private, no-store" && markdown.text.startsWith("# ") && !/[ãõç]|\bpeça\b/i.test(markdown.text)
  return ok ? null : path
}))).filter(Boolean)
check(broken.length === 0, "every page in the sitemap has a description, a canonical address and uncached Markdown in the language asked for", broken.join(" "))
check((await read("/favoritos/", { accept: "text/markdown" })).type.startsWith("text/html"), "a page without a Markdown version still answers with HTML")
const llms = await read("/llms.txt")
check(llms.status === 200 && llms.text.startsWith("# printbench\n") && addresses.slice(1).every((url) => llms.text.includes(`](${url.replace(site, `${site}/md`)})`)), "llms.txt links the Markdown of every page in the sitemap")
check(llms.text.split("\n## ")[0].includes("Accept: text/markdown"), "llms.txt explains the Markdown versions before its lists of links")
const front = await read("/")
check(front.link.includes('</llms.txt>; rel="describedby"') && front.link.includes('</md/>; rel="alternate"'), "the home's Link header points to llms.txt and its Markdown", front.link)
const graph = JSON.parse(front.text.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? "{}")["@graph"] ?? []
check(graph.map((node) => node["@type"]).join() === "Organization,WebSite,WebApplication,ItemList", "the home carries its structured data", graph.map((node) => node["@type"]).join())

// An agent outside the browser goes from the domain to the MCP server and searches it.
const catalog = await read("/.well-known/ai-catalog.json")
const cardPath = JSON.parse(catalog.text).entries[0].url.slice(site.length)
const [card, wellKnownCard] = await Promise.all([read(cardPath), read("/.well-known/mcp/server-card.json")])
const mcpPath = JSON.parse(card.text).remotes[0].url.slice(site.length)
check(catalog.type === "application/ai-catalog+json" && card.type === "application/mcp-server-card+json" && card.cache === "public, max-age=3600"
  && wellKnownCard.status === 200 && JSON.parse(wellKnownCard.text).transport.endpoint === site + mcpPath, "the AI catalog leads to the MCP server card, also at its first address", `${cardPath} ${card.type} ${card.cache}`)
const answer = await fetch(base + mcpPath, {
  method: "POST",
  redirect: "error",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_generators", arguments: { query: "tomada 20A" } } }),
})
const remoteFound = JSON.parse((await answer.text()).match(/^data: (.+)$/m)?.[1] ?? "{}").result?.structuredContent.generators.map((g) => `${g.name} ${g.url}`).join()
check(remoteFound === `Charger holder ${site}/gridfinity/porta-carregadores/`, "the MCP server finds a part and links to it", remoteFound)

// An agent in the browser finds and opens a part. The page gets a stand-in for the browser's API, which needs a flag or a token.
const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `Object.defineProperty(document, "modelContext", { value: { tools: {}, registerTool(tool, { signal }) {
  this.tools[tool.name] = tool
  signal.addEventListener("abort", () => delete this.tools[tool.name])
} } })` }, page)
await send("Page.navigate", { url: `${base}/` }, page)
await waitFor(`Object.keys(document.modelContext?.tools ?? {}).length === 2`)
const agentFound = await evaluate(`document.modelContext.tools.list_generators.execute({ query: "tomada 20A" }).generators.map((g) => g.path + " " + g.beta).join()`)
await evaluate(`document.modelContext.tools.open_generator.execute({ path: "/gridfinity/tampa/" })`)
await waitFor(editorOpen("Tampa"), 30000)
check(agentFound === "/gridfinity/porta-carregadores/ true", "the page's agent tools search the library and open a part", agentFound)
await send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, page)

// The language: an unknown address and the switch, which must also reach pages visited before it.
await send("Emulation.clearDeviceMetricsOverride", {}, page)
const heading = (lang, text) => `document.documentElement?.lang === "${lang}" && document.querySelector("h1")?.textContent.trim() === ${JSON.stringify(text)}`
await send("Page.navigate", { url: `${base}/endereco-inexistente/` }, page)
await waitFor(heading("pt-BR", "Página não encontrada"))
check((await evaluate("document.title")) === "Página não encontrada · printbench", "an unknown address shows the translated 404", await evaluate("document.title"))
await send("Page.navigate", { url: `${base}/painel/` }, page)
await waitFor(heading("pt-BR", "Painel perfuradobeta"))
await click('.pb-header a[aria-label^="printbench"]')
await waitFor(`location.pathname === "/" && ${heading("pt-BR", "Geradores de peças 3D")}`)
await evaluate(`document.querySelector('button[aria-label="Idioma"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }))`)
await waitFor(`document.querySelector('[role="menuitemradio"][lang="en"]') !== null`)
await click('[role="menuitemradio"][lang="en"]')
await waitFor(`location.pathname === "/" && ${heading("en", "3D part generators")}`)
check(true, "the language switch translates the page and keeps the address")
await sleep(1000)
const idleRequests = await evaluate(`(async () => { performance.clearResourceTimings(); await new Promise((r) => setTimeout(r, 1500)); return performance.getEntriesByType("resource").length })()`)
check(idleRequests < 5, "the page goes quiet after the switch", `${idleRequests} requests in 1.5 s`)
await click('.pb-posters a[href="/painel/"]')
await waitFor(`location.pathname === "/painel/" && ${heading("en", "Pegboardbeta")}`)
check(true, "a page visited before the switch opens in the new language")
await send("Page.navigate", { url: `${base}/endereco-inexistente/` }, page)
await waitFor(heading("en", "Page not found"))
check(true, "the choice survives a reload, on the 404 too")
await send("Page.navigate", { url: `${base}/unknown/porta-pilhas/` }, page)
await waitFor(`location.pathname === "/unknown/porta-pilhas/" && ${heading("en", "Page not found")}`)
check((await evaluate("document.title")) === "Page not found · printbench", "a retired slug under another prefix keeps the 404 title", await evaluate("document.title"))
await send("Page.navigate", { url: `${base}/gridfinity/porta-pilhas/extra/` }, page)
await waitFor(`location.pathname === "/gridfinity/porta-pilhas/extra/" && ${heading("en", "Page not found")}`)
check((await evaluate("document.title")) === "Page not found · printbench", "an address past a retired slug shows the 404 page and title", await evaluate("document.title"))

// Every page in English shows no Portuguese: a literal left in the code would.
const portuguese = String.raw`/[ãõçáéíóúâêôà]|\b(de|da|do|para|com|sem|uma|peça|largura|altura|profundidade|parede|mesa|caixa|tampa|gaveta|placa|encaixe|folga|furo|parafuso|bandeja|gancho|exportar|restaurar|configurações|mostrar|ocultar)\b/i`
// A page that lacks a namespace shows the message key instead.
const rawKey = String.raw`/^(app|catalog|shared|site|ui|gridfinity|chargers|opengrid|skadis|cables|furniture|keychain|lettering|sign|sofa)(\.\w+)+$/`
const paths = "gridfinity/caixa gridfinity/base gridfinity/tampa gridfinity/gaveteiro gridfinity/porta-carregadores opengrid/placa opengrid/snap opengrid/pino-de-borda opengrid/teste-de-encaixe painel/gancho painel/pote painel/prateleira painel/corpo-de-prova sofa/bandeja sofa/aba-articulada moveis/puxador-de-alca moveis/porta-cabos letras/letreiro letras/chaveiro favoritos recentes gridfinity opengrid painel sofa moveis letras sobre contato aviso-legal"
for (const path of paths.split(" ")) {
  await send("Page.navigate", { url: `${base}/${path}/` }, page)
  await waitFor(`location.pathname === "/${path}/" && document.documentElement?.lang === "en" && Boolean(document.querySelector('[data-slot="workbench"] canvas, .pb-title h1, .pb-info h1'))`)
  await sleep(300)
  const found = await evaluate(`(() => {
    const texts = new Set([document.title])
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) if (!walk.currentNode.parentElement.closest("script, style")) texts.add(walk.currentNode.textContent.trim())
    for (const name of ["aria-label", "title", "placeholder", "alt"]) for (const el of document.querySelectorAll("[" + name + "]")) texts.add(el.getAttribute(name))
    return [...texts].filter((text) => ${portuguese}.test(text) || ${rawKey}.test(text)).slice(0, 5)
  })()`)
  check(found.length === 0, `/${path}/ shows no Portuguese and no message keys in English`, found.join(" | "))
}

ws.close()
cleanup()
if (failures.length) {
  console.error(`\n${failures.length} nav smoke check(s) failed.`)
  process.exit(1)
}
console.log("\nAll navigation smoke checks passed.")
process.exit(0)
