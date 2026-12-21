// Each case runs on a fresh worker warmed with the default bin, like the app's first preview.
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { loadAllFonts } from "@/shared/text/fonts"
import { GeometryClient } from "@/tools/gridfinity/worker/client"
import { BENCH_CASES, BENCH_SETS } from "./cases"
import { RULE_CASES, measureRules, type RuleTimes } from "./rules"
import { median } from "./measure"

interface BrowserCaseTimes {
  cold: number
  warm: number
  export: number
  /** ms; 0 if no task over 50 ms. */
  exportLongestTask: number
  bytes: number
  triangles: number
}

interface BrowserSetTimes {
  export: number
  exportLongestTask: number
  bytes: number
}

interface BrowserResults {
  startup: number
  runs: number
  results: Record<string, BrowserCaseTimes>
  sets: Record<string, BrowserSetTimes>
  /** p95 per revision, ms. */
  rules: Record<string, RuleTimes>
}

const log = (s: string) => {
  const el = document.getElementById("log")!
  el.textContent = `${el.textContent}\n${s}`
}

/** `done` excludes the wait for the last long-task entries. */
async function longestTaskDuring<T>(fn: () => Promise<T>): Promise<{ value: T; done: number; longest: number }> {
  let longest = 0
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) longest = Math.max(longest, e.duration)
  })
  obs.observe({ type: "longtask", buffered: false })
  try {
    const value = await fn()
    const done = performance.now()
    // Wait for the observer's final long-task entries.
    await new Promise((r) => setTimeout(r, 50))
    return { value, done, longest }
  } finally {
    obs.disconnect()
  }
}

async function warmedClient(): Promise<GeometryClient> {
  const client = new GeometryClient()
  await client.build({ kind: "bin", params: DEFAULT_BIN }, "preview")
  return client
}

let kept: GeometryClient | null = null

async function runSet(id: string, options: { keep?: boolean } = {}): Promise<BrowserSetTimes> {
  const c = BENCH_SETS.find((x) => x.id === id)
  if (!c) throw new Error(`unknown set ${id}`)
  const client = await warmedClient()
  try {
    const t = performance.now()
    const { value, done, longest } = await longestTaskDuring(() => client.exportSet(c.set, "3mf", DEFAULT_BED_AREA))
    return { export: done - t, exportLongestTask: longest, bytes: value.file.data.length }
  } finally {
    if (options.keep) kept = client
    else client.dispose()
  }
}

/** With `keep`, the worker stays alive for the profiler until disposeKept. */
async function runCase(id: string, options: { keep?: boolean } = {}): Promise<BrowserCaseTimes | BrowserSetTimes> {
  if (BENCH_SETS.some((x) => x.id === id)) return runSet(id, options)
  const c = BENCH_CASES.find((x) => x.id === id)
  if (!c) throw new Error(`unknown case ${id}`)
  const client = await warmedClient()
  try {
    let t = performance.now()
    const first = await client.build(c.part, "preview")
    const cold = performance.now() - t
    t = performance.now()
    await client.build(c.edited, "preview")
    const warm = performance.now() - t
    t = performance.now()
    const { value, done, longest } = await longestTaskDuring(() => client.exportFile(c.part, "3mf", DEFAULT_BED_AREA))
    const exportMs = done - t
    return { cold, warm, export: exportMs, exportLongestTask: longest, bytes: value.file.data.length, triangles: first?.stats.triangles ?? 0 }
  } finally {
    if (options.keep) kept = client
    else client.dispose()
  }
}

function disposeKept() {
  kept?.dispose()
  kept = null
}

async function runBench(options: { runs?: number; only?: string[] } = {}): Promise<BrowserResults> {
  const runs = options.runs ?? 3
  const ids = BENCH_CASES.map((c) => c.id).filter((id) => !options.only || options.only.includes(id))
  const t = performance.now()
  ;(await warmedClient()).dispose()
  const startup = performance.now() - t
  const results: Record<string, BrowserCaseTimes> = {}
  for (const id of ids) {
    const all: BrowserCaseTimes[] = []
    for (let i = 0; i < runs; i++) all.push((await runCase(id)) as BrowserCaseTimes)
    const m = (k: keyof BrowserCaseTimes) => median(all.map((x) => x[k]))
    results[id] = { cold: m("cold"), warm: m("warm"), export: m("export"), exportLongestTask: m("exportLongestTask"), bytes: all[0].bytes, triangles: all[0].triangles }
    const r = results[id]
    log(`${id}: cold ${Math.round(r.cold)} warm ${Math.round(r.warm)} export ${Math.round(r.export)} (main thread ${Math.round(r.exportLongestTask)})`)
  }
  const sets: Record<string, BrowserSetTimes> = {}
  for (const id of BENCH_SETS.map((c) => c.id).filter((id) => !options.only || options.only.includes(id))) {
    const all: BrowserSetTimes[] = []
    for (let i = 0; i < runs; i++) all.push(await runSet(id))
    sets[id] = { export: median(all.map((x) => x.export)), exportLongestTask: median(all.map((x) => x.exportLongestTask)), bytes: all[0].bytes }
    log(`${id}: export ${Math.round(sets[id].export)} (main thread ${Math.round(sets[id].exportLongestTask)})`)
  }
  const rules: Record<string, RuleTimes> = {}
  // Text rules are checked only once their fonts are in, as in the app.
  await loadAllFonts()
  for (const c of RULE_CASES.filter((x) => !options.only || options.only.includes(x.id) || options.only.includes("rules"))) {
    rules[c.id] = measureRules(c.id)
    log(`${c.id}: rule pass p95 ${rules[c.id].pass.toFixed(2)} (plans ${rules[c.id].plans.toFixed(2)})`)
  }
  return { startup, runs, results, sets, rules }
}

declare global {
  interface Window {
    runBench: typeof runBench
    runCase: typeof runCase
    disposeKept: typeof disposeKept
  }
}
window.runBench = runBench
window.runCase = runCase
window.disposeKept = disposeKept
document.getElementById("log")!.textContent = "pronto"
