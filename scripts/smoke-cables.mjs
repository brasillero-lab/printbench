// TMPDIR=/var/tmp node scripts/smoke-cables.mjs [--no-build] [--shots <dir>]
import { readFileSync } from "node:fs"
import { check, completed, evaluate, finish, mouse, objectNames, open, resize, screenshot, shot, sleep, waitFor, waitForDownload } from "./smoke-browser.mjs"
import { checkPreviewControls } from "./check-preview-controls.mjs"

await open("/")
await waitFor('window.next?.router && document.querySelector(".pb-section") !== null')
const draft = "printbench:rascunho:moveis:cabos"
await evaluate(`sessionStorage.setItem("${draft}", "unknown")`)
await evaluate('window.next.router.push("/moveis/porta-cabos/")')
await waitFor('!!document.querySelector("[data-preview-stats]")?.dataset.traceId')
check(await evaluate(`sessionStorage.getItem("${draft}") === "unknown"`), "opening leaves an unreadable draft intact")
await evaluate(`window.holder = {
  stats: () => document.querySelector("[data-preview-stats]").dataset,
  current: () => JSON.parse(document.querySelector("main").dataset.previewSettings),
  button: text => [...document.querySelectorAll("button,[role=menuitem]")].find(b => b.textContent.trim() === text || b.ariaLabel === text),
  edit(id, value) {
    const input = document.getElementById(id)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value)
    input.dispatchEvent(new Event("input", {bubbles:true}))
  }
}`)
async function change(action, condition) {
  const before = await evaluate("holder.stats().traceId")
  await evaluate("holder."+action)
  const stats = await waitFor(`Number(holder.stats().traceId) > ${before} && holder.current().${condition} && ({...holder.stats()})`)
  check(Number(stats.totalMs)>0, condition, stats.totalMs+" ms")
}
async function capture(name){
  await sleep(450)
  await shot(name)
}
// Compare the rendered part against the same view requested explicitly, excluding the controls.
async function checkTopView(label, expected = true) {
  const clip = await evaluate(`(() => {
    const { x, y, width, height } = document.querySelector("main canvas").getBoundingClientRect()
    return {x, y: y + height / 4, width, height: height / 2, scale: 0.5}
  })()`)
  const automatic = await screenshot(clip)
  await evaluate('holder.button("Vista de cima").click()')
  await sleep(450)
  const explicit = await screenshot(clip)
  const changed = await evaluate(`(async () => {
    async function pixels(data) {
      const image = new Image()
      image.src = "data:image/png;base64," + data
      await image.decode()
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height).data
    }
    const a = await pixels("${automatic}")
    const b = await pixels("${explicit}")
    let diff = 0
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) > 24) diff++
    }
    return diff / (a.length / 4)
  })()`)
  check(expected ? changed < 0.01 : changed > 0.05, label, (changed * 100).toFixed(2) + "% changed")
}
await checkPreviewControls(evaluate, check)
await capture("round")
await evaluate('holder.button("Vista de cima").click()')
await capture("round-top")
await change('button("Maciças").click()', 'fill === "solid"')
await change('button("Ocas").click()', 'fill === "hollow"')
await change('edit("wall",1.2)', 'wall === 1.2')
await change('edit("wall",0.8)', 'wall === 0.8')
await change('edit("opening",5)', 'opening === 5')
check(await evaluate(`JSON.parse(sessionStorage.getItem("${draft}")).opening === 5`), "the next edit replaces the unreadable draft")
await capture("wide-top")
await change('button("Chanfrado").click()', 'profile === "bevel"')
await capture("bevel-top")
await change('button("U aberto").click()', 'profile === "open"')
await capture("open-top")
await change('button("Redondo").click()', 'profile === "round"')
await change('button("Parafusos").click()', 'mount === "screws"')
await capture("screws-top")
await checkTopView("the mounting change keeps the top view")
await evaluate('holder.button("Enquadrar em 3D").click()')
await capture("screws")
await change('edit("bore",5)', 'bore === 5')
await change('button("Fita dupla face").click()', 'mount === "tape"')
await change('button("Parafusos").click()', 'mount === "screws" && holder.current().bore === 5')
await change('edit("bore",4.2)', 'bore === 4.2')
await resize(390,844)
await capture("mobile")
check(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "no horizontal overflow")
await resize(1920,1080)
await evaluate('holder.edit("opening",9)')
await waitFor('!!document.querySelector("[data-slot=issue-bar]")')
check(await evaluate('!holder.button("Exportar 3MF") && holder.current().opening === 5'), "an oversized entry keeps the last valid preview and blocks export")
await evaluate('holder.button("Corrigir").click()')
check(await evaluate('document.activeElement.id === "opening"'), "fix focuses the opening")
await change('edit("diameter",12)', 'diameter === 12')
await change('edit("opening",10)', 'opening === 10')
await change('edit("extension",2)', 'extension === 2')
await change('edit("count",16)', 'count === 16')
await change('edit("height",40)', 'height === 40')
for (const format of ["3mf","stl"]) {
  const before = completed().length
  if (format==="stl") {
    await evaluate('holder.button("Outros formatos").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}))')
    await waitFor('!!holder.button("STL")')
  }
  const start = performance.now()
  await evaluate(`holder.button("${format==="stl"?"STL":"Exportar 3MF"}").click()`)
  const file = await waitForDownload(before)
  const elapsed = Math.round(file.completedAt-start)
  const expected = "porta-cabos-16x12mm-entrada10-redondo-parede0.8-vao5.2-alt40-ext2-parafusos4.2."+format
  const data = readFileSync(file.filePath)
  const valid = format==="stl" ? data.readUInt32LE(80)*50+84 === data.length : objectNames(file.filePath).join() === "Porta-cabos"
  check(file.suggestedFilename===expected && valid, expected, elapsed+" ms")
}
await evaluate(`{
  document.activeElement.blur()
  const key = "printbench:mesa"
  const newValue = JSON.stringify({bedWidth:180,bedDepth:220})
  localStorage.setItem(key, newValue)
  window.dispatchEvent(new StorageEvent("storage", {key, newValue}))
}`)
await change('edit("height",20)', 'height === 20')
await change('edit("extension",0)', 'extension === 0')
await change('edit("diameter",14.8)', 'diameter === 14.8')
await change('edit("opening",13)', 'opening === 13')
await change('edit("web",4.4)', 'web === 4.4')
await change('edit("count",10)', 'count === 10')
check(await evaluate('document.querySelector("#exportar").innerText.includes("girada 90°") && !document.querySelector("[data-bed-overflow]")'), "a 220 mm holder turns to fit a 180 × 220 mm bed")
await capture("exact-fit")
await evaluate(`{
  const key = "printbench:mesa"
  const newValue = JSON.stringify({bedWidth:360,bedDepth:360})
  localStorage.setItem(key, newValue)
  window.dispatchEvent(new StorageEvent("storage", {key, newValue}))
}`)
await change('button("Fita dupla face").click()', 'mount === "tape"')
await change('edit("opening",1)', 'opening === 1')
await change('edit("diameter",3)', 'diameter === 3')
await evaluate('holder.button("Vista de cima").click()')
await sleep(450)
await change('edit("count",16)', 'count === 16')
await capture("sixteen-top")
await checkTopView("adding channels keeps the top view")
const center = await evaluate(`(() => {
  const {x, y, width, height} = document.querySelector("main canvas").getBoundingClientRect()
  return [x + width / 2, y + height / 2]
})()`)
await mouse("mousePressed", ...center)
await mouse("mouseReleased", ...center)
const track = await evaluate(`(() => {
  const thumb = document.querySelector('aside [role=slider][aria-label="Diâmetro do canal (mm)"]')
  thumb.scrollIntoView({block:"center", behavior:"instant"})
  const box = thumb.closest('[data-slot=slider]').getBoundingClientRect()
  const t = thumb.getBoundingClientRect()
  return {start:t.x+t.width/2, y:t.y+t.height/2, end:box.right-1}
})()`)
await mouse("mousePressed", track.start, track.y)
await mouse("mouseMoved", track.end, track.y)
await waitFor("holder.current().diameter === 16")
await capture("dragging")
await mouse("mouseReleased", track.end, track.y)
await capture("expanded-top")
await checkTopView("a stationary click still lets the diameter slider refit on release")
await mouse("mousePressed", ...center)
await mouse("mouseMoved", center[0]+180, center[1]+90)
await mouse("mouseReleased", center[0]+180, center[1]+90)
await sleep(800)
await change('edit("count",15)', 'count === 15')
await capture("manual")
await checkTopView("a manual rotation survives a count edit", false)
finish()
