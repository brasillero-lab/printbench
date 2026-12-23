#!/usr/bin/env node
// Drives /painel/gancho/ in the production build in headless Chromium over CDP.
//   TMPDIR=/var/tmp node scripts/smoke-skadis.mjs [--no-build] [--shots <dir>]
import { checkPreviewControls } from "./check-preview-controls.mjs"
import { existsSync } from "node:fs"
import { open, evaluate, waitFor, check, sleep, shots, shot, objectNames, completed, waitForDownload, finish } from "./smoke-browser.mjs"

await open("/painel/gancho/")
await waitFor("document.querySelector('canvas') ? 1 : 0")
await evaluate(`window.__s = {
  // The readout's trace id moves with each measured edit; take() remembers it, fresh() says a newer one is on screen.
  trace: () => document.querySelector("[data-preview-stats]")?.dataset.traceId ?? "",
  seen: "",
  fresh() {
    return this.trace() !== "" && this.trace() !== this.seen
  },
  text: () => document.querySelector("[data-preview-stats]")?.textContent.trim() ?? "",
  take() {
    this.seen = this.trace()
    const ms = Number(document.querySelector("[data-preview-stats]")?.dataset.totalMs ?? NaN)
    return { text: this.text(), ms, settings: this.settings() }
  },
  settings: () => JSON.parse(document.querySelector("main[data-preview-settings]")?.dataset.previewSettings ?? "null"),
  label(text) {
    const lab = [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === text)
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
      if (document.querySelector('nav[aria-label="Caminho da peça"] h1')?.textContent.trim() === label && document.querySelector('[data-slot="workbench"] canvas')) {
        // The new editor's preview timer numbers its traces from 1 again.
        this.seen = ""
        return
      }
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error("could not open " + label)
  },
  alert: () => [...document.querySelectorAll("aside [role=alert]")].map((n) => n.textContent.trim()).join(" | "),
}`)
const READY = `__s.fresh() && /triângulos · \\d+ ms/.test(__s.text())`
const nextPreview = async (until = "true") => waitFor(`(${READY} && (() => { const s = __s.settings(); return ${until} })()) ? __s.take() : ""`)

const timings = []
const initial = await nextPreview(`s && s.kind === "hook"`)
await checkPreviewControls(evaluate, check)
timings.push(["prévia inicial (gancho)", initial.ms, initial.text])
check(/triângulos · \d+ ms/.test(initial.text), "initial hook preview with the timing readout", initial.text)
const beta = await evaluate(`/Beta\\./.test(document.querySelector("aside [role=note]")?.textContent ?? "")`)
check(beta, "the beta note in the sidebar")
const crumb = await evaluate(`document.querySelector('nav[aria-label="Caminho da peça"]')?.textContent.trim() ?? ""`)
const compat = await evaluate(`document.querySelector("header [data-compat]")?.textContent.trim() ?? ""`)
check(/^Painel perfurado\s*Gancho$/.test(crumb) && /Encaixe em teste/.test(compat) && !/SKÅDIS|IKEA/.test(crumb + compat), "the header names the neutral panel and the fit-test note", `${crumb} | ${compat}`)
await sleep(300)
await shot("skadis-hook")

await evaluate("__s.num('Alcance', 45)")
const reach = await nextPreview(`s && s.hook && s.hook.reach === 45`)
timings.push(["alcance 35 → 45", reach.ms, reach.text])
check(reach.settings.hook.reach === 45, "editing the reach updates the preview", reach.text)

const pressed = () => evaluate(`__s.button("Painel").getAttribute("aria-pressed")`)
check((await pressed()) === "true", "the board patch is on by default")
await evaluate(`__s.button("Painel").click()`)
const noBoard = await nextPreview()
check((await pressed()) === "false", "the board toggle turns the patch off and previews again", noBoard.text)
await evaluate(`__s.button("Painel").click()`)
await nextPreview()

await evaluate("__s.tab('Pote')")
const cup = await nextPreview(`s && s.kind === "cup"`)
timings.push(["troca para o pote", cup.ms, cup.text])
check(cup.text.split(" ")[0] !== reach.text.split(" ")[0], "switching to Pote shows the cup", cup.text)
await sleep(300)
await shot("skadis-cup")

await evaluate("__s.num('Altura', 90)")
const cupTall = await nextPreview(`s && s.cup && s.cup.height === 90`)
timings.push(["altura do pote 70 → 90", cupTall.ms, cupTall.text])
check(cupTall.settings.cup.height === 90, "editing the cup height updates the preview", cupTall.text)

