#!/usr/bin/env node
// Drives the built app (out/) in headless Chromium over the DevTools protocol; exits 1 on the first failed check.
//   TMPDIR=/var/tmp node scripts/smoke-diagnostics.mjs [--no-build] [--shots <dir>]
import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

import { serveStatic } from "./static-server.mjs"

const root = resolve(import.meta.dirname, "..")
const { values: args } = parseArgs({ options: { "no-build": { type: "boolean", default: false }, shots: { type: "string", default: "/var/tmp/printbench-smoke" } } })
const shots = resolve(args.shots)
mkdirSync(shots, { recursive: true })
const chromePath = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!args["no-build"]) {
  const b = spawnSync("pnpm", ["build"], { cwd: root, stdio: "inherit" })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const dist = join(root, "out")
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
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data)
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
    // Until the stats line stops changing (a preview arrived) or ms pass.
    let last = this.stats()
    const t0 = performance.now()
    while (performance.now() - t0 < 15000) {
      await new Promise((r) => setTimeout(r, ms))
      const s = this.stats()
      if (s === last) return s
      last = s
    }
    return last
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

try {
  await evaluate("__s.settle(600)")
  await evaluate("__s.toggle('Tampa deslizante')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await waitFor("Boolean(document.querySelector('[role=alertdialog]'))")
  const dialog = await evaluate("document.querySelector('[role=alertdialog]')?.innerText ?? ''")
  check(/Tampa deslizante: ligado → desligado/.test(dialog), "confirmation lists the sliding lid change", dialog.replace(/\n/g, " | "))
  await shot("1-confirm-vase")
  await evaluate("__s.click('Cancelar')")
  await waitFor("!document.querySelector('[role=alertdialog]')")
  check((await evaluate("__s.label('Modo vaso (espiral)').getAttribute('aria-checked')")) === "false", "cancel keeps vase mode off")
  check((await evaluate("__s.label('Tampa deslizante').getAttribute('aria-checked')")) === "true", "cancel keeps the lid on")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await waitFor("Boolean(document.querySelector('[role=alertdialog]'))")
  await evaluate("__s.click('Aplicar e ativar modo vaso')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.label('Modo vaso (espiral)').getAttribute('aria-checked')")) === "true", "apply turns vase mode on")
  check(!(await evaluate("[...document.querySelectorAll('label')].some((l) => l.textContent.trim() === 'Tampa deslizante')")), "apply turns the lid off (its group hides in vase mode)")
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.settle()")
  check(
    (await evaluate("__s.label('Modo vaso (espiral)').getAttribute('aria-checked')")) === "false" && (await evaluate("__s.label('Tampa deslizante').getAttribute('aria-checked')")) === "true",
    "one undo restores both (vase off, lid on)"
  )
  await evaluate("__s.click('Refazer')")
  await evaluate("__s.settle()")

  await evaluate("__s.radio('Etiqueta (padrão de todos os compartimentos)', 'Inteira')").catch(() => {})
  const body = await evaluate("__s.text()")
  check(/Inativo no modo vaso: o corpo em vaso não leva etiqueta/.test(body), "label tab shows 'Inativo no modo vaso'")
  check(/Desativar modo vaso/.test(body), "'Desativar modo vaso' is offered")
  await evaluate("document.querySelector('[aria-label=\"Etiqueta (padrão de todos os compartimentos)\"]').scrollIntoView({block:'center'})")
  await shot("2-dormant-label")

  await evaluate("document.querySelector('[aria-label=\"Compartimento 1\"]').click()")
  await waitFor("Boolean([...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'iguais'))")
  await evaluate("__s.click('iguais')")
  await evaluate("__s.settle()")
  await evaluate("__s.trigger('Fenda e folgas').click()")
  await waitFor("Boolean(document.getElementById('campo-bin-vaseDividerGap'))")
  await evaluate("__s.num('Folga das divisórias', 50)")
  await waitFor("/sem trecho comum entre as camadas/.test(__s.summary())")
  await evaluate("__s.trigger('Fenda e folgas').click()")
  await waitFor("!document.getElementById('campo-bin-vaseDividerGap')")
  check(!(await evaluate("!!document.getElementById('campo-bin-vaseDividerGap')")), "the gap field is collapsed (not in the page)")
  const summary = await evaluate("__s.summary()")
  check(/folga de 50 mm.*divisória 1 sem trecho comum entre as camadas/i.test(summary), "summary next to export shows the bar error", summary)
  // From the set button, Tab reaches the summary item, Enter opens the collapsed group.
  await evaluate("__s.button('Abrir o conjunto').focus()")
  let reachedGapSummary = false
  for (let i = 0; i < 40; i++) {
    await key("Tab", "Tab", 9)
    const hit = await evaluate(`Boolean(document.activeElement?.matches('[data-slot=issue-trigger]') && /sem trecho comum entre as camadas/.test(document.activeElement?.textContent ?? ""))`)
    if (hit) {
      reachedGapSummary = true
      break
    }
  }
  const focused = await evaluate("document.activeElement?.textContent ?? ''")
  check(reachedGapSummary, "Tab reaches the summary item", focused)
  await key("Enter", "Enter", 13)
  await waitFor(`Boolean(document.activeElement?.closest('[aria-label="Problemas da peça"]'))`)
  await key("Enter", "Enter", 13)
  await waitFor("document.activeElement?.id === 'campo-bin-vaseDividerGap'")
  const active = await evaluate(`(() => {
    const field = document.activeElement
    const ids = (field.getAttribute('aria-describedby') ?? '').split(' ')
    return {
      id: field.id,
      invalid: field.getAttribute('aria-invalid'),
      descriptions: ids.map(id => document.getElementById(id)?.innerText ?? ''),
    }
  })()`)
  check(active.id === "campo-bin-vaseDividerGap", "Enter opens the collapsed group and focuses the gap field", JSON.stringify(active))
  check(active.invalid === "true" && active.descriptions.every(Boolean) && active.descriptions.some(text => /sem trecho comum entre as camadas/.test(text)), "the field is aria-invalid with its linked description")
  await shot("3-error-focused")

  // 49 is typed inside the 1 s merge window: the repair must still be its own step.
  await evaluate("__s.num('Folga das divisórias', 49)")
  await waitFor("__s.label('Folga das divisórias').value === '49'")
  await openIssues()
  await evaluate("__s.click('Usar folga das divisórias de 0,1 mm')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.label('Folga das divisórias').value")) === "0.1" && (await evaluate("__s.summary()")) === "", "the repair sets 0,1 mm and clears the error")
  await evaluate("__s.click('Desfazer')")
  await waitFor("__s.label('Folga das divisórias').value === '49'")
  check((await evaluate("__s.label('Folga das divisórias').value")) === "49", "undo brings the 49 mm back (the repair was its own step, not merged with the typing)")
  await evaluate("__s.click('Refazer')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.label('Folga das divisórias').value")) === "0.1", "redo applies it again")

  await evaluate("__s.radio('Fenda', 'Visível')")
  await waitFor("Boolean(document.getElementById('campo-bin-vaseVisibleSlitWidth'))")
  await evaluate("__s.num('Largura da fenda visível', 90)")
  await waitFor("/sai da faixa autorizada/.test(__s.summary())")
  check(/A fenda de 90 mm sai da faixa autorizada da parede frente/.test(await evaluate("__s.summary()")), "90 mm slit refused (out of the band)")
  await shot("4-slit-90")
  await evaluate("__s.num('Largura da fenda visível', 0.1)")
  await evaluate("__s.radio('Fenda', 'Fina (0,001)')")

  await evaluate("__s.num('Largura de extrusão', 1.6)")
  const stats = await evaluate("__s.settle(600)")
  check(/triângulos/.test(stats) && (await evaluate("__s.summary()")) === "", "1,6 mm extrusion builds", stats)
  await evaluate("__s.num('Largura de extrusão', 0.6)")
  await evaluate("__s.settle()")

  await evaluate("__s.radio('Fenda', 'Visível')")
  await waitFor("Boolean(document.getElementById('campo-bin-vaseVisibleSlitWidth'))")
  await evaluate("__s.num('Largura da fenda visível', -1)")
  await waitFor("/1 problema impede a exportação/.test(document.querySelector('[role=status][aria-live]')?.textContent ?? '')")
  check(/impede a exportação.*largura da fenda visível/i.test(await evaluate("document.querySelector('[role=status][aria-live]')?.textContent ?? ''")), "the live region announces the problem")
  // An inactive alternative is not validated, so the −1 visible width is no error.
  await evaluate("__s.radio('Fenda', 'Fina (0,001)')")
  await waitFor("__s.summary() === ''")
  check((await evaluate("__s.summary()")) === "", "a −1 visible width with the fine slit is not an error")
  await evaluate("__s.radio('Fenda', 'Visível')")
  await waitFor("Boolean(document.getElementById('campo-bin-vaseVisibleSlitWidth'))")
  await evaluate("__s.num('Largura da fenda visível', 0.1)")
  await evaluate("__s.radio('Fenda', 'Fina (0,001)')")
  await evaluate("__s.settle()")

  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Recorte em U nesta parede')")
  await evaluate("__s.radio('Parede', 'Trás')")
  await waitFor(`/^Trás\\b/.test(document.querySelector('[aria-label="Parede"] [data-state=on]')?.textContent?.trim() ?? "")`)
  await evaluate("__s.toggle('Recorte em U nesta parede')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await waitFor("Boolean(document.querySelector('[role=alertdialog]'))")
  const cutDialog = await evaluate("document.querySelector('[role=alertdialog]')?.innerText ?? ''")
  check(/Recorte da parede trás: ligado → desligado/.test(cutDialog), "activation lists the extra wall cutout", cutDialog.replace(/\n/g, " | "))
  await shot("6-confirm-cutouts")
  await evaluate("__s.click('Aplicar e ativar modo vaso')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "the vase it switched into is valid")
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.click('Desfazer')")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await evaluate("__s.settle()")

  // 150 000 sibling compartments: refused on import; the page lives.
  await evaluate("__s.click('Adicionar cópia ao conjunto')")
  await waitFor("Boolean(localStorage.getItem('printbench:conjunto'))")
  await evaluate("__s.button('Abrir o conjunto').click()")
  await waitFor("Boolean(document.querySelector('input[type=file]'))")
  const imported = await evaluate(`(async () => {
    const raw = JSON.parse(localStorage.getItem("printbench:conjunto"))
    const n = 150000
    raw.entries[0].part.params.layout = { kind: "split", axis: "x", weights: Array(n).fill(1), children: Array.from({ length: n }, () => ({ kind: "leaf" })) }
    const input = document.querySelector('input[type=file]')
    const dt = new DataTransfer()
    dt.items.add(new File([JSON.stringify(raw)], "grande.json", { type: "application/json" }))
    input.files = dt.files
    const t0 = performance.now()
    input.dispatchEvent(new Event("change", { bubbles: true }))
    const findLine = () => document.body.innerText.split(String.fromCharCode(10)).find((l) => l.includes("divisórias demais")) ?? ""
    while (!findLine() && performance.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 50))
    return { ms: Math.round(performance.now() - t0), text: findLine() }
  })()`)
  check(/divisórias demais: o layout passa de 512 partes/.test(imported.text), "an oversized set file is refused on import", imported.text)
  await shot("7-oversized-import")
  await key("Escape", "Escape", 27)
  await waitFor("!document.querySelector('input[type=file]')")
  const alive = await evaluate("new Promise((r) => requestAnimationFrame(() => r(Boolean(document.querySelector('canvas')) && Boolean(__s.label('Largura')))))")
  check(alive, "the page stays alive and responsive after the oversized import")

  const importSet = async (body, expectedCount = 1) => {
    const r = await evaluate(`(async () => {
      const waitUntil = async (fn, ms = 10000) => {
        const end = performance.now() + ms
        while (performance.now() < end) {
          const v = fn()
          if (v) return v
          await new Promise((r) => setTimeout(r, 50))
        }
        return fn()
      }
      const raw = JSON.parse(localStorage.getItem("printbench:conjunto"))
      ${body}
      const input = document.querySelector('input[type=file]')
      const dt = new DataTransfer()
      dt.items.add(new File([JSON.stringify(raw)], "c.json", { type: "application/json" }))
      input.files = dt.files
      input.dispatchEvent(new Event("change", { bubbles: true }))
      const findReplace = () => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Substituir")
      const replace = await waitUntil(findReplace)
      replace?.click()
      await waitUntil(() => !findReplace() && document.querySelectorAll('[aria-label="Abrir no editor"]').length === ${expectedCount})
      return document.querySelectorAll('[aria-label="Abrir no editor"]').length
    })()`)
    return r
  }
  await evaluate("__s.button('Abrir o conjunto').click()")
  await waitFor("Boolean(document.querySelector('input[type=file]'))")
  // Vase mode off: reactivating lists the verified width repair.
  await importSet(`const e = raw.entries[0]; e.part.params = { ...e.part.params, vaseMode: false, layout: { kind: "leaf" }, vaseSlit: "visible", vaseVisibleSlitWidth: 90 }; raw.entries = [e]`, 1)
  await evaluate("document.querySelector('[aria-label=\"Abrir no editor\"]').click()")
  await waitFor("!document.querySelector('input[type=file]')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await waitFor("Boolean(document.querySelector('[role=alertdialog]'))")
  const slitDialog = await evaluate("document.querySelector('[role=alertdialog]')?.innerText ?? ''")
  check(/Largura da fenda visível: 90 mm → 0,1 mm/.test(slitDialog) && /Aplicar e ativar modo vaso/.test(slitDialog), "a hidden vase field's verified repair is in the confirmation", slitDialog.replace(/\n/g, " | "))
  await shot("8-confirm-hidden-field")
  await evaluate("__s.click('Aplicar e ativar modo vaso')")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "" && (await evaluate("__s.label('Largura da fenda visível')?.value ?? ''")) === "0.1", "applied: vase on, width 0,1, no error")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await evaluate("__s.settle()")
  // A divider 0,4 mm behind the front face has no repair: the field is mounted in the dialog.
  await evaluate("__s.button('Abrir o conjunto').click()")
  await waitFor("Boolean(document.querySelector('input[type=file]'))")
  await importSet(`const e = raw.entries[0]; e.part.params = { ...e.part.params, vaseMode: false, vaseSlit: "fine", layout: { kind: "split", axis: "y", weights: [0.4, 37.5], children: [{ kind: "leaf" }, { kind: "leaf" }] } }; raw.entries = [e]`, 1)
  await evaluate("document.querySelector('[aria-label=\"Abrir no editor\"]').click()")
  await waitFor("!document.querySelector('input[type=file]')")
  await evaluate("__s.settle()")
  await evaluate("__s.toggle('Modo vaso (espiral)')")
  await waitFor("Boolean(document.querySelector('[role=alertdialog]'))")
  const inline = await evaluate("({ field: !!document.querySelector('[role=alertdialog] #campo-bin-vaseExtrusionWidth'), pointer: [...document.querySelectorAll('[role=alertdialog] button')].some((b) => b.textContent.startsWith('Ir para')) })")
  check(inline.field && !inline.pointer, "a vase-only blocker without repair mounts its field in the dialog (no pointer to a hidden field)", JSON.stringify(inline))
  await shot("9-confirm-inline-field")
  await evaluate("__s.click('Cancelar')")
  await waitFor("!document.querySelector('[role=alertdialog]')")
  await evaluate("__s.button('Abrir o conjunto').click()")
  await waitFor("Boolean(document.querySelector('input[type=file]'))")
  const opened = await importSet(`const e = raw.entries[0]; raw.entries = Array.from({ length: 512 }, (_, i) => ({ ...e, id: "e" + (i + 1) }))`, 512)
  const cap = await evaluate("({ dup: [...document.querySelectorAll('[aria-label=Duplicar]')].every((b) => b.disabled), add: [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Adicionar peça atual'))?.disabled, text: document.body.innerText.includes('o máximo que o printbench abre de volta') })")
  check(opened === 512 && cap.dup && cap.add && cap.text, "at 512 entries adding and duplicating are disabled, with the reason", JSON.stringify({ opened, ...cap }))
  await shot("10-set-cap")
  await key("Escape", "Escape", 27)
  await waitFor("!document.querySelector('input[type=file]')")

  await evaluate("__s.num('Largura', 4294967296)")
  await waitFor("/excede a capacidade de cálculo/.test(__s.summary())")
  check(/A grade 4\.294\.967\.296 × 1 excede a capacidade de cálculo/.test(await evaluate("__s.summary()")), "2**32 refused by the preflight")
  check(/mostrando a última peça válida/.test(await evaluate("__s.text()")), "the last valid preview stays")
  await shot("5-preflight")
  await evaluate("__s.num('Largura', 2)")
  await evaluate("__s.settle()")
  check((await evaluate("__s.summary()")) === "", "back to a valid size")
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
