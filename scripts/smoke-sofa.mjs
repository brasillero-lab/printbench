#!/usr/bin/env node
// Drives /sofa/bandeja/ in the built app (out/) in headless Chromium over CDP.
//   TMPDIR=/var/tmp node scripts/smoke-sofa.mjs [--no-build] [--shots <dir>]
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
const dist = join(root, "out")
const server = await serveStatic(dist)
const url = `http://127.0.0.1:${server.address().port}/sofa/bandeja/`

const userDir = mkdtempSync(join(tmpdir(), "pb-smoke-sofa-"))
const downloadDir = join(userDir, "downloads")
mkdirSync(downloadDir, { recursive: true })
const downloads = new Map()
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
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
    downloads.set(m.params.guid, {
      suggestedFilename: m.params.suggestedFilename,
      state: "inProgress",
      filePath: join(downloadDir, m.params.guid),
    })
  } else if (m.method === "Browser.downloadProgress") {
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
const waitFor = async (expr, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await evaluate(expr)
    if (last) return last
    await sleep(50)
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms: ${expr} (last=${JSON.stringify(last)})`)
}
const waitForDownload = async (prevCount, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const completed = [...downloads.values()].filter((d) => d.state === "completed")
    if (completed.length > prevCount) return completed[completed.length - 1]
    await sleep(100)
  }
  throw new Error(`download timed out after ${timeoutMs}ms`)
}

await send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: downloadDir, eventsEnabled: true })
await send("Runtime.enable", {}, page)
await send("Page.enable", {}, page)
// Replies are held and released in order (`__hold`), so the late-preview checks never depend on racing the workers.
await send(
  "Page.addScriptToEvaluateOnNewDocument",
  {
    source: `(() => {
      const Native = window.Worker
      const hold = { on: false, queue: [], release() { this.on = false; for (const deliver of this.queue.splice(0)) deliver() } }
      window.__hold = hold
      window.Worker = class extends Native {
        set onmessage(fn) {
          super.onmessage = fn && ((e) => (hold.on ? hold.queue.push(() => fn.call(this, e)) : fn.call(this, e)))
        }
        get onmessage() {
          return super.onmessage
        }
      }
    })()`,
  },
  page
)
await send("Page.navigate", { url }, page)

await waitFor("document.querySelector('canvas') ? 1 : 0")
await evaluate(`window.__s = {
  // The measured edit the readout shows; take() returns the stats and remembers it, fresh() says a newer one is shown.
  trace: () => document.querySelector("[data-preview-stats]")?.dataset.traceId ?? "",
  seen: "",
  fresh() {
    return this.trace() !== "" && this.trace() !== this.seen
  },
  take() {
    this.seen = this.trace()
    return this.stats()
  },
  stats: () => ((document.querySelector("aside [data-preview-error]") ? "" : (document.querySelector("[data-preview-stats]")?.textContent ?? "")) + (document.querySelector("aside [data-preview-status]")?.textContent ?? "")).trim(),
  label(text) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.trim().startsWith(text))
    if (!lab) throw new Error("no label " + text)
    return document.getElementById(lab.htmlFor)
  },
  num(text, v) {
    const input = this.label(text)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(v))
    input.dispatchEvent(new Event("input", { bubbles: true }))
  },
  button(text) {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === text || x.getAttribute("aria-label") === text)
    if (!b) throw new Error("no button " + text)
    return b
  },
  async tab(label) {
    // Another part is another page: a client-side navigation to the sibling address, as the library links do.
    window.next.router.push(location.pathname.replace(/[^/]+.$/, label.toLowerCase().replaceAll(" ", "-") + "/"))
    for (let i = 0; i < 600; i++) {
      if (document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === label && document.querySelector('[data-slot="workbench"] canvas')) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error("could not open " + label)
  },
}`)

const trayStats = await waitFor(`__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) ? __s.take() : ""`)
await checkPreviewControls(evaluate, check)
check(/triângulos · \d+ ms/.test(trayStats), "initial tray preview rendered", trayStats)
await sleep(400)
await shot("sofa-tray")

const trayLength = await evaluate("__s.label('Comprimento').value")
const trayWidth = await evaluate("__s.label('Largura').value")
const issueTrigger = "document.querySelector('[data-slot=issue-trigger]')"
await evaluate("__s.num('Largura', 2)")
await evaluate("__s.num('Comprimento', 2)")
for (const label of ["Largura", "Comprimento"]) {
  await evaluate(`__s.label('${label}').focus()`)
  await waitFor(`${issueTrigger}?.innerText.toLowerCase().includes('${label.toLowerCase()}')`)
}
await evaluate("__s.button('Corrigir').click()")
check(await evaluate("document.activeElement === __s.label('Comprimento')"), "Corrigir follows the focused invalid field when two fields are refused")
await evaluate(`${issueTrigger}.click()`)
await waitFor(`document.querySelectorAll('[aria-label="Problemas da peça"] li').length === 2`)
await evaluate(`${issueTrigger}.click()`)
await evaluate(`__s.num('Comprimento', ${trayLength})`)
await evaluate(`__s.num('Largura', ${trayWidth})`)
await waitFor(`!${issueTrigger} && !document.querySelector('[data-preview-pending]')`)

// The timing readout keeps one size: closed across edits, open while measuring and once measured.
const box = () =>
  evaluate(`(() => { const r = document.querySelector("[data-preview-stats]").parentElement.getBoundingClientRect(); return Math.round(r.width) + "×" + Math.round(r.height) })()`)
const editWidth = async (mm) => {
  await evaluate("__s.take()")
  await evaluate(`__s.num('Largura', ${mm})`)
  const measuring = await box()
  await waitFor("__s.fresh() ? 1 : 0")
  return { measuring, measured: await box() }
}
const closed0 = await box()
const closedEdit = await editWidth(131)
await evaluate("document.querySelector('[data-preview-stats]').click()")
await sleep(200)
const open0 = await box()
const openEdit = await editWidth(147)
await evaluate("document.querySelector('[data-preview-stats]').click()")
await sleep(200)
const closed1 = await box()
await editWidth(120)
const sizes = { closed0, closedEdit, open0, openEdit, closed1 }
check(
  [closedEdit.measuring, closedEdit.measured, closed1].every((b) => b === closed0) && [openEdit.measuring, openEdit.measured].every((b) => b === open0) &&
    closed0.startsWith("240×") &&
    open0.startsWith("320×"),
  "the timing readout keeps one size, closed and open, while measuring and once measured",
  JSON.stringify(sizes)
)

const prevTris = trayStats.split(" ")[0]
await evaluate("__s.tab('Aba articulada')")
const chainStats = await waitFor(
  `(__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) && __s.stats().split(" ")[0] !== ${JSON.stringify(prevTris)}) ? __s.take() : ""`
)
check(chainStats !== trayStats, "switched to Aba articulada preview", chainStats)
await sleep(400)
await shot("sofa-chain")

const chain3Tris = chainStats.split(" ")[0]
await evaluate("__s.num('Número de ripas', 5)")
const chain5Stats = await waitFor(
  `(__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) && __s.stats().split(" ")[0] !== ${JSON.stringify(chain3Tris)}) ? __s.take() : ""`
)
check(chain5Stats !== chainStats, "changing link count updates preview", `${chainStats} → ${chain5Stats}`)

const before5 = chain5Stats.split(" ")[0]
await evaluate(`(() => {
  const group = document.querySelector('[data-slot="toggle-group"][aria-label="Encaixe na ponta de baixo"]')
  if (!group) throw new Error("no lower-end connector group")
  ;[...group.querySelectorAll("button")].find((b) => b.textContent.trim() === "Nenhum").click()
})()`)
const plainEndStats = await waitFor(
  `(__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) && __s.stats().split(" ")[0] !== ${JSON.stringify(before5)}) ? __s.take() : ""`
)
check(plainEndStats !== chain5Stats, "plain lower end updates preview", `${chain5Stats} → ${plainEndStats}`)
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Avançado")).click()`)
await sleep(200)
const beforeHinges = plainEndStats.split(" ")[0]
await evaluate("__s.num('Dobradiças por ripa', 2)")
const hingesStats = await waitFor(
  `(__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) && __s.stats().split(" ")[0] !== ${JSON.stringify(beforeHinges)}) ? __s.take() : ""`
)
check(hingesStats !== plainEndStats, "fewer hinges per bar updates preview", `${plainEndStats} → ${hingesStats}`)
await sleep(400)
await shot("sofa-chain-settings")

