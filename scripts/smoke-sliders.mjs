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
for (const [where, spot] of [["track", (s) => s.left + 0.8 * s.width], ["thumb", (s) => s.thumb]]) {
  const s = await place()
  const x = spot(s)
  await swipe({ x, y: s.y }, { x: x + 4, y: s.y - 200 })
  await sleep(400)
  const [value, y] = await now()
  check(value === s.value && s.y - y > 100, `a swipe up from the ${where} scrolls and keeps the value`, `${s.value} → ${value}, ${Math.round(s.y - y)} px`)
}
{
  const s = await place()
  await swipe({ x: s.thumb, y: s.y }, { x: s.left + 0.6 * s.width, y: s.y + 2 }, { x: s.left + 0.7 * s.width, y: s.y - 60 })
  await sleep(300)
  const [value, y] = await now()
  check(value > s.value + 3 && Math.abs(s.y - y) < 12, "a sideways drag changes the value, even if it curves", `${s.value} → ${value}, ${Math.round(s.y - y)} px`)
  const t = await place()
  await swipe({ x: t.left + 0.2 * t.width, y: t.y })
  await sleep(300)
  const [tapped] = await now()
  check(tapped < t.value - 3, "a tap moves the value there", `${t.value} → ${tapped}`)
  check(await evaluate('[...document.querySelectorAll("#exportar button")].some((b) => b.textContent.trim() === "Exportar 3MF" && !b.disabled)'), "export stays enabled after the touches")
  const before = await evaluate(stats)
  await swipe({ x: t.left + 0.2 * t.width, y: t.y }, { x: t.left + 0.5 * t.width, y: t.y })
  await waitFor(`Number(${stats}) > ${before}`)
  check(true, "the preview follows a finger")
}
finish()