await evaluate("__s.tab('Prateleira')")
const shelf = await nextPreview(`s && s.kind === "shelf"`)
timings.push(["troca para a prateleira", shelf.ms, shelf.text])
await evaluate("__s.num('Largura', 90)")
await sleep(300)
const refused = await evaluate("__s.alert()")
check(
  refused.includes("Com encaixes a 80 mm, a prateleira precisa de pelo menos 95 mm de largura") && (await evaluate(`__s.button("Exportar 3MF").disabled`)),
  "a shelf narrower than its tongues allow is refused in pt-BR and export is off",
  refused
)
check(await evaluate(`/mostrando a última peça válida/.test(document.querySelector("main").textContent)`), "the last valid shelf stays on screen, marked")
await evaluate("__s.num('Largura', 110)")
await nextPreview(`s && s.kind === "shelf" && s.shelf.width === 110`)
await sleep(300)
await shot("skadis-shelf")

await evaluate(`__s.button("Imprima antes o corpo de prova").click()`)
const piece = await nextPreview(`s && s.kind === "test"`)
timings.push(["troca para o corpo de prova (com gravação)", piece.ms, piece.text])
check(piece.settings.kind === "test", "the fit group's cue opens the test piece, previewed with its label", piece.text)
check(
  await evaluate(`[...document.querySelectorAll("[data-series-task]")].map((t) => t.getAttribute("aria-label")).join(" | ") === "A língua desliza? | O encosto assenta?"`),
  "the test panel offers the two series as two questions"
)
await sleep(300)
await shot("skadis-test")

let before = completed().length
await evaluate(`__s.button("Exportar 3MF").click()`)
const single = await waitForDownload(before)
const singleNames = existsSync(single.filePath) ? objectNames(single.filePath) : []
check(
  single.suggestedFilename === "corpo-de-prova-skadis-l4_5-f0_3.3mf" && singleNames.length === 1 && singleNames[0].startsWith("Corpo de prova L4,5 F0,3"),
  "one test piece exports as a named 3MF object",
  `${single.suggestedFilename}: ${singleNames.join(", ")}`
)

const task = (series, what) => `document.querySelector('[data-series-task="${series}"] ${what}')`
check(
  await evaluate(`/folga fixa em 0,3 mm/.test(${task("width", "p")}.textContent) && /língua fixa em 4,5 mm/.test(${task("clearance", "p")}.textContent)`),
  "each series task shows the dimension it keeps"
)
await evaluate(`${task("width", "button[aria-pressed]")}.click()`)
const set = await nextPreview(`s && s.kind === "testSet" && s.series === "width"`)
timings.push(["série de larguras na mesa (4 gravações)", set.ms, set.text])
check(await evaluate(`__s.button("Painel").disabled`), "the board toggle is off for a series laid on the bed")
await sleep(300)
await shot("skadis-test-set")
if (shots) {
  await evaluate(`__s.button("Vista de cima").click()`)
  await sleep(500)
  await shot("skadis-test-set-top")
  await evaluate(`__s.button("Enquadrar em 3D").click()`)
}
before = completed().length
await evaluate(`__s.button("Exportar as 4 larguras (3MF)").click()`)
const setFile = await waitForDownload(before)
const setNames = existsSync(setFile.filePath) ? objectNames(setFile.filePath) : []
check(
  setFile.suggestedFilename === "corpos-de-prova-skadis-larguras.3mf" && setNames.length === 4 && ["L4,3", "L4,5", "L4,6", "L4,8"].every((l, i) => setNames[i]?.includes(l)),
  "the width task exports its four named pieces",
  `${setFile.suggestedFilename}: ${setNames.map((n) => n.slice(15, 24)).join(", ")}`
)

await evaluate("__s.tab('Gancho')")
await nextPreview(`s && s.kind === "hook"`)
before = completed().length
await evaluate(`__s.button("Exportar 3MF").click()`)
const hookFile = await waitForDownload(before)
check(hookFile.suggestedFilename === "gancho-compativel-skadis-45mm.3mf", "the hook exports", hookFile.suggestedFilename)

console.log("\nEdição à tela (SwiftShader, ms):")
for (const [what, ms, text] of timings) console.log(`  ${what.padEnd(44)} ${String(Math.round(ms)).padStart(5)}  (${text})`)

finish()