const beforeStyle = hingesStats.split(" ")[0]
const pickHinge = (label) => `(() => {
  const group = document.querySelector('[data-slot="toggle-group"][aria-label="Dobradiça"]')
  if (!group) throw new Error("no hinge style group")
  ;[...group.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()
})()`
await evaluate(pickHinge("Com colares"))
const collarStats = await waitFor(
  `(__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) && __s.stats().split(" ")[0] !== ${JSON.stringify(beforeStyle)}) ? __s.take() : ""`
)
check(collarStats !== hingesStats, "switching to the collar hinge updates preview", `${hingesStats} → ${collarStats}`)
await sleep(400)
await shot("sofa-chain-collar")

// The watcher notes each preview shown (`data-preview-settings`); `late` counts those shown while a different,
// newer width was asked for.
await evaluate(`__s.watch = (key = (p) => p.linkWidth) => {
  const main = document.querySelector("main[data-preview-settings]")
  const now = () => key(JSON.parse(main.dataset.previewSettings))
  const w = { seen: [now()], late: 0, asked: null }
  const observer = new MutationObserver(() => {
    const x = now()
    if (x === w.seen[w.seen.length - 1]) return
    w.seen.push(x)
    if (w.asked !== null && x !== w.asked) w.late++
  })
  observer.observe(main, { attributes: true, attributeFilter: ["data-preview-settings"] })
  w.ask = (v) => {
    w.asked = v
    __s.num("Largura da ripa", v)
  }
  // Resolves once nothing changed on screen for 1,5 s.
  w.settled = () =>
    new Promise((done) => {
      let last = w.seen.length
      let quiet = 0
      const poll = setInterval(() => {
        quiet = w.seen.length === last ? quiet + 100 : 0
        last = w.seen.length
        if (quiet >= 1500) {
          clearInterval(poll)
          observer.disconnect()
          done({ seen: w.seen, late: w.late })
        }
      }, 100)
    })
  return w
}`)
// Each flap shape is 3 jobs and a newer one waits for them, so releasing the first shape's replies while the newer is pending shows what a late reply does.
const heldRun = (act, between = "") =>
  evaluate(`(async () => {
  const w = __s.watch(${act.key ?? "undefined"})
  __hold.on = true
  ${act.body}
  const t0 = performance.now()
  while (__hold.queue.length < 3) {
    if (performance.now() - t0 > 20000) throw new Error("held replies never came: " + __hold.queue.length)
    await new Promise((r) => setTimeout(r, 20))
  }
  __hold.release()
  ${between}
  return w.settled()
})()`)
const widthBefore = await evaluate("__s.label('Largura da ripa').value")
const late = await heldRun({ body: "w.ask(20.3); w.ask(20.7)" })
check(
  late.late === 1 && late.seen.at(-2) === 20.3 && late.seen.at(-1) === 20.7,
  "pieces landing for a width already passed show while the newer one is pending, then the newer one",
  JSON.stringify(late)
)
// Another field edited mid-flight starts a new gesture, so the width's pieces never show.
const thickness = Number(await evaluate("__s.label('Espessura').value"))
const otherField = await heldRun({
  key: "(p) => p.linkWidth + '@' + p.thickness",
  body: `w.ask(21.3); w.asked = "21.3@${thickness + 0.5}"; __s.num('Espessura', ${thickness + 0.5})`,
})
check(
  otherField.late === 0 && !otherField.seen.includes(`21.3@${thickness}`) && otherField.seen.at(-1) === `21.3@${thickness + 0.5}`,
  "pieces of a width asked before another field was edited never show",
  JSON.stringify(otherField)
)
await evaluate(`__s.num('Espessura', ${thickness})`)
await sleep(300)
// The invalid edit ends the gesture, so the abandoned width never shows.
const noPause = await heldRun({ body: "w.ask(25.1); w.ask(2); w.ask(20.1)" })
check(
  !noPause.seen.includes(25.1) && noPause.seen.at(-1) === 20.1,
  "an invalid width between two edits, its pieces landing while the new width waits: the abandoned width never shows",
  JSON.stringify(noPause)
)
const paused = await heldRun({ body: "w.ask(26.1); w.ask(2)" }, "await new Promise((r) => setTimeout(r, 500)); w.ask(21.1)")
check(
  !paused.seen.includes(26.1) && paused.seen.at(-1) === 21.1,
  "an invalid width between two edits, its pieces landing while the field is invalid: the abandoned width never shows",
  JSON.stringify(paused)
)
// A step every quarter of this machine's shape time; how many show depends on the machine, the held checks prove late pieces show.
await evaluate("__s.take()")
await evaluate("__s.num('Largura da ripa', 13.5)")
await waitFor("__s.fresh() ? 1 : 0")
const shapeMs = Number(await evaluate("document.querySelector('[data-preview-stats]').dataset.totalMs"))
const stepMs = Math.max(4, Math.round(shapeMs / 4))
const drag = await evaluate(`new Promise((done) => {
  const w = __s.watch()
  const values = Array.from({ length: 32 }, (_, i) => 14.5 + i / 2)
  const timer = setInterval(() => {
    w.ask(values.shift())
    if (values.length) return
    clearInterval(timer)
    w.settled().then(done)
  }, ${stepMs})
})`)
check(
  drag.seen.every((w, i) => i === 0 || w > drag.seen[i - 1]) && drag.seen.at(-1) === 30,
  "a fast drag of Largura da ripa shows widths in order and ends on the last one",
  JSON.stringify({ shapeMs, stepMs, ...drag })
)
await evaluate("__s.take()")
await evaluate(`__s.num('Largura da ripa', ${widthBefore})`)
await waitFor(`(__s.fresh() && __s.stats().split(" ")[0] === ${JSON.stringify(collarStats.split(" ")[0])}) ? __s.take() : ""`)
await evaluate(pickHinge("Original"))
const originalStats = await waitFor(
  `(__s.fresh() && /triângulos · \\d+ ms/.test(__s.stats()) && __s.stats().split(" ")[0] === ${JSON.stringify(beforeStyle)}) ? __s.take() : ""`
)
check(originalStats.split(" ")[0] === beforeStyle, "back to the original hinge", originalStats)

