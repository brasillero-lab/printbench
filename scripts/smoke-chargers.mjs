// Run through smoke-nav.mjs --chargers to share its browser and temporary profile.
import { checkPreviewControls } from "./check-preview-controls.mjs"
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs"
import { join } from "node:path"
import { strFromU8, unzipSync } from "fflate"
import { holdRequests } from "./hold-requests.mjs"

export async function smokeChargers({
  evaluate,
  send,
  page,
  click,
  key,
  waitFor,
  check,
  userDir,
}) {
  const metrics = (width, height) =>
    send(
      "Emulation.setDeviceMetricsOverride",
      { width, height, deviceScaleFactor: 1, mobile: false },
      page
    )
  const shots = process.env.CHARGER_SHOTS
  const shot = async (name) => {
    if (!shots) return
    mkdirSync(shots, { recursive: true })
    const { data } = await send(
      "Page.captureScreenshot",
      { format: "png" },
      page
    )
    writeFileSync(join(shots, name + ".png"), Buffer.from(data, "base64"))
  }
  await metrics(1920, 1080)
  await send(
    "Browser.setDownloadBehavior",
    { behavior: "allow", downloadPath: userDir },
    page
  )
  await waitFor(
    // .pb-section comes after hydration; before it, router.push is lost.
    'window.next?.router && !!document.querySelector(".pb-section")'
  )
  await evaluate('window.next.router.push("/gridfinity/")')
  const tile = '.pb-tile a[href="/gridfinity/porta-carregadores/"]'
  await waitFor(`!!document.querySelector('${tile}')`)
  await click(tile)
  const stats = 'document.querySelector("[data-preview-stats]")'
  const grid =
    'JSON.parse(document.querySelector("main")?.dataset.previewSettings ?? "null")'
  const settled = async (edit) => {
    const before = await evaluate(`${stats}?.dataset.traceId`)
    await edit()
    await waitFor(
      `${stats}?.dataset.traceId && ${stats}.dataset.traceId !== "${before}"`
    )
  }
  const press = (name) =>
    evaluate(
      `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '${name}' || b.getAttribute('aria-label') === '${name}').click()`
    )
  const inputValue = (selector, value) =>
    evaluate(`(() => {
      const input=document.querySelector('${selector}')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, ${value})
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
  const field = (axis) => `input[id="${axis}"]`
  const size = (axis, count) => settled(() => inputValue(field(axis), count))
  const editor = 'document.querySelector("[data-cell-editor][data-state=open]")'
  const cell = async (id) => {
    await evaluate(`(() => {
      const list=document.querySelector('select[aria-label="Selecionar pelo endereço"]')
      list.value='${id}'
      list.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
    await waitFor(`!!${editor}`)
  }
  const escape = async () => {
    await key("Escape", "Escape", 27)
    await waitFor(`!${editor}`)
  }
  const frames = () =>
    evaluate(
      "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))"
    )
  const mouse = async (pos) => {
    for (const type of ["mousePressed", "mouseReleased"])
      await send(
        "Input.dispatchMouseEvent",
        { type, ...pos, button: "left", clickCount: 1 },
        page
      )
  }
  const fits = () =>
    evaluate(`(() => {
    const panel=${editor}.getBoundingClientRect(),a=document.querySelector('[data-slot="popover-anchor"]').getBoundingClientRect()
    return panel.left>=0 && panel.top>=0 && panel.right<=innerWidth && panel.bottom<=innerHeight &&
      (panel.left>=a.right || panel.right<=a.left || panel.top>=a.bottom || panel.bottom<=a.top)
  })()`)
  const setType = (type) => settled(() => click(`button[data-plug="${type}"]`))
  await waitFor(`${stats}?.dataset.traceId`)
  await checkPreviewControls(evaluate, check)
  check(
    await evaluate(
      `${grid}.cells.length === 1 && ${grid}.cells[0].type === "br10" && ${grid}.cells[0].turn === 0.5`
    ),
    "default Brazilian holder"
  )
  await settled(() => press("Econômico"))
  check(
    await evaluate(
      `${grid}.footStyle === "recessed" && /atravessam até o rebaixo/.test(document.querySelector("aside").textContent)`
    ),
    "recessed feet rebuild the holder and explain the open pin holes"
  )
  await settled(() => press("Maciço"))
  const picker = 'select[aria-label="Selecionar pelo endereço"]'
  const pickerVisible = `document.querySelector('${picker}').checkVisibility() && document.querySelector('${picker}').closest('[data-slot="native-select-wrapper"]').parentElement.getBoundingClientRect().width > 120`
  const hint = `document.querySelector('[data-slot="edit-hint"]')`
  check(
    await evaluate(
      `${hint}.innerText === "Clique na peça para editar o encaixe" && !(${pickerVisible})`
    ),
    "the preview shows selection guidance with the address list reserved for keyboard focus"
  )
  check(
    await evaluate(`(() => {
      const box = ${hint}.getBoundingClientRect()
      const summary = document.querySelector('[data-slot="part-summary"]').getBoundingClientRect()
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      return document.querySelector('[aria-label="Modo do 3D"] button').disabled &&
        Math.abs(x - document.querySelector('main').getBoundingClientRect().width / 2) < 1 &&
        Math.abs(y - summary.y - summary.height / 2) < 1 &&
        document.elementFromPoint(x, y) === document.querySelector('canvas')
    })()`),
    "the hint aligns with the summary, lets pointer events reach the scene and a single cell can't be removed"
  )
  await evaluate(`document.querySelector('${picker}').focus()`)
  check(
    await evaluate(pickerVisible),
    "keyboard focus reveals the list of addresses"
  )
  await evaluate(`document.querySelector('${picker}').blur()`)
  await metrics(1024, 850)
  for (const expanded of [false, true]) {
    if (expanded) await evaluate(`${stats}.click()`)
    await evaluate(`document.querySelector('${picker}').focus()`)
    await frames()
    check(
      await evaluate(`(() => {
        const list = document.querySelector('${picker}').getBoundingClientRect()
        const summary = document.querySelector('[data-slot="part-summary"]').getBoundingClientRect()
        const time = ${stats}.parentElement.getBoundingClientRect()
        return list.top >= summary.bottom && (list.top >= time.bottom || list.right <= time.left)
      })()`),
      `the address picker clears dimensions and timing (expanded=${expanded})`
    )
    await evaluate(`document.querySelector('${picker}').blur()`)
  }
  await evaluate(`${stats}.click()`)
  await metrics(1920, 1080)
  await frames()
  await shot("default")
  const middle = await evaluate(
    `(() => { const b=document.querySelector('canvas').getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2} })()`
  )
  await send(
    "Input.dispatchMouseEvent",
    {
      type: "mousePressed",
      ...middle,
      button: "left",
      buttons: 1,
      clickCount: 1,
    },
    page
  )
  for (const dx of [22, 0])
    await send(
      "Input.dispatchMouseEvent",
      { type: "mouseMoved", x: middle.x + dx, y: middle.y, buttons: 1 },
      page
    )
  await send(
    "Input.dispatchMouseEvent",
    { type: "mouseReleased", ...middle, button: "left", clickCount: 1 },
    page
  )
  await frames()
  check(
    await evaluate(`!${editor}`),
    "orbiting back to the start does not edit a cell"
  )
  await mouse(middle)
  await waitFor(`${editor}?.getAttribute("aria-label")==="Célula A1"`)
  await frames()
  check(
    await evaluate(`[...${editor}.querySelectorAll("button[data-plug]")].every(button=>{
    const svg=button.querySelector("svg"), icon=svg.getBoundingClientRect()
    const label=document.createRange()
    label.selectNodeContents(button.lastChild)
    const text=label.getBoundingClientRect()
    return svg.clientWidth===32 && icon.bottom<=text.top && text.bottom<button.getBoundingClientRect().bottom
  })`),
    "plug icons sit above their labels without clipping"
  )
  await shot("single")
  await settled(() => press("Girar 45° para a direita"))
  check(
    await evaluate(`${grid}.cells[0].turn===0`),
    "clockwise step reaches zero"
  )
  await settled(() => press("Restaurar Rotação para 45°"))
  check(
    await evaluate(
      `document.activeElement.getAttribute("aria-label")==="Girar 45° para a esquerda"`
    ),
    "restoring the rotation keeps focus in the cell editor"
  )
  await escape()
  const columns = "charger-columns",
    rows = "charger-rows"
  const slider = '[role=slider][aria-label="Colunas (X) (u)"]'
  await evaluate(`document.querySelector('${slider}').focus()`)
  await settled(() => key("End", "End", 35))
  check(await evaluate(`${grid}.columns===10`), "column slider reaches ten")
  await size(columns, 3)
  check(
    await evaluate(`${hint}.innerText === "Clique em uma célula para editar"`),
    "a grid starts with just the cell action"
  )
  await press("Vista de cima")
  await evaluate(
    "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))"
  )
  const center = middle
  await mouse(center)
  await waitFor(`${editor}?.getAttribute("aria-label")==="Célula B1"`)
  await frames()
  await shot("cell")
  check(
    await evaluate(`(() => {
      const panel = ${editor}.getBoundingClientRect()
      const footer = document.querySelector('[data-slot="preview-controls"]')
      return panel.top >= ${hint}.getBoundingClientRect().bottom &&
        panel.bottom <= footer.getBoundingClientRect().top &&
        ${editor}.scrollHeight <= ${editor}.clientHeight
    })()`),
    "the top view fits the cell menu between the shortcuts and the footer"
  )
  check(
    (await fits()) &&
      (await evaluate('!document.querySelector("aside [data-plug]")')),
    "the cell editor opens beside the cell and outside the sidebar"
  )
  await metrics(1280, 480)
  await frames()
  check(
    (await fits()) && (await evaluate(`(() => {
      const buttons = [...${editor}.querySelectorAll('[data-plug], [aria-label="Fechar edição"]')]
      return buttons.length === 8 && buttons.every(button => {
        const b = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))
      })
    })()`)),
    "the single-row menu keeps every plug and the close button reachable in a short window"
  )
  await metrics(1920, 1080)
  await frames()
  const left = { x: center.x - 400, y: center.y },
    right = { x: center.x + 400, y: center.y }
  await mouse(left)
  await waitFor(`${editor}?.getAttribute("aria-label")==="Célula A1"`)
  await mouse({ ...right, modifiers: 2 })
  await waitFor(`${editor}?.getAttribute("aria-label")==="2 células"`)
  await mouse({ ...right, modifiers: 2 })
  await waitFor(`${editor}?.getAttribute("aria-label")==="Célula A1"`)
  await mouse({ ...right, modifiers: 8 })
  await waitFor(`${editor}?.getAttribute("aria-label")==="3 células"`)
  await mouse({ ...center, modifiers: 8 })
  await waitFor(`${editor}?.getAttribute("aria-label")==="2 células"`)
  await mouse(left)
  await waitFor(`${editor}?.getAttribute("aria-label")==="Célula A1"`)
  check(
    await evaluate(
      `${hint}.innerText.includes("Ctrl/⌘ + clique") && ${hint}.innerText.includes("Shift + clique")`
    ),
    "Ctrl toggles one cell and Shift expands and shrinks the range"
  )
  await press("Selecionar várias")
  await frames()
  check(
    await evaluate(`${hint}.innerText === "Clique para adicionar ou remover células"`),
    "the hint follows the active multi-select mode"
  )
  await shot("multi")
  await mouse(right)
  await frames()
  await waitFor(`${editor}?.getAttribute("aria-label")==="2 células"`)
  check(
    await evaluate(
      `${editor}.querySelector("button[aria-pressed=true][data-plug=br10]")!==null`
    ),
    "switch and extend selection directly in the scene"
  )
  for (const [button, buttons] of [
    ["right", 2],
    ["middle", 4],
  ])
    for (const pos of [{ x: 110, y: 176 }, center]) {
      await evaluate(`${editor}.querySelector("[data-plug]").focus()`)
      await send(
        "Input.dispatchMouseEvent",
        { type: "mousePressed", ...pos, button, buttons, clickCount: 1 },
        page
      )
      await send(
        "Input.dispatchMouseEvent",
        { type: "mouseReleased", ...pos, button, clickCount: 1 },
        page
      )
    }
  await frames()
  check(
    await evaluate(`${editor}?.getAttribute("aria-label")==="2 células"`),
    "right and middle presses on the scene keep the cell editor open"
  )
  await mouse({ x: 110, y: 176 })
  await waitFor(`!${editor}`)
  await mouse(center)
  await waitFor(`!!${editor}`)
  await escape()
  check(
    await evaluate('document.activeElement.id==="previa"'),
    "Escape returns focus to the preview"
  )
  await mouse(center)
  await waitFor(`${editor}?.getAttribute("aria-label")==="Célula B1"`)
  await setType("br20")
  await settled(() => press("Restaurar Encaixe para Brasil 10 A"))
  check(
    await evaluate(`document.activeElement.dataset.plug==="br10"`),
    "restoring the plug focuses its button"
  )
  await setType("br20")
  await press("Fechar edição")
  await waitFor(`!${editor}`)
  check(
    await evaluate('document.activeElement.id==="previa"'),
    "closing the cell editor returns focus to the preview"
  )
  // Resize without leaving the editor, as Ctrl+Z would.
  await cell("C1")
  await press("Selecionar várias")
  await size(columns, 2)
  await size(columns, 3)
  await frames()
  check(
    await evaluate(`!${editor}`),
    "a resize ends the selection instead of reviving it later"
  )
  await size(rows, 2)
  for (const [id, type] of [
    ["C1", "eu"],
    ["A2", "us"],
    ["B2", "b"],
    ["C2", "jp"],
  ]) {
    await cell(id)
    await setType(type)
  }
  const types = `${grid}.cells.map(c=>c.type).join(",")`
  check(
    await evaluate(`${types} === "br10,br20,eu,us,b,jp"`),
    "pick from the 3D scene and preserve all six plug types"
  )
  await frames()
  await evaluate(`${editor}.querySelector("button[data-plug=jp]").focus()`)
  await shot("mixed")
  check(await fits(), "cell menu avoids the selected plug in perspective")
  await press("Selecionar várias")
  await cell("B2")
  await settled(() => press("Girar 45° para a esquerda"))
  check(
    await evaluate(
      `${grid}.cells.map(c=>c.turn).join() === "0.5,0.5,0.5,0.5,1,1"`
    ),
    "rotate just the selection"
  )
  await setType("none")
  await settled(() => press("Desfazer"))
  check(
    await evaluate(`${types} === "br10,br20,eu,us,b,jp"`),
    "undo a batch removal"
  )
  await escape()
  const hintY = `${hint}.getBoundingClientRect().top`
  const hintBefore = await evaluate(hintY)
  await settled(() => press("Carregadores"))
  check(
    (await evaluate(hintY)) === hintBefore,
    "lifting controls keep the selection hint in place"
  )
  const lift = `document.querySelector('[aria-label="Levantar carregadores"]')`
  await evaluate(`${lift}.focus()`)
  await key("End", "End", 35)
  await waitFor(`${lift}.getAttribute('aria-valuenow') === "44"`)
  check(
    await evaluate(`${types} === "br10,br20,eu,us,b,jp"`),
    "lift examples without editing the holder"
  )
  await frames()
  check(
    await evaluate(`(() => {
      const b = label => document.querySelector('[aria-label="' + label + '"]').getBoundingClientRect()
      const view = b("Visualização"), slider = b("Levantar carregadores"), camera = b("Câmera")
      return view.right < slider.left && slider.right < camera.left &&
        view.top <= slider.top && slider.bottom <= view.bottom
    })()`),
    "the lift slider sits between the view and camera controls"
  )
  await shot("examples")
  await evaluate(
    `document.querySelector('button[aria-label="Outros formatos"]').focus()`
  )
  await key("Enter", "Enter", 13)
  await waitFor("!!document.querySelector('[role=\"menu\"]')")
  check(
    await evaluate(
      `document.querySelector('[role="menu"]').innerText.includes("STL")`
    ),
    "the format menu offers STL from the keyboard"
  )
  await key("Escape", "Escape", 27)
  await waitFor("!document.querySelector('[role=\"menu\"]')")
  const save = async (dims) => {
    const file = join(userDir, "porta-carregadores-" + dims + ".3mf")
    if (dims === "3x2") await holdRequests(evaluate, "export")
    let start = performance.now()
    await press("Exportar 3MF")
    if (dims === "3x2") {
      await waitFor("backlog.held.length === 1")
      await evaluate(
        `document.querySelector('button[aria-label="Outros formatos"]').closest('[data-slot="tooltip-trigger"]')?.focus()`
      )
      await frames()
      check(
        await evaluate(
          `document.querySelector('[role="tooltip"]')?.textContent.includes("Aguarde o fim da exportação.")`
        ),
        "the disabled format menu explains the export in progress"
      )
      start = performance.now()
      await evaluate("backlog.resume()")
    }
    while (!existsSync(file) && performance.now() - start < 20000)
      await new Promise((r) => setTimeout(r, 25))
    const ms = performance.now() - start
    const xml = strFromU8(unzipSync(readFileSync(file))["3D/3dmodel.model"])
    check(
      (xml.match(/<object /g) ?? []).length === 1 &&
        xml.includes('name="Porta-carregadores"'),
      "only the holder is in the 3MF",
      dims +
        " · " +
        ms.toFixed(1) +
        " ms · " +
        (xml.match(/<triangle /g) ?? []).length +
        " triangles"
    )
  }
  await save("3x2")
  await send("Emulation.setTouchEmulationEnabled", { enabled: true }, page)
  await metrics(375, 812)
  await waitFor("innerWidth === 375")
  await frames()
  await cell("A1")
  await frames()
  check(
    await evaluate(`${hint}.innerText === "Toque em uma célula para editar"`),
    "touch guidance omits keyboard shortcuts after selection"
  )
  await waitFor('!document.querySelector("[data-sonner-toast]")')
  await shot("mobile")
  check(
    (await fits()) &&
      (await evaluate(
        `${editor}.getBoundingClientRect().bottom < document.querySelector('#exportar button').getBoundingClientRect().top`
      )),
    "cell editor stays visible on mobile and leaves export available"
  )
  await escape()
  check(
    await evaluate(
      'document.documentElement.scrollWidth <= innerWidth && document.querySelector("aside").scrollWidth <= document.querySelector("aside").clientWidth'
    ),
    "compact mobile layout"
  )
  await send("Emulation.setTouchEmulationEnabled", { enabled: false }, page)
  await metrics(1920, 1080)
  await send("Page.reload", {}, page)
  await waitFor(
    `document.querySelector('[data-slot="draft-notice"]') && ${stats}?.dataset.traceId`
  )
  check(
    await evaluate(
      `${types} === "br10,br20,eu,us,b,jp" && ${grid}.cells[4].turn === 1`
    ),
    "recover the whole draft"
  )
  await press("Retomar rascunho")
  await cell("A1")
  await press("Todas")
  await setType("br20")
  await settled(() => press("Desfazer"))
  await escape()
  const track = await evaluate(`(() => {
    const b=document.querySelector('${slider}').closest('[data-slot="slider"]').getBoundingClientRect()
    return {left:b.left+1, right:b.right-1, y:b.y+b.height/2}
  })()`)
  const drag = (type, x) =>
    send(
      "Input.dispatchMouseEvent",
      {
        type,
        x,
        y: track.y,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      },
      page
    )
  await evaluate(`document.querySelector('${field(rows)}').focus()`)
  await inputValue(field(rows), 5)
  const thumbX = await evaluate(`(() => {
    const b = document.querySelector('${slider}').getBoundingClientRect()
    return b.x + b.width / 2
  })()`)
  await drag("mousePressed", thumbX)
  await drag("mouseMoved", track.left)
  await drag("mouseReleased", track.left)
  await waitFor(`${grid}.columns===1`)
  check(await evaluate(`${grid}.rows===5`), "dragging columns keeps the row count just typed")
  await press("Desfazer")
  await waitFor(`${grid}.columns===3`)
  check(await evaluate(`${grid}.rows===5`), "the drag and the typed edit undo separately")
  await press("Desfazer")
  await waitFor(`${grid}.columns===3 && ${grid}.rows===2`)
  await drag("mousePressed", track.left)
  await waitFor(`${grid}.columns===1`)
  check(
    await evaluate(`${grid}.columns===1 && ${types}==="br10,us" &&
      JSON.parse(sessionStorage.getItem("printbench:gridfinity:chargers:1")).columns===3`),
    "the preview shrinks before release without overwriting the saved grid"
  )
  await holdRequests(evaluate)
  for (const n of [4, 6, 8]) {
    await drag("mouseMoved", track.left + ((track.right - track.left) * (n - 1)) / 9)
    await waitFor(`document.querySelector('${field(columns)}').value==="${n}"`)
    if (n === 4) await waitFor("backlog.held[0]?.message.grid.columns === 4")
  }
  await evaluate("backlog.send()")
  await waitFor(`${grid}.columns===4`)
  await waitFor("backlog.held[0]?.message.grid.columns === 8")
  check(
    await evaluate(`${grid}.columns===4 && ${grid}.cells[6].type==="jp"`),
    "show completed work during the drag and skip superseded queued sizes"
  )
  await Promise.all([
    drag("mouseMoved", track.right),
    drag("mouseReleased", track.right),
  ])
  await waitFor(`document.querySelector('${field(columns)}').value==="10"`)
  await save("10x2")
  await evaluate("backlog.resume()")
  await waitFor(`${grid}.columns===10`)
  await frames()
  check(
    await evaluate(`${grid}.columns===10 && ${grid}.cells[12].type==="jp"`),
    "dragging through a smaller size keeps existing edge cells"
  )
  await settled(() => press("Desfazer"))
  check(
    await evaluate(`${types}==="br10,br20,eu,us,b,jp"`),
    "one undo restores the size"
  )
  await evaluate(`document.querySelector('${field(columns)}').focus()`)
  await inputValue(field(columns), 1)
  await frames()
  check(
    await evaluate(
      `${grid}.columns===3 && document.querySelector('${field(columns)}').value==="1"`
    ),
    "typing an intermediate size does not remove cells"
  )
  await inputValue(field(columns), 10)
  await settled(() => key("Enter", "Enter", 13))
  check(
    await evaluate(`${grid}.columns===10 && ${grid}.cells[12].type==="jp"`),
    "Enter applies the typed size once"
  )
  await settled(() => press("Desfazer"))
  const clearance = (value) => inputValue("#charger-clearance", value)
  const clearanceY =
    'document.querySelector("#charger-clearance").getBoundingClientRect().y'
  const beforeError = await evaluate(clearanceY)
  await inputValue(field(rows), 11)
  await waitFor(
    `document.querySelector('${field(rows)}').getAttribute('aria-invalid') === "true"`
  )
  check(
    await evaluate(
      `${grid}.rows===2 && !document.querySelector('#exportar').innerText.includes('Exportar 3MF')`
    ),
    "refuse out-of-range sizes without erasing any cells"
  )
  await evaluate(`document.querySelector('${picker}').focus()`)
  await frames()
  check(
    await evaluate(`(() => {
    const notice = document.querySelector('main [role=status]')
    return notice?.textContent.includes("última peça válida") &&
      notice.getBoundingClientRect().bottom <= document.querySelector('${picker}').getBoundingClientRect().top &&
      ${clearanceY} === ${beforeError}
  })()`),
    "invalid size keeps the controls in place and the stale preview notice visible"
  )
  await evaluate(`document.querySelector('${picker}').blur()`)
  await settled(() => press("Desfazer"))
  await press("Refazer")
  await waitFor(`document.querySelector('${field(rows)}').value === "11"`)
  await settled(() => inputValue(field(rows), 2))
  await clearance(1)
  await waitFor('!!document.querySelector("input[aria-invalid=true]")')
  check(
    await evaluate(
      '!document.querySelector("#exportar").innerText.includes("Exportar 3MF")'
    ),
    "invalid clearance blocks export"
  )
  await cell("all")
  await setType("none")
  await escape()
  check(
    await evaluate(
      `document.querySelector("#charger-clearance").disabled && !document.querySelector('input[aria-invalid=true]')`
    ),
    "inactive clearance allows a blank grid"
  )
  await press("Desfazer")
  await waitFor('!!document.querySelector("input[aria-invalid=true]")')
  await inputValue(field(columns), 4)
  await waitFor(`document.querySelector('${field(columns)}').value === "4"`)
  check(
    await evaluate(
      `${grid}.columns === 3 && document.querySelector('[data-slot="part-summary"]').textContent.includes("125,5 × 83,5 × 28 mm")`
    ),
    "the summary stays with the last valid grid during an invalid resize"
  )
  await send("Page.reload", {}, page)
  await waitFor(
    `document.querySelector('[data-slot="draft-notice"]') && !!document.querySelector("input[aria-invalid=true]")`
  )
  check(
    await evaluate(
      `!${stats} && !${hint}.innerText && document.querySelector("[data-preview-status]").textContent.includes("Corrija a folga para gerar a prévia.")`
    ),
    "an invalid draft explains why the first preview is empty"
  )
  await press("Corrigir")
  check(
    await evaluate(
      'document.activeElement.matches("input[aria-invalid=true]")'
    ),
    "the repair action focuses the invalid clearance"
  )
  await settled(() => clearance(0.35))
  check(
    await evaluate(
      `${grid}.columns === 4 && document.querySelector('[data-slot="part-summary"]').textContent.includes("167,5 × 83,5 × 28 mm")`
    ),
    "the corrected preview and summary show the requested size"
  )
  await size(rows, 1)
  await size(columns, 3)
  await press("Vista de cima")
  await frames()
  const off = `${grid}.cells.map(c=>c.off?".":"#").join("")`
  const requestedOff = `JSON.parse(sessionStorage.getItem("printbench:gridfinity:chargers:1")).cells.map(c=>c.off?".":"#").join("")`
  const pointer = (type, pos) =>
    send(
      "Input.dispatchMouseEvent",
      {
        type,
        ...pos,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      },
      page
    )
  await press("Células")
  await frames()
  await mouse(center)
  await waitFor(`document.querySelectorAll('[data-paint-alert][aria-label="Parte solta"]').length === 1`)
  await waitFor(`${off} === "#.#"`)
  await frames()
  await shot("detached")
  check(
    await evaluate(
      `!${editor} && !document.querySelector('#exportar').innerText.includes('Exportar 3MF') &&
        document.querySelector('main').innerText.includes("Peça dividida em 2 partes")`
    ),
    "removing the middle cell shows the loose part, blocks the export and opens no cell editor"
  )
  await evaluate(`document.querySelector('[data-slot=issue-trigger]').click()`)
  await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==="Manter só a maior")`)
  await settled(() => press("Manter só a maior"))
  check(await evaluate(`${off} === "#.."`), "the repair keeps one part")
  await settled(() => press("Desfazer"))
  await settled(() => press("Desfazer"))
  check(await evaluate(`${off} === "###"`), "the repair and the stroke undo separately")
  await pointer("mousePressed", center)
  await pointer("mouseMoved", { x: center.x + 200, y: center.y })
  await pointer("mouseMoved", right)
  await frames()
  check(
    await evaluate(`${off} === "###" && ${requestedOff} === "###"`),
    "a stroke builds nothing before release"
  )
  await settled(() => pointer("mouseReleased", right))
  check(await evaluate(`${off} === "#.."`), "one drag removes every cell on its way")
  await settled(() => press("Desfazer"))
  check(await evaluate(`${off} === "###"`), "one undo restores the whole stroke")
  await pointer("mousePressed", right)
  await frames()
  await key("Escape", "Escape", 27)
  await pointer("mouseReleased", right)
  await frames()
  check(
    await evaluate(
      `${off} === "###" && [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==="Células").getAttribute("aria-pressed")==="true"`
    ),
    "Esc cancels the stroke and stays in the mode"
  )
  await key("Escape", "Escape", 27)
  await waitFor(
    `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==="Células").getAttribute("aria-pressed")==="false"`
  )
  await click('[data-slot="cell-mask-toggle"]')
  const square = (name) => `[role=gridcell][title="${name}"]`
  await waitFor(`!!document.querySelector('${square("A1")}')`)
  await settled(() => click(square("A1")))
  check(await evaluate(`${off} === ".##"`), "the 2D grid removes a cell by its address")
  check(
    await evaluate(
      `![...document.querySelectorAll('${picker} option')].some(o=>o.value==="A1") &&
        document.querySelector('[data-slot="part-summary"]').textContent.includes("83,5 × 41,5 × 28 mm")`
    ),
    "a removed cell leaves the address list and the size"
  )
  await mouse(left)
  await frames()
  check(await evaluate(`!${editor}`), "a removed cell can't be selected")
  const groove = await evaluate(
    `document.querySelector('[role=switch][aria-describedby="charger-grooves-hint"]').id`
  )
  await settled(() => click(`[id="${groove}"]`))
  check(await evaluate(`${grid}.grooves === true`), "the groove switch rebuilds the block")
  if (shots) {
    await size(rows, 3)
    await settled(() => click(square("C1")))
    await press("Enquadrar em 3D")
    await frames()
    await new Promise((r) => setTimeout(r, 500))
    await shot("grooves")
    await press("Vista de cima")
    await frames()
    await shot("grooves-top")
    await settled(() => press("Desfazer"))
    await settled(() => press("Desfazer"))
  }
  await settled(() => press("Desfazer"))
  await settled(() => press("Desfazer"))
  const inMode = `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==="Células").getAttribute("aria-pressed")`
  await press("Células")
  await evaluate(`document.querySelector('${field(columns)}').focus()`)
  await key("Escape", "Escape", 27)
  await frames()
  check(await evaluate(`${inMode}==="true"`), "Esc in a size field stays in the mode")
  await evaluate("document.activeElement.blur()")
  await size(columns, 1)
  await size(columns, 2)
  await frames()
  check(await evaluate(`${inMode}==="false"`), "a grid of one cell ends the mode for good")
  const load = async (draft) => {
    await evaluate(
      `sessionStorage.setItem('printbench:gridfinity:chargers:1',${JSON.stringify(JSON.stringify(draft))})`
    )
    await send("Page.reload", {}, page)
    await waitFor(`!!document.querySelector('[data-slot="draft-notice"]')`)
    await press("Retomar rascunho")
  }
  const blank = { type: "none", turn: 0 }
  const row = (cells) => ({ columns: cells.length, rows: 1, cells, clearance: 0.35, footStyle: "solid", grooves: false })
  await load(row([blank, { ...blank, off: true }, blank, blank, { type: "br10", turn: 0 }]))
  await waitFor(`${stats}?.dataset.traceId`)
  await settled(() => press("Carregadores"))
  await press("Vista de cima")
  await press("Células")
  await frames()
  const loose = `(() => { const b=document.querySelector('[data-paint-alert]').getBoundingClientRect(); return b.x+","+b.y })()`
  await waitFor(`!!document.querySelector('[data-paint-alert]')`)
  await new Promise((r) => setTimeout(r, 500))
  const looseBefore = await evaluate(loose)
  check(
    await evaluate(`!document.querySelector('[aria-label="Levantar carregadores"]')`),
    "the mode hides the lift slider with the chargers"
  )
  await click('[data-slot="cell-mask-toggle"]')
  await waitFor(`!!document.querySelector('${square("E1")}')`)
  await settled(() => click(square("E1")))
  await new Promise((r) => setTimeout(r, 500))
  check((await evaluate(loose)) === looseBefore, "removing the last charger keeps the camera still")
  await load({ ...row(Array.from({ length: 9 }, (_, i) => (i === 2 || i === 4 ? { ...blank, off: true } : blank))), columns: 3, rows: 3 })
  await waitFor(`${stats}?.dataset.traceId`)
  await frames()
  check(
    await evaluate(
      `!document.querySelector('[data-paint-alert]') && document.querySelector('#exportar').innerText.includes('Exportar 3MF')`
    ),
    "cells across an open corner export without an alert"
  )
  await load(row(Array.from({ length: 6 }, () => ({ ...blank, off: true }))))
  await frames()
  const picture = async () =>
    (await send("Page.captureScreenshot", { format: "png" }, page)).data
  const orbit = await picture()
  await press("Vista de cima")
  await new Promise((r) => setTimeout(r, 500))
  check(orbit !== (await picture()), "the view buttons frame an empty grid")
  if (!process.env.CHARGER_BENCH) return
  const { chargerGrid } =
    await import("../src/tools/gridfinity/bench/chargerGrid.ts")
  for (const side of [6, 10]) {
    const dims = `${side}x${side}`
    const draft = JSON.stringify(chargerGrid(side))
    await evaluate(
      `sessionStorage.setItem('printbench:gridfinity:chargers:1',${JSON.stringify(draft)})`
    )
    await send("Page.reload", {}, page)
    await waitFor(
      `${grid}?.cells.length === ${side * side} && ${stats}?.dataset.traceId`
    )
    await press("Retomar rascunho")
    await settled(() => press("Carregadores"))
    for (const value of [0.4, 0.3, 0.35]) {
      await settled(() => clearance(value))
      console.log(dims, await evaluate(`${stats}.textContent`))
    }
    await shot(dims)
    await save(dims)
  }
}
