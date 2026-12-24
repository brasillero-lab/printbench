// TMPDIR=/var/tmp node scripts/smoke-sliders.mjs [--no-build]
import { check, evaluate, finish, mouse, open, waitFor } from "./smoke-browser.mjs"

await open("/")
const stats = 'document.querySelector("[data-preview-stats]")?.dataset.traceId'
for (const [path, label, first, second] of [
  ["/gridfinity/caixa/", "Largura (u)", 3, 4],
  ["/gridfinity/gaveteiro/", "Largura (u)", 3, 5],
  ["/opengrid/placa/", "Colunas", 3, 5],
  ["/moveis/porta-cabos/", "Altura (mm)", 24, 28],
  ["/letras/letreiro/", "Altura das letras (mm)", 60, 80],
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
finish()
