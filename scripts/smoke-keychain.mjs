// TMPDIR=/var/tmp node scripts/smoke-keychain.mjs [--no-build] [--shots <dir>]
import { readFileSync } from "node:fs"
import { unzipSync } from "fflate"
import { check, completed, evaluate, finish, objectNames, open, resize, shot, sleep, waitFor, waitForDownload } from "./smoke-browser.mjs"
import { checkPreviewControls } from "./check-preview-controls.mjs"

await open("/")
await waitFor('window.next?.router && document.querySelector(".pb-section") !== null')
await evaluate('window.next.router.push("/letras/chaveiro/")')
// The first font arrives after the editor: a render that misses it would never show a keychain.
await waitFor('!!document.querySelector("[data-preview-stats]")?.dataset.traceId')
check(await evaluate('document.querySelector("[data-slot=part-summary]").innerText.includes("× 5 mm")'), "the first preview follows the first font")
await evaluate(`window.keychain = {
  stats: () => document.querySelector("[data-preview-stats]").dataset,
  current: () => JSON.parse(document.querySelector("main").dataset.previewSettings),
  button: text => [...document.querySelectorAll("button,[role=menuitem]")].find(b => b.textContent.trim() === text || b.ariaLabel === text || (b.role === "menuitem" && b.firstElementChild?.firstChild?.textContent.startsWith(text))),
  edit(id, value) {
    const input = document.getElementById(id)
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(input, value)
    input.dispatchEvent(new Event("input", {bubbles:true}))
  }
}`)
async function change(action, condition) {
  const before = await evaluate("keychain.stats().traceId")
  await evaluate("keychain." + action)
  const stats = await waitFor(`Number(keychain.stats().traceId) > ${before} && keychain.current().${condition} && ({...keychain.stats()})`)
  check(Number(stats.totalMs) > 0, condition, stats.totalMs + " ms")
}
async function capture(name) {
  await sleep(450)
  await shot(name)
}

await checkPreviewControls(evaluate, check)
await capture("default")
await change('edit("text","bia ✨♥")', 'text === "bia ✨♥"')
await capture("drawings")
await change('edit("text","Ana Lia")', 'text === "Ana Lia"')
await change('button("Pacifico").click()', 'font === "pacifico"')
await change('button("Reto").click()', 'edge === "straight"')
check(await evaluate('document.querySelector("aside").innerText.includes("troca de filamento na primeira camada acima de 3 mm")'), "tells where to change the filament")
await change('button("Em cima").click()', 'side === "top"')
await change('edit("position",30)', 'position === 30')
await capture("ring-top")
await change('button("Direita").click()', 'side === "right"')
await change('button("Retangular").click()', 'plate === "rect"')
await capture("rect-right")
await evaluate('keychain.edit("radius",30)')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('keychain.current().radius === 4 && !keychain.button("Exportar 3MF")'), "corners that would cut under a letter keep the last keychain and block export")
await evaluate('keychain.button("Corrigir").click()')
check(await evaluate('document.activeElement.id === "radius"'), "fix focuses the radius")
await change('edit("radius",3)', 'radius === 3')
await resize(390, 844)
await capture("mobile")
check(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "no horizontal overflow")
await resize(1920, 1080)
const base = "chaveiro-ana-lia-pacifico-14mm"
for (const [label, suffix] of [["Exportar 3MF", ".3mf"], ["3MF em duas cores", "-cores.3mf"], ["STL · peça única", ".stl"], ["STL por cor", "-cores.zip"]]) {
  const before = completed().length
  if (suffix !== ".3mf") {
    // The last menu fades out with its items still in place.
    await waitFor('!document.querySelector("[role=menu]")')
    await evaluate('keychain.button("Outros formatos").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}))')
    await waitFor(`!!keychain.button("${label}")`)
  }
  const start = performance.now()
  await evaluate(`keychain.button("${label}").click()`)
  const file = await waitForDownload(before)
  const data = readFileSync(file.filePath)
  const valid =
    suffix === ".stl"
      ? data.readUInt32LE(80) * 50 + 84 === data.length
      : suffix.endsWith(".3mf")
        ? objectNames(file.filePath).join() === (suffix === ".3mf" ? "Chaveiro" : "Fundo,Letras,Chaveiro")
        : Object.keys(unzipSync(data)).join() === `${base}-fundo.stl,${base}-letras.stl`
  check(file.suggestedFilename === base + suffix && valid, base + suffix, Math.round(file.completedAt - start) + " ms")
}
// The steps for the slicer stay on screen, and only those of the last file.
await sleep(6000)
check(await evaluate('document.querySelector("[data-slot=export-steps]").innerText.includes("Extraia o ZIP") && !document.querySelector("[data-sonner-toast]")'), "the steps of the last file wait to be closed")
await capture("steps")
await resize(390, 730)
check(
  await evaluate(`(() => {
    const dock = document.querySelector("#exportar").getBoundingClientRect(), button = keychain.button("Exportar 3MF").getBoundingClientRect()
    const steps = document.querySelector("[data-slot=export-steps]").getBoundingClientRect()
    return button.top >= dock.top && button.bottom <= Math.min(dock.bottom, innerHeight) && steps.top < button.top - 16
  })()`),
  "on a short phone the steps leave the export button in sight"
)
await capture("steps-short")
await resize(1920, 1080)
await evaluate('keychain.edit("text","")')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
await evaluate('keychain.button("Fechar instruções").click()')
check(await evaluate('document.activeElement.id === "exportar"'), "closing the steps of a wrong part keeps the focus in the panel")
await change('edit("text","Ana")', 'text === "Ana"')
{
  const before = completed().length
  await evaluate('keychain.button("Exportar 3MF").click()')
  await waitForDownload(before)
  await waitFor('!!document.querySelector("[data-slot=export-steps]")')
}
await evaluate('keychain.button("Fechar instruções").click()')
check(await evaluate('!document.querySelector("[data-slot=export-steps]") && document.activeElement.textContent === "Exportar 3MF"'), "closing the steps leaves the focus on the export button")
finish()
