// TMPDIR=/var/tmp node scripts/smoke-keychain.mjs [--no-build] [--shots <dir>]
import { readFileSync } from "node:fs"
import { unzipSync } from "fflate"
import { check, completed, evaluate, finish, mouse, objectNames, open, press, resize, shot, sleep, touch, touchScreen, waitFor, waitForDownload } from "./smoke-browser.mjs"
import { holdRequests } from "./hold-requests.mjs"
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
        ? objectNames(file.filePath).join() === (suffix === ".3mf" ? "Ana Lia" : "Fundo,Letras,Ana Lia")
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
// A list: one keychain per line, on beds.
const settings = async (condition) => waitFor(`keychain.current().${condition}`)
const aside = (text) => evaluate(`document.querySelector("aside").innerText.includes(${JSON.stringify(text)})`)
{
  const long = Array.from({ length: 40 }, (_, i) => `BLOCO A ${101 + i}`)
  await evaluate('document.getElementById("text").focus(), document.getElementById("text").select()')
  await evaluate(`document.execCommand("insertText", false, ${JSON.stringify(long.join("\n"))})`)
  await waitFor('document.querySelector("[data-slot=issue-bar]")?.innerText.includes("mude “Linhas do texto”")')
  await evaluate('keychain.button("Um chaveiro por linha").click()')
  await waitFor('document.querySelector("aside").innerText.includes("40 chaveiros em")')
  check(await evaluate('document.getElementById("text").value.endsWith("BLOCO A 140")'), "a list pasted before the choice arrives whole")
  // Padded far past any round limit, with names that wrap and the wrong one last.
  const rows = [...Array.from({ length: 25 }, (_, i) => "W".repeat(38) + (i % 10)), ...Array.from({ length: 33 }, (_, i) => `APTO ${101 + i}`.padEnd(150)), "APTO ♪", "FIM"]
  await evaluate('document.getElementById("text").focus(), document.getElementById("text").select()')
  await evaluate(`document.execCommand("insertText", false, ${JSON.stringify(rows.join("\n"))})`)
  await waitFor('document.querySelector("[data-slot=issue-bar]")?.innerText.includes("Linha 59 (APTO ♪)")')
  const search = (text) => evaluate(`keychain.edit(Object.assign(document.querySelector(".studio-search input"), { id: "section-search" }).id, ${JSON.stringify(text)})`)
  for (const [top, filter] of [[0, ""], [99999, ""], [0, "argola"]]) {
    await evaluate(`document.getElementById("text").scrollTop = ${top}`)
    await search(filter)
    await waitFor(`(document.getElementById("text").offsetHeight === 0) === ${!!filter}`)
    await evaluate('keychain.button("Corrigir").click()')
    await sleep(200)
    const { from, to, caret } = JSON.parse(await evaluate(`JSON.stringify((() => {
      const field = document.getElementById("text"), rest = field.cloneNode()
      rest.value = field.value.slice(0, field.selectionStart)
      rest.style.cssText = "position:absolute;visibility:hidden;overflow:hidden;min-height:0;max-height:none;height:0;width:" + (field.clientWidth + 2) + "px"
      field.after(rest)
      const caret = rest.scrollHeight - 8
      rest.remove()
      return { from: field.scrollTop, to: field.scrollTop + field.clientHeight, caret }
    })())`))
    check(caret - 20 >= from - 1 && caret <= to + 1 && (await evaluate('document.getElementById("text").value.slice(0, document.getElementById("text").selectionStart).endsWith("APTO ♪")')), "fix brings the wrong line into sight", JSON.stringify({ from, to, caret }))
  }
}
await evaluate('keychain.edit("text","Miguel\\nHelena\\nJoão / Pedro\\nMaria Clara\\nZoé\\nEnzo Gabriel")')
await waitFor('document.querySelector("aside").innerText.includes("6 chaveiros em 1 mesa de 260 × 260 mm.")')
await evaluate('document.getElementById("text").focus(), document.getElementById("text").setSelectionRange(0, 0)')
for (const type of ["keyDown", "keyUp"]) await press({ type, key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 })
await settings('text === "Helena"')
check(await aside("Chaveiro 2 de 6 · Helena"), "the preview follows the line of the caret")
await evaluate('keychain.button("Próximo chaveiro").click()')
await settings('text.includes("Pedro")')
check(await aside("Chaveiro 3 de 6 · João Pedro"), "the arrows step through the list")
await evaluate('keychain.button("Estrela").click()')
await settings('text === "João\\nPedro★"')
check(true, "a shape goes on the keychain that the arrows show")
check(await evaluate('[...document.querySelectorAll("[role=status]")].some((e) => e.textContent === "Desenho adicionado na linha 3: estrela. A linha agora é: João / Pedro, estrela.")'), "a shape added to a list is said aloud with its line")
await evaluate('document.getElementById("text").focus(), document.execCommand("undo")')
await evaluate('keychain.edit("text", document.getElementById("text").value.replace("★", ""))')
await settings('text === "João\\nPedro"')
await capture("list")
check(
  await evaluate('[...document.querySelectorAll("#exportar p")].find(p => p.innerText.includes("6 chaveiros")).getBoundingClientRect().bottom + 6 <= keychain.button("Exportar 3MF").getBoundingClientRect().top'),
  "the count of beds stands clear of the export button"
)
{
  // A numbered list from a chat, with a quantity.
  const field = 'document.getElementById("text")'
  const pasted = "1. Alice ♥\n2. 3x Miguel\n3. Zoé"
  const clean = "Alice ♥\n3x Miguel\nZoé"
  const holds = (text) => waitFor(`${field}.value === ${JSON.stringify(text)}`)
  const paste = async () => {
    await evaluate(`${field}.focus(), ${field}.select(), document.execCommand("insertText", false, ${JSON.stringify(pasted)})`)
    await waitFor('!!keychain.button("Tirar os números")')
  }
  await paste()
  await evaluate('keychain.button("Chaveiro anterior").click()')
  await settings('text === "2. 3x Miguel"')
  await capture("list-numbered")
  // From the keyboard: the focus lands on the text, and its own undo brings the numbers back.
  await evaluate('keychain.button("Tirar os números").focus()')
  for (const type of ["keyDown", "keyUp"]) await press({ type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined })
  await holds(clean)
  check(await evaluate('document.activeElement.id === "text" && !keychain.button("Tirar os números")'), "removing the numbers from the keyboard leaves the focus on the list")
  await settings('text === "Miguel"')
  check(await aside("Chaveiros 2 a 4 de 5 · Miguel"), "the preview stays on the same line, now with its quantity")
  await waitFor('document.querySelector("aside").innerText.includes("5 chaveiros em 1 mesa")')
  await capture("list-quantity")
  await evaluate('document.execCommand("undo")')
  await holds(pasted)
  check(true, "the undo of the text brings the numbers back")
  // With the mouse, from outside the text: the same undo, which leaves the caret on its line.
  await evaluate('keychain.button("Próximo chaveiro").click()')
  await settings('text === "3. Zoé"')
  await evaluate('document.activeElement.blur()')
  const [x, y] = JSON.parse(await evaluate('(() => { const b = keychain.button("Tirar os números"); b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]) })()'))
  await mouse("mousePressed", x, y)
  await mouse("mouseReleased", x, y)
  await holds(clean)
  await evaluate('document.execCommand("undo")')
  await holds(pasted)
  await settings('text === "3. Zoé"')
  check(await evaluate(`${field}.selectionStart === ${field}.selectionEnd`), "undoing in the field leaves nothing selected and stays on the line")
  // A tap: no focus on the text, which would open a phone's keyboard, and the editor's undo works.
  await evaluate('document.activeElement.blur()')
  await evaluate('["pointerdown", "click"].forEach((type) => keychain.button("Tirar os números").dispatchEvent(new PointerEvent(type, { bubbles: true, detail: 1, pointerType: "touch" })))')
  await holds(clean)
  check(await evaluate('document.activeElement.id !== "text"'), "a tap removes the numbers without opening the keyboard")
  await evaluate('keychain.button("Desfazer").click()')
  await holds(pasted)
  check(true, "the editor's undo brings only the numbers back")
  // A whole class, pasted before the choice, on phones.
  for (const [width, height] of [[390, 844], [320, 700]]) {
    await resize(width, height)
    await evaluate('keychain.button("No mesmo chaveiro").click()')
    await evaluate(`${field}.focus(), ${field}.select(), document.execCommand("insertText", false, ${JSON.stringify(Array.from({ length: 24 }, (_, i) => `${i + 1}. Aluno ${i + 1}`).join("\n"))}), ${field}.blur()`)
    await evaluate('document.querySelector("[data-slot=inspector-body]").scrollTop = 0')
    await evaluate('keychain.button("Um chaveiro por linha").click()')
    await waitFor('!!keychain.button("Tirar os números")')
    check(await evaluate('keychain.button("Tirar os números").getBoundingClientRect().bottom <= document.getElementById("exportar").getBoundingClientRect().top'), `the notice of a long list stands clear of the export panel at ${width} px`)
    await capture(`list-numbered-${width}`)
  }
  await resize(1920, 1080)
}
{
  const field = 'document.getElementById("text")'
  const pasted = "APTO 101\nPortaria\nApto 101\nGaragem\nPORTARIA"
  await evaluate(`${field}.focus(), ${field}.select(), document.execCommand("insertText", false, ${JSON.stringify(pasted)})`)
  await waitFor('!!keychain.button("Tirar repetidos")')
  check(await aside("Nomes repetidos: APTO 101 (linhas 1, 3); Portaria (linhas 2, 5)"), "repeated names come with their lines, whatever their capitals")
  await capture("list-repeats")
  await resize(320, 700)
  await sleep(300)
  check(await evaluate('keychain.button("Tirar repetidos").getBoundingClientRect().bottom <= keychain.button("Exportar 3MF").getBoundingClientRect().top'), "the repeated names stand clear of the export button on a small phone")
  await capture("list-repeats-320")
  await resize(1920, 1080)
  // The person stays on the same name: from the last line, through the removal and both undos.
  const on = async (name, line) => {
    await settings(`text === ${JSON.stringify(name)}`)
    return evaluate(`${field}.value.slice(0, ${field}.selectionStart).split("\\n").length === ${line}`)
  }
  await evaluate(`${field}.focus(), ${field}.setSelectionRange(${field}.value.length, ${field}.value.length), document.execCommand("insertText", false, "\\nSalão")`)
  const longer = `${pasted}\nSalão`
  const clean = "APTO 101\nPortaria\nGaragem\nSalão"
  const holds = (text) => waitFor(`${field}.value === ${JSON.stringify(text)}`)
  await waitFor('!!keychain.button("Tirar repetidos")')
  await evaluate('keychain.button("Tirar repetidos").click()')
  await holds(clean)
  const removed = (await on("Salão", 4)) && !(await evaluate('!!keychain.button("Tirar repetidos")'))
  await evaluate('document.execCommand("undo")')
  await holds(longer)
  check(removed && (await on("Salão", 6)), "one press removes the repeats, one undo of the field brings them back, and the caret stays on its name")
  await waitFor('!!keychain.button("Tirar repetidos")')
  await evaluate('document.activeElement.blur()')
  await evaluate('["pointerdown", "click"].forEach((type) => keychain.button("Tirar repetidos").dispatchEvent(new PointerEvent(type, { bubbles: true, detail: 1, pointerType: "touch" })))')
  await holds(clean)
  await evaluate('keychain.button("Desfazer").click()')
  await holds(longer)
  check(await on("Salão", 6), "the editor's undo stays on the same name too")
  await evaluate('keychain.button("Refazer").click()')
  await holds(clean)
  check(await on("Salão", 4), "the editor's redo follows the same name")
  await evaluate('keychain.edit("text", "Ana\\nBia\\nAna\\nLua")')
  await waitFor('!!keychain.button("Tirar repetidos")')
  await evaluate('keychain.button("Tirar repetidos").click()')
  await holds("Ana\nBia\nLua")
  for (const previous of ["Ana\nBia\nAna\nLua", clean, longer]) {
    await evaluate('keychain.button("Desfazer").click()')
    await holds(previous)
  }
  check(await on("Salão", 6), "a second cleanup retains the earlier undo position")
  await evaluate(`keychain.edit("text", ${JSON.stringify(Array.from({ length: 61 }, (_, i) => `Nome ${i % 40}`).join("\n"))})`)
  await waitFor('!!keychain.button("Tirar repetidos") && document.querySelector("[data-slot=issue-bar]")?.innerText.includes("61 chaveiros")')
  await evaluate('keychain.button("Tirar repetidos").click()')
  await waitFor('document.querySelector("aside").innerText.includes("40 chaveiros em")')
  check(true, "a list over the limit can lose its repeats")
  await evaluate('keychain.edit("text", "Ana\\nBia\\nAna")')
  await sleep(150)
  const early = await evaluate('!!keychain.button("Tirar repetidos")')
  await evaluate('keychain.edit("text", "Ana\\nBia\\nAna Lia")')
  await sleep(1000)
  check(!early && !(await evaluate('!!keychain.button("Tirar repetidos")')), "a name typed through another one is not called a repeat")
  const remove = 'keychain.button("Tirar repetidos")'
  const note = 'document.querySelector("[data-slot=export-choice] [role=status]").innerText'
  const edit = (text) => evaluate('keychain.edit("text", ' + JSON.stringify(text) + ')')
  await edit("Ana\nBia\nLua\nAna")
  await waitFor("!!" + remove)
  await evaluate(`${field}.focus(), ${field}.setSelectionRange(0, 0)`)
  for (const type of ["keyDown", "keyUp"]) await press({ type, key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 })
  await settings('text === "Bia"')
  await evaluate(remove + ".click()")
  await holds("Ana\nBia\nLua")
  for (const type of ["keyDown", "keyUp"]) await press({ type, key: "End", code: "End", windowsVirtualKeyCode: 35, modifiers: 2 })
  await settings('text === "Lua"')
  await evaluate('document.execCommand("insertText", false, "\\nAna")')
  await holds("Ana\nBia\nLua\nAna")
  check(await on("Ana", 4), "a paste that restores the original text stays at the insertion point")
  await evaluate('document.execCommand("insertText", false, "x")')
  await holds("Ana\nBia\nLua\nAnax")
  await evaluate('keychain.button("Fredoka Bold").click()')
  await edit("APARTAMENTO 101 BLOCO B\nAparTamento 101 bloco B")
  await waitFor("!!" + remove + ' && !!document.querySelector("#exportar [role=note]")')
  for (const [width, height] of [[320, 640], [390, 640], [320, 700]]) {
    await resize(width, height)
    await sleep(350)
    check(await evaluate(`(() => {
      const button = ${remove}, r = button.getBoundingClientRect()
      const bottom = document.querySelector("[data-slot=export-choice] p").getBoundingClientRect().bottom
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        && Math.max(bottom, r.bottom) <= document.querySelector("#exportar [data-slot=button-group]").getBoundingClientRect().top
    })()`), `bed advice leaves the whole repeat notice and its action clear at ${width} × ${height}`)
  }
  await resize(1920, 1080)
  await evaluate('keychain.button("Pacifico").click()')
  await edit("2x A\n3x A\n2x B\n3x B\n2x C\n3x C\nD\nD")
  await waitFor('!!keychain.button("Ver todos")')
  check(await evaluate(note + '.includes("D (linhas 7, 8)")'), "the compact notice prioritizes the lines removal affects")
  await evaluate('keychain.button("Ver todos").click()')
  await waitFor('document.querySelector("[role=dialog]")?.innerText.includes("C (linhas 5, 6)")')
  await evaluate('document.querySelector("[role=dialog] [data-slot=dialog-close]").click()')
  await waitFor('!document.querySelector("[role=dialog]")')
  await evaluate(remove + ".click()")
  await holds("2x A\n3x A\n2x B\n3x B\n2x C\n3x C\nD")
  check(true, "the full list includes the omitted group, and every explicit order stays")
  await edit("Ana\nBia\nAna")
  await waitFor(note + '.includes("Ana (linhas 1, 3)")')
  await edit("Ana\nBia\nAna\nAna")
  await sleep(130)
  check(await evaluate(note + '.includes("Ana (linhas 1, 3)")'), "a new occurrence of a known repeat waits for a pause")
  await edit("Ana\nBia\nAna\nBia")
  await sleep(200)
  await evaluate(remove + ".click()")
  await holds("Ana\nBia")
  check(true, "removal includes new groups even before the pause")
}
await evaluate('keychain.edit("text","Miguel\\nBia ♪\\nAna")')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('document.querySelector("[data-slot=issue-bar]").innerText.includes("Linha 2 (Bia ♪): tire ♪")'), "a wrong line is named before the export")
await evaluate('keychain.button("Próximo chaveiro").click()')
await settings('text === "Miguel"')
await evaluate('keychain.button("Chaveiro anterior").click()')
await settings('text === "Ana"')
check(await evaluate('!document.querySelector("main").innerText.includes("último chaveiro válido")'), "the other names of a list with a wrong line still show")
await evaluate('keychain.button("Corrigir").click()')
await waitFor('document.activeElement.id === "text" && document.activeElement.selectionStart === 12')
check(true, "fix goes to the wrong line")
await evaluate(`keychain.edit("text",${JSON.stringify(Array.from({ length: 30 }, (_, i) => `APTO ${101 + i}`).join("\n"))})`)
await waitFor('!!keychain.button("Baixar 2 mesas (ZIP)")')
{
  const before = completed().length
  await evaluate('keychain.button("Baixar 2 mesas (ZIP)").click()')
  await waitFor('document.querySelector("aside").innerText.includes("de 30")')
  await capture("list-export")
  const file = await waitForDownload(before)
  const names = Object.keys(unzipSync(readFileSync(file.filePath)))
  check(file.suggestedFilename.endsWith("-2-mesas.zip") && names.length === 2 && names[1].endsWith("-mesa-2-de-2.3mf"), file.suggestedFilename)
}
// The keyboard keeps its place while a file is made.
await evaluate('keychain.edit("text","Miguel\\nAna")')
await waitFor('document.querySelector("aside").innerText.includes("2 chaveiros em 1 mesa")')
const enter = async () => {
  for (const type of ["keyDown", "keyUp"]) await press({ type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined })
}
for (const [label, open] of [["Exportar 3MF", false], ["Outros formatos", true]]) {
  await holdRequests(evaluate, "export")
  const before = completed().length
  await evaluate(`keychain.button(${JSON.stringify(label)}).focus()`)
  await enter()
  if (open) {
    await waitFor('document.activeElement.role === "menuitem"')
    await enter()
  }
  await waitFor("backlog.held.length === 1 && !document.querySelector('[role=menu]')")
  await enter()
  await sleep(200)
  check(
    await evaluate(`document.activeElement.ariaDisabled === "true" && backlog.held.length === 1 && !document.querySelector("[role=menu]") && document.activeElement.matches("#exportar button")`),
    `${label} keeps the focus and ignores a second press during the export`
  )
  check(await evaluate('getComputedStyle(document.activeElement).opacity === "1" && document.activeElement.matches(":focus-visible")'), "the busy focus indicator stays opaque")
  await evaluate("backlog.resume()")
  await waitForDownload(before)
  await waitFor(`document.activeElement === keychain.button(${JSON.stringify(label)}) && document.activeElement.ariaDisabled !== "true"`)
  check(true, `${label} has the focus after the export`)
}
{
  for (const input of ["mouse", "touch"]) {
    const before = completed().length
    const button = 'document.querySelector("#exportar [data-export]")'
    await holdRequests(evaluate, "export")
    await evaluate(button + ".click()")
    await waitFor("backlog.held.length === 1")
    const [x, y] = JSON.parse(await evaluate(`(() => { const r = ${button}.getBoundingClientRect(); return JSON.stringify([r.x + r.width/2, r.y + r.height/2]) })()`))
    if (input === "touch") {
      await touchScreen(true)
      await touch("touchStart", [{ x, y }])
    } else await mouse("mousePressed", x, y)
    await evaluate("backlog.resume()")
    await waitForDownload(before)
    await waitFor(button + '.ariaDisabled !== "true"')
    await holdRequests(evaluate, "export")
    if (input === "touch") {
      await touch("touchEnd")
      await touchScreen(false)
    } else await mouse("mouseReleased", x, y)
    await sleep(250)
    check(await evaluate("!backlog.held.length"), `a ${input} press spanning completion cannot start another export`)
    await evaluate("backlog.resume()")
  }
  // A key held for longer than several exports take.
  const down = (autoRepeat) => press({ type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", autoRepeat })
  const up = () => press({ type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 })
  for (const [label, files] of [["Exportar 3MF", 1], ["Outros formatos", 0]]) {
    const before = completed().length
    await evaluate(`keychain.button(${JSON.stringify(label)}).focus()`)
    await down(false)
    for (let i = 0; i < 40; i++) {
      await down(true)
      await sleep(40)
    }
    await up()
    await sleep(600)
    check(completed().length - before === files, `holding Enter on ${label} saves ${files} file(s)`, String(completed().length - before))
  }
  for (const type of ["keyDown", "keyUp"]) await press({ type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 })
  await waitFor("!document.querySelector('[role=menu]')")

  // Other keys go through the button of a running export, and its cancel button hands the focus back.
  await evaluate('keychain.edit("text","Sala 1,5 ❤️ Lia")')
  await evaluate('keychain.button("Estrela").focus(), keychain.button("Estrela").click()')
  await waitFor('document.getElementById("text").value.includes("★")')
  const said = '[...document.querySelectorAll("[role=status]")].some((e) => e.textContent.startsWith("Desenho adicionado"))'
  await waitFor(said)
  const spoken = await evaluate('[...document.querySelectorAll("[role=status]")].map((e) => e.textContent).find((text) => text.startsWith("Desenho adicionado"))')
  check(spoken.endsWith(": estrela. A linha agora é: Sala 1,5, coração, Lia, estrela.") || spoken.endsWith(": estrela. O texto agora é: Sala 1,5, coração, Lia, estrela."), "the text is read with its own commas and the shapes by name", spoken)
  await holdRequests(evaluate, "export")
  await evaluate('keychain.button("Exportar 3MF").focus()')
  await enter()
  await waitFor("backlog.held.length === 1")
  for (const type of ["rawKeyDown", "keyUp"]) await press({ type, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 })
  await waitFor('!document.getElementById("text").value.includes("★")')
  check(!(await evaluate(said)), "undo works from the button of a running export and clears what was said")
  await waitFor('!!keychain.button("Cancelar")')
  await evaluate('keychain.button("Cancelar").focus()')
  await enter()
  await waitFor('!keychain.button("Cancelar")')
  check(await evaluate('document.activeElement === keychain.button("Exportar 3MF")'), "cancelling hands the focus back to the export button")
  await evaluate("backlog.held.length = 0, backlog.resume()")
}
await evaluate('keychain.edit("text", "W".repeat(30))')
await waitFor('document.getElementById("bed-note").textContent.includes("não cabe na mesa")')
{
  const heard = '[...document.querySelectorAll("[role=status]")].filter((e) => e.textContent.includes("não cabe na mesa")).map((e) => e.textContent).join()'
  const [note, first] = JSON.parse(await evaluate(`JSON.stringify([document.getElementById(keychain.button("Exportar 3MF").getAttribute("aria-describedby")).textContent, ${heard}])`))
  check(note === first, "the note about the bed is announced and describes the export button")
  await evaluate('keychain.edit("text", "W".repeat(34))')
  await waitFor(`document.getElementById("bed-note").textContent !== ${JSON.stringify(note)}`)
  check((await evaluate(heard)) === "", "changing dimensions clears stale advice without another announcement")
  await evaluate('keychain.edit("text", "W".repeat(35))')
  await waitFor('keychain.current().text.length === 35')
  check((await evaluate(heard)) === "", "a third size still does not repeat the announcement")
}
{
  await evaluate('keychain.edit("text","")')
  await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
  await sleep(1100)
  await evaluate('keychain.button("Estrela").focus(), keychain.button("Estrela").click()')
  await waitFor('!!keychain.button("Exportar 3MF")')
  await holdRequests(evaluate, "export")
  await evaluate('keychain.button("Outros formatos").focus()')
  await enter()
  await waitFor('document.activeElement.role === "menuitem"')
  await enter()
  await waitFor('backlog.held.length === 1 && document.activeElement.ariaDisabled === "true"')
  for (const type of ["rawKeyDown", "keyUp"]) await press({ type, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 })
  await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
  check(await evaluate('document.activeElement.id === "exportar"'), "undo to invalid text leaves focus on the export panel")
  const before = completed().length
  await evaluate("backlog.resume()")
  await waitForDownload(before)
  check(await evaluate('document.activeElement.id === "exportar"'), "focus stays there after the original export finishes")
  await evaluate('keychain.edit("text", "W".repeat(30))')
}
await resize(390, 844)
await capture("list-mobile")
check(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "no horizontal overflow with a list")
await evaluate('keychain.edit("text","\\nAna\\nBia\\nCaio")')
await waitFor('sessionStorage.getItem("printbench:rascunho:letras:chaveiro").includes("Caio")')
await open("/letras/chaveiro/")
await waitFor('!!document.querySelector("[data-preview-stats]")?.dataset.traceId')
await evaluate('[...document.querySelectorAll("button")].find(b => b.ariaLabel === "Coração").click()')
await waitFor('document.getElementById("text").value === "\\nAna♥\\nBia\\nCaio"')
check(true, "after a reload, a shape goes on the keychain on screen")
finish()
