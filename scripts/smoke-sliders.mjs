// TMPDIR=/var/tmp node scripts/smoke-sliders.mjs [--no-build]
import { check, evaluate, finish, mouse, open, resize, sleep, swipe, touchScreen, type, waitFor } from "./smoke-browser.mjs"

await open("/")
const stats = 'document.querySelector("[data-preview-stats]")?.dataset.traceId'
for (const [path, label, first, second] of [
  ["/gridfinity/caixa/", "Largura (u)", 3, 4],
  ["/gridfinity/gaveteiro/", "Largura (u)", 3, 5],
  ["/opengrid/placa/", "Colunas", 3, 5],
  ["/moveis/porta-cabos/", "Altura (mm)", 24, 28],
  ["/letras/letreiro/", "Altura das letras (mm)", 60, 80],
  ["/letras/chaveiro/", "Altura das letras (mm)", 20, 30],
  ["/moveis/puxador-de-alca/", "Distância entre furos (mm)", 128, 192],
  ["/sofa/bandeja/", "Largura (mm)", 140, 160],
  ["/painel/gancho/", "Alcance (mm)", 40, 45],
  ["/gridfinity/porta-carregadores/", "Colunas (X) (u)", 4, 6],
  ["/gridfinity/porta-carregadores/", "Linhas (Y) (u)", 2, 3],
  ["/gridfinity/porta-carregadores/", "Folga por lado (mm)", 0.4, 0.5],
]) {
  // .pb-section comes after hydration; before it, router.push is lost.
  await waitFor('window.next?.router && !!document.querySelector(".pb-section")')
  await evaluate(`window.next.router.push("${path}")`)
  await waitFor(`location.pathname === "${path}" && ${stats}`)
  const name = path + " " + label
  const track = await evaluate(`(() => {
    const thumb = document.querySelector('aside [role=slider][aria-label="${label}"]')
    thumb.scrollIntoView({block:"center", behavior:"instant"})
    const b = thumb.closest('[data-slot=slider]').getBoundingClientRect()
    const t = thumb.getBoundingClientRect()
    const buttons = [...document.querySelectorAll("#exportar button")].filter(b =>
      b.textContent.trim() === "Exportar 3MF" || b.ariaLabel === "Outros formatos")
    let changed = false
    const observer = new MutationObserver(() => changed = true)
    for (const b of buttons) observer.observe(b, {attributeFilter:["disabled"]})
    window.exportStable = () => {
      observer.disconnect()
      return !changed && buttons.some(b => b.textContent.trim() === "Exportar 3MF") &&
        buttons.every(b => b.isConnected && !b.disabled)
    }
    return {x:t.x+t.width/2, y:t.y+t.height/2, left:b.x, width:b.width, min:+thumb.ariaValueMin, max:+thumb.ariaValueMax}
  })()`)
  let x = track.x
  await mouse("mousePressed", x, track.y)
  for (const value of [first, second]) {
    const before = await evaluate(stats)
    x = track.left + track.width * (value - track.min) / (track.max - track.min)
    await mouse("mouseMoved", x, track.y)
    await waitFor(`Number(${stats}) > ${before}`)
    check(await evaluate(`document.querySelector('aside [role=slider][aria-label="${label}"]').ariaValueNow === "${value}"`),
      name + " displays " + value + " before release")
  }
  await mouse("mouseReleased", x, track.y)
  check(await evaluate("exportStable()"), name + " keeps export enabled throughout the drag")
  await evaluate('window.next.router.push("/")')
}
// The bin rounds its width to whole feet. The rounded value must not replace the text in the middle of a number.
await waitFor('window.next?.router && !!document.querySelector(".pb-section")')
await evaluate('window.next.router.push("/gridfinity/caixa/")')
await waitFor(`location.pathname === "/gridfinity/caixa/" && ${stats}`)
await evaluate(`[...document.querySelectorAll('[aria-label="Subdivisão do pé"] button')].find((b) => b.textContent.trim() === "¼").click()`)
const width = `document.querySelector('[role=slider][aria-label="Largura (u)"]').closest("[data-slot=field]").querySelector("input[type=text]")`
for (const typed of ["0.75", "1,25"]) {
  await evaluate(`{ const f = ${width}; f.focus(); f.select() }`)
  await type(typed)
  const during = await evaluate(`${width}.value`)
  await evaluate("document.activeElement.blur()")
  const after = await evaluate(`${width}.value`)
  check(during === typed && after === typed.replace(".", ","), `a bin width of ${typed} survives rounding to feet`, `${during} → ${after}`)
}
// The panel writes this through the slider's ref. Without it, a screen reader says a bare number.
await evaluate(`[...document.querySelectorAll("button")].find((b) => [b.textContent, b.ariaLabel, b.title].includes("Plano de corte")).click()`)
await waitFor('!!document.querySelector("[role=slider][aria-valuetext]")')
check(/^[\d,]+ mm$/.test(await evaluate('document.querySelector("[role=slider][aria-valuetext]").getAttribute("aria-valuetext")')), "the section plane says its position with the unit")
// On a phone the sliders are as wide as the screen, so a finger that scrolls the options lands on them.
await touchScreen(true)
await resize(390, 844)
await evaluate('window.next.router.push("/letras/chaveiro/")')
await waitFor(`location.pathname === "/letras/chaveiro/" && ${stats}`)
await sleep(500)
const margin = `document.querySelector('aside [role=slider][aria-label="Margem em volta do texto (mm)"]')`
const place = () => evaluate(`(() => {
  ${margin}.scrollIntoView({ block: "center", behavior: "instant" })
  const [b, t] = [${margin}.closest("[data-slot=slider]"), ${margin}].map((e) => e.getBoundingClientRect())
  return { y: t.y + t.height / 2, thumb: t.x + t.width / 2, left: b.x, width: b.width, value: +${margin}.ariaValueNow }
})()`)
const now = () => evaluate(`[+${margin}.ariaValueNow, ${margin}.getBoundingClientRect().y]`)
const set = async (value) => {
  await evaluate(`(() => { const f = ${margin}.closest("[data-slot=field]").querySelector("input[type=text]"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, "${value}"); f.dispatchEvent(new Event("input", { bubbles: true })) })()`)
  await waitFor(`+${margin}.ariaValueNow === ${value}`)
}
/** Runs a gesture from the same start and tells the value before and after, and how far the options scrolled. */
async function gesture(path, options) {
  await set(5)
  const s = await place()
  await swipe(path(s), options)
  await sleep(350)
  const [value, y] = await now()
  return { value, scrolled: Math.round(s.y - y) }
}
const said = ({ value, scrolled }) => `5 → ${value}, ${scrolled} px`
const from = (x, s, ...moves) => [[0, 0], ...moves].map(([dx, dy]) => ({ x: x + dx, y: s.y + dy }))
for (const [what, path, options] of [
  ["a swipe up from the track", (s) => from(s.left + 0.8 * s.width, s, [4, -200])],
  ["a swipe up from the thumb", (s) => from(s.thumb, s, [4, -200])],
  ["a swipe up that wobbles", (s) => from(s.left + 0.79 * s.width, s, [0, -9], [6, -9], [10, -9], [10, -32], [11, -150]), { steps: 1 }],
]) {
  const r = await gesture(path, options)
  check(r.value === 5 && r.scrolled > 60, `${what} scrolls and keeps the value`, said(r))
}
{
  const two = await gesture((s) => from(s.left + 0.6 * s.width, s, [0, -96]), { fingers: [0, 60] })
  check(two.value === 5, "two fingers moving up keep the value", said(two))
  // The browser would take an exact diagonal for a scroll.
  const curve = await gesture((s) => from(s.thumb, s, [10, -10], [20, -20], [30, -40], [30, -160]))
  check(curve.value !== 5 && Math.abs(curve.scrolled) < 12, "a drag that curves up goes on", said(curve))
  const quick = await gesture((s) => from(s.thumb, s, [40, 0]), { steps: 1 })
  check(quick.value > 5.5, "a drag in a single move counts", said(quick))
  const tap = await gesture((s) => from(s.left + 0.15 * s.width, s))
  check(tap.value < 4, "a tap moves the value there", said(tap))
  // A pen that lifts away from the slider must not leave it stuck.
  await set(5)
  const pen = await place()
  await mouse("mousePressed", pen.left + 0.2 * pen.width, pen.y, "pen")
  await mouse("mouseMoved", pen.left + 0.2 * pen.width, pen.y - 60, "pen")
  await mouse("mouseReleased", pen.left + 0.2 * pen.width, pen.y - 60, "pen")
  const after = await gesture((s) => from(s.left + 0.8 * s.width, s))
  check(after.value > 8, "a tap works after a pen lifted elsewhere", said(after))
  const shown = 'JSON.parse(document.querySelector("main").dataset.previewSettings).margin'
  await set(5)
  await waitFor(`${shown} === 5`)
  const s = await place()
  let live = false
  await swipe(from(s.thumb, s, [60, 0]), { after: async () => { live = !!(await waitFor(`${shown} > 5`)) } })
  check(live, "the preview follows a finger before it lifts")
  check(await evaluate('[...document.querySelectorAll("#exportar button")].some((b) => b.textContent.trim() === "Exportar 3MF" && !b.disabled)'), "export stays enabled after the touches")
}
finish()
