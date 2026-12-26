// TMPDIR=/var/tmp node scripts/smoke-sign.mjs [--no-build] [--shots <dir>]
import { readFileSync } from "node:fs"
import { unzipSync } from "fflate"
import { check, completed, evaluate, finish, mouse, objectNames, press, open, resize, shot, sleep, waitFor, waitForDownload } from "./smoke-browser.mjs"
import { checkPreviewControls } from "./check-preview-controls.mjs"

await open("/")
await waitFor('window.next?.router && document.querySelector(".pb-section") !== null')
await evaluate('window.next.router.push("/letras/letreiro/")')
// The first font arrives after the editor: a render that misses it would never show a sign.
await waitFor('!!document.querySelector("[data-preview-stats]")?.dataset.traceId')
check(await evaluate('document.querySelector("[data-slot=part-summary]").innerText.includes("1 peça")'), "the first preview follows the first font")
await evaluate(`window.sign = {
  stats: () => document.querySelector("[data-preview-stats]").dataset,
  current: () => JSON.parse(document.querySelector("main").dataset.previewSettings),
  summary: () => document.querySelector("[data-slot=part-summary]").innerText,
  button: text => [...document.querySelectorAll("button,[role=menuitem]")].find(b => b.textContent.trim() === text || b.ariaLabel === text || (b.role === "menuitem" && b.firstElementChild?.firstChild?.textContent.startsWith(text))),
  edit(id, value) {
    const input = document.getElementById(id)
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(input, value)
    input.dispatchEvent(new Event("input", {bubbles:true}))
  }
}`)
async function change(action, condition) {
  const before = await evaluate("sign.stats().traceId")
  await evaluate("sign." + action)
  const stats = await waitFor(`Number(sign.stats().traceId) > ${before} && sign.current().${condition} && ({...sign.stats()})`)
  check(Number(stats.totalMs) > 0, condition, stats.totalMs + " ms")
}
async function capture(name) {
  await sleep(450)
  await shot(name)
}