const dlBefore = [...downloads.values()].filter((d) => d.state === "completed").length
await evaluate("__s.button('Exportar 3MF').click()")
const dl1 = await waitForDownload(dlBefore)
const dl1Bytes = existsSync(dl1.filePath) ? statSync(dl1.filePath).size : 0
check(
  dl1.suggestedFilename?.endsWith(".3mf") && dl1Bytes > 500,
  "3MF export downloaded",
  `${dl1.suggestedFilename} (${dl1Bytes} bytes)`
)

const dlBeforeSet = [...downloads.values()].filter((d) => d.state === "completed").length
await evaluate("__s.button('Exportar conjunto (3MF)').click()")
const dl2 = await waitForDownload(dlBeforeSet)
const dl2Bytes = existsSync(dl2.filePath) ? statSync(dl2.filePath).size : 0
check(
  dl2.suggestedFilename?.startsWith("conjunto-sofa-") && dl2.suggestedFilename?.endsWith(".3mf") && dl2Bytes > 500,
  "Conjunto 3MF export downloaded",
  `${dl2.suggestedFilename} (${dl2Bytes} bytes)`
)

const advancedOpen = `[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Avançado")).getAttribute("aria-expanded")`
await evaluate("__s.num('Dobradiças por ripa', 6)")
await sleep(150)
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Avançado")).click()`)
await sleep(150)
check((await evaluate(advancedOpen)) === "false", "Avançado collapses on click")
await evaluate("__s.num('Comprimento', 40)")
await sleep(150)
check((await evaluate(advancedOpen)) === "true", "Avançado opens when a field inside is refused (6 dobradiças em 40 mm)")
await evaluate("__s.num('Dobradiças por ripa', 3)")
await sleep(150)
check((await evaluate(advancedOpen)) === "true", "Avançado stays open after the value is fixed")
// The group mounting with the error already there.
await evaluate("__s.num('Dobra máxima', 29)")
await evaluate("__s.tab('Bandeja')")
await sleep(200)
await evaluate("__s.tab('Aba articulada')")
const reopened = await waitFor(`${advancedOpen} === "true"`, 5000).catch(() => false)
check(reopened, "Avançado opens on return to a part with a refused value")
await evaluate("__s.num('Dobra máxima', 102.5)")
await sleep(150)
check((await evaluate(advancedOpen)) === "true", "Avançado stays open after fixing it on return")

await evaluate("__s.num('Espessura', 7)")
await evaluate("__s.tab('Bandeja')")
await sleep(300)
await evaluate("__s.button('Conjunto indisponível').click()")
await waitFor(`!!document.querySelector('[aria-label="Exportação do conjunto"] [role=note]')`)
const setNote = await evaluate(`[...document.querySelectorAll('[role="note"]')].map((n) => n.textContent).join(" | ")`)
check(/Aba inválida/.test(setNote), "Conjunto export explains an invalid flap from the tray tab", setNote)

ws.close()
cleanup()
if (errors.length > 0) {
  console.error(`\n${errors.length} smoke check(s) failed`)
  process.exit(1)
}
console.log("\nAll sofa smoke checks passed.")
process.exit(0)