await checkPreviewControls(evaluate, check)
await capture("stand")
{
  const key = async (key, code) => {
    for (const type of ["keyDown", "keyUp"]) await press({ type, key, code: key, windowsVirtualKeyCode: code, ...(key === "Enter" && type === "keyDown" && { text: "\r" }) })
  }
  const click = async (target) => {
    const { x, y } = JSON.parse(await evaluate(`JSON.stringify((() => { const r = ${target}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })())`))
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, x, y)
  }
  const type = (text) => evaluate(`document.execCommand("insertText", false, ${JSON.stringify(text)})`)
  const text = (value) => waitFor(`sign.current().text === ${JSON.stringify(value)}`)
  const field = 'document.getElementById("text")'

  await evaluate(`${field}.focus()`)
  await key("Tab", 9)
  await key("Enter", 13)
  await text("Marina♥")
  check(await evaluate('document.activeElement.ariaLabel === "Coração"'), "by keyboard, the first drawing goes after the name")

  await click(field)
  await evaluate(`${field}.setSelectionRange(3, 3)`)
  await click('sign.button("Estrela")')
  await text("Mar★ina♥")
  await type(" x")
  await text("Mar★ xina♥")
  check(await evaluate(`document.activeElement === ${field}`), "a click on a drawing does not interrupt the typing")
  await evaluate(`${field}.setSelectionRange(3, 4)`)
  await click('sign.button("Estrela")')
  check(await evaluate(`${field}.selectionStart === 4 && ${field}.selectionEnd === 4 && ${field}.value === "Mar★ xina♥"`), "a drawing over itself only moves the caret")
  await click('sign.button("Flor")')
  await text("Mar★🌸 xina♥")
  await evaluate('document.execCommand("undo")')
  await text("Mar★ xina♥")
  check(true, "the field's own undo takes a drawing back")
}
await change('edit("text","Helena ❤\uFE0F")', 'text.startsWith("Helena")')
await capture("heart")
await evaluate('sign.edit("text","Helena 🔥")')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('document.querySelector("[data-slot=issue-bar]").innerText.includes("Os desenhos disponíveis estão abaixo do texto")'), "another emoji points to the drawings")
await change('edit("text","Marina")', 'text === "Marina"')
// Thicker strokes swallow the bridge of the i and its note, and the slider stays under the pointer.
{
  const place = 'JSON.stringify((() => { const thumb = document.querySelector("#thicken").closest("[data-slot=field]").querySelector("[role=slider]").getBoundingClientRect(); return { x: thumb.x + thumb.width / 2, y: thumb.y + thumb.height / 2 } })())'
  // At the end of the panel, a shorter one scrolls back.
  await evaluate('[...document.querySelectorAll("aside p")].filter(p => p.innerText.includes("suportes")).pop().scrollIntoView({ block: "end" })')
  const from = JSON.parse(await evaluate(place))
  const note = 'document.querySelector("aside").innerText.includes("ponte liga")'
  check(await evaluate(note), "the dot of the i hangs from a bridge")
  await mouse("mousePressed", from.x, from.y)
  for (let i = 1; i <= 10; i++) await mouse("mouseMoved", from.x + 20 * i, from.y)
  await waitFor("sign.current().thicken > 1.5")
  await sleep(200)
  check(Math.abs(JSON.parse(await evaluate(place)).y - from.y) < 1, "the slider stays under the pointer when a note goes")
  await mouse("mouseReleased", from.x + 200, from.y)
  await waitFor(`!(${note})`)
  await change('button("Desfazer").click()', "thicken === 0")
}
await change('button("Só letras").click()', 'shape === "letters"')
await change('button("Soltas").click()', 'join === "loose"')
check(await evaluate('document.querySelector("aside").innerText.includes("Escolha uma fonte como Fredoka")'), "loose script letters suggest another font")
// The first load of the suggested font happens with the note still on screen.
await change('button("Fredoka Bold").click()', 'font === "fredoka"')
check(await evaluate('!document.querySelector("aside").innerText.includes("Nesta fonte as letras se ligam") && sign.summary().includes("7 peças")'), "following the suggestion parts the letters")
// A typed fraction between two lines that touch: the advice must end, or every later edit waits forever.
await change('edit("text","Ana\\nÁ")', 'text.includes("Á")')
await change('edit("leading","119.3")', 'leading === 119.3')
check(await evaluate('document.querySelector("aside").innerText.includes("de distância entre linhas para separá-las")'), "letters that touch across lines point to the line spacing")
await change('edit("leading",150)', 'leading === 150')
await change('edit("text","Marina")', 'text === "Marina"')
await change('button("Unidas").click()', 'join === "joined"')
await change('button("Pacifico").click()', 'font === "pacifico"')
await change('button("De mesa").click()', 'shape === "stand"')
await change('edit("text","João")', 'text === "João"')
await evaluate(`{
  window.exportOff = false
  const button = sign.button("Exportar 3MF")
  new MutationObserver(() => { exportOff ||= button.disabled }).observe(button, {attributeFilter: ["disabled"]})
}`)
await change('button("Fredoka Bold").click()', 'font === "fredoka"')
check(await evaluate('!exportOff && sign.button("Exportar 3MF").isConnected'), "export stays enabled while a new font loads")
await change('button("Balão").click()', 'edge === "balloon"')
await capture("stand-balloon")
await change('edit("text","Gonçalves")', 'text === "Gonçalves"')
check(await evaluate('!!sign.button("Dentro da base")'), "a cedilla brings the choice for parts below the line")
await capture("tails")
await change('button("Dentro da base").click()', 'tails === "hide"')
await evaluate('sign.edit("text","_")')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('!!sign.button("À mostra")'), "a text that would sink whole keeps the choice that repairs it")
await change('edit("text","João")', 'text === "João"')
check(await evaluate('!sign.button("Dentro da base")'), "a name without tails does not")
await change('button("Só letras").click()', 'shape === "letters"')
check(await evaluate('sign.summary().includes("1 peça") && document.querySelector("aside").innerText.includes("ponte")'), "joined letters come out in one piece and mention the bridge")
await change('button("Soltas").click()', 'join === "loose"')
check(await evaluate('sign.summary().includes("5 peças")'), "loose letters are counted with the tilde")
await capture("loose")
await change('button("Com placa").click()', 'shape === "plate"')
await capture("contour")
check(await evaluate('document.querySelector("aside").innerText.includes("troca de filamento na primeira camada acima de 4 mm")'), "the plate tells where to change the filament")
await change('button("Parafusos").click()', 'mount === "screws"')
await change('button("Retangular").click()', 'plate === "rect"')
await capture("plate-screws")
await evaluate('sign.edit("text","Oi ♪")')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('sign.current().text === "João" && !sign.button("Exportar 3MF")'), "a missing character keeps the last sign and blocks export")
await evaluate('sign.button("Corrigir").click()')
check(await evaluate('document.activeElement.id === "text"'), "fix focuses the text")
await change('edit("text","Ana Lia\\nBar & Café")', 'text.includes("Café")')
check(await evaluate('!!document.getElementById("leading")'), "a second line brings its spacing")
await change('edit("line2",50)', 'line2 === 50')
check(await evaluate('document.querySelector("aside").innerText.includes("Altura da linha 2: Bar & Café") && document.querySelector("aside").innerText.includes("Letras de 20 mm")'), "the smaller line tells its height")
await capture("lines")
await change('edit("line2",100)', 'line2 === 100')
// A slip of the finger: outlines of kilometre-high letters would freeze or crash the page.
await evaluate('sign.edit("size","99999999")')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('document.getElementById("size").value === "99999999" && sign.current().size === 40'), "a huge height is refused and the last sign stays")
await evaluate('sign.edit("size","40")')
await waitFor('!document.querySelector("[data-slot=issue-bar]")')
await resize(390, 844)
await capture("mobile")
check(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "no horizontal overflow")
await resize(1920, 1080)
const base = "letreiro-ana-lia-bar-cafe-fredoka-placa-40mm"
for (const [label, suffix] of [["Exportar 3MF", ".3mf"], ["3MF em duas cores", "-cores.3mf"], ["STL · peça única", ".stl"], ["STL por cor", "-cores.zip"]]) {
  const before = completed().length
  if (suffix !== ".3mf") {
    // The last menu fades out with its items still in place.
    await waitFor('!document.querySelector("[role=menu]")')
    await evaluate('sign.button("Outros formatos").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}))')
    await waitFor(`!!sign.button("${label}")`)
    if (suffix === "-cores.3mf") await capture("formats")
  }
  const start = performance.now()
  await evaluate(`sign.button("${label}").click()`)
  const file = await waitForDownload(before)
  const data = readFileSync(file.filePath)
  const valid =
    suffix === ".stl"
      ? data.readUInt32LE(80) * 50 + 84 === data.length
      : suffix.endsWith(".3mf")
        ? objectNames(file.filePath).join() === (suffix === ".3mf" ? "Letreiro" : "Placa,Letras,Letreiro")
        : Object.keys(unzipSync(data)).join() === `${base}-placa.stl,${base}-letras.stl`
  check(file.suggestedFilename === base + suffix && valid, base + suffix, Math.round(file.completedAt - start) + " ms")
}
// What to do with a plate is wrong for the next file.
await change('button("De mesa").click()', 'shape === "stand"')
{
  const before = completed().length
  check(await evaluate('!!document.querySelector("[data-slot=export-steps]")'), "the steps wait to be closed")
  await evaluate('sign.button("Exportar 3MF").click()')
  await waitForDownload(before)
  await waitFor('!document.querySelector("[data-slot=export-steps]")')
}
// Short phones: the whole note about the bed, with the height that fits.
for (const [width, height] of [[360, 740], [320, 640]]) {
  await resize(width, height)
  await evaluate('sign.edit("text", "Aniversário da Sophia")')
  await waitFor('document.querySelector("#exportar [role=note]")?.textContent.includes("Use letras de até")')
  await sleep(300)
  check(
    await evaluate('document.querySelector("#exportar [role=note]").getBoundingClientRect().bottom <= sign.button("Exportar 3MF").getBoundingClientRect().top'),
    `the note about the bed stands clear of the export button at ${width} × ${height}`
  )
}
await capture("bed-note-320")
finish()
