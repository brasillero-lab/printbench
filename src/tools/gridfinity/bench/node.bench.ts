/// <reference types="node" />
// Off the reference host, budgets scale by the speed probe; each case uses the slower probe around it, so a shared
// runner whose speed drifts is judged at its speed then.
// Env: BENCH_RUNS (default 3), BENCH_MARGIN (default 1.15), BENCH_OUT (JSON path), BENCH_ONLY (comma-separated ids).
import { writeFileSync } from "node:fs"
import { expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { loadAllFonts } from "@/shared/text/fonts"
import { BUDGETS, HOST_PROBE_MS, METRICS, SET_BUDGETS, type Metric } from "./budgets"
import { BENCH_CASES, BENCH_SETS } from "./cases"
import { BENCH_WORKERS, measureCase, measureSet, median, speedProbe, type CaseTimes, type SetTimes } from "./measure"
import { RULE_BUDGET_MS, RULE_CASES, measureRules, type RuleTimes } from "./rules"

const runs = Number(process.env.BENCH_RUNS ?? 3)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const only = process.env.BENCH_ONLY?.split(",")
const cases = BENCH_CASES.filter((c) => !only || only.includes(c.id))
const sets = BENCH_SETS.filter((c) => !only || only.includes(c.id))

it("benchmark", async () => {
  const wasm = await loadKernel()
  // The measured builds are synchronous, as in a worker that already loaded its fonts.
  await loadAllFonts()
  // JIT warm-up.
  if (cases.length) measureCase(wasm, cases[0], 1)
  const probes: number[] = [speedProbe(wasm)]
  // Clamped so a broken probe can't hide everything.
  const speedOf = (probe: number) => Math.min(4, Math.max(0.5, probe / HOST_PROBE_MS))
  const speeds: Record<string, number> = {}
  const limit = (id: string, m: Metric) => BUDGETS[id][m] * speeds[id] * margin
  const over = (id: string, t: CaseTimes) => METRICS.filter((m) => t[m] > limit(id, m))

  const results: Record<string, CaseTimes> = {}
  const retried: string[] = []
  for (const c of cases) {
    const before = probes[probes.length - 1]
    let t = measureCase(wasm, c, runs)
    probes.push(speedProbe(wasm))
    speeds[c.id] = speedOf(Math.max(before, probes[probes.length - 1]))
    if (over(c.id, t).length) {
      retried.push(c.id)
      const again = measureCase(wasm, c, runs)
      probes.push(speedProbe(wasm))
      speeds[c.id] = Math.max(speeds[c.id], speedOf(probes[probes.length - 1]))
      // Keep the better of the two per metric: noise only ever adds time.
      t = { ...t, ...Object.fromEntries(METRICS.map((m) => [m, Math.min(t[m], again[m])])) }
    }
    results[c.id] = t
  }
  const setResults: Record<string, SetTimes> = {}
  const setLimit = (id: string) => SET_BUDGETS[id] * speeds[id] * margin
  for (const c of sets) {
    const before = probes[probes.length - 1]
    let t = measureSet(wasm, c, runs)
    probes.push(speedProbe(wasm))
    speeds[c.id] = speedOf(Math.max(before, probes[probes.length - 1]))
    if (t.export > setLimit(c.id)) {
      retried.push(c.id)
      const again = measureSet(wasm, c, runs)
      probes.push(speedProbe(wasm))
      speeds[c.id] = Math.max(speeds[c.id], speedOf(probes[probes.length - 1]))
      if (again.export < t.export) t = again
    }
    setResults[c.id] = t
  }
  const probe = median(probes)
  const r = (x: number) => Math.round(x).toString().padStart(6)
  console.log(`speed probe ${probe.toFixed(1)} ms median, ${Math.min(...probes).toFixed(0)}–${Math.max(...probes).toFixed(0)} (host ${HOST_PROBE_MS}): budgets × probe / host × margin ${margin}; ${runs} runs, medians (ms); ${BENCH_WORKERS}-worker pool simulated`)
  console.log(`${"case".padEnd(22)} ${"cold".padStart(6)} ${"warm".padStart(6)} ${"build".padStart(6)} ${"encode".padStart(6)} ${"export".padStart(6)}  ${"budget c/w/e".padStart(16)}  jobs  work c/e      tris prev / exp`)
  const failures: string[] = []
  for (const c of cases) {
    const t = results[c.id]
    const b = BUDGETS[c.id]
    const bad = over(c.id, t)
    for (const m of bad) failures.push(`${c.id} ${m}: ${Math.round(t[m])} ms > ${Math.round(limit(c.id, m))} ms (budget ${b[m]} ms)`)
    console.log(
      `${c.id.padEnd(22)} ${r(t.cold)} ${r(t.warm)} ${r(t.exportBuild)} ${r(t.encode)} ${r(t.export)}  ${`${b.cold}/${b.warm}/${b.export}`.padStart(16)}  ${String(t.jobs).padStart(4)}  ${`${Math.round(t.coldWork)}/${Math.round(t.exportWork)}`.padEnd(12)}  ${t.previewTriangles} / ${t.exportTriangles}  ×${speeds[c.id].toFixed(2)}${bad.length ? "  OVER" : ""}`
    )
  }
  if (sets.length) console.log(`${"set".padEnd(22)} ${"build".padStart(6)} ${"encode".padStart(6)} ${"export".padStart(6)}  ${"budget".padStart(6)}  jobs  work      distinct/objects  tris  MB`)
  for (const c of sets) {
    const t = setResults[c.id]
    const over = t.export > setLimit(c.id)
    if (over) failures.push(`${c.id} export: ${Math.round(t.export)} ms > ${Math.round(setLimit(c.id))} ms (budget ${SET_BUDGETS[c.id]} ms)`)
    console.log(
      `${c.id.padEnd(22)} ${r(t.exportBuild)} ${r(t.encode)} ${r(t.export)}  ${String(SET_BUDGETS[c.id]).padStart(6)}  ${String(t.exportJobs).padStart(4)}  ${String(Math.round(t.exportWork)).padEnd(8)}  ${`${t.distinct}/${t.objects}`.padEnd(16)}  ${t.exportTriangles}  ${(t.bytes / 1e6).toFixed(1)}  ×${speeds[c.id].toFixed(2)}${over ? "  OVER" : ""}`
    )
  }
  const ruleResults: Record<string, RuleTimes> = {}
  const ruleLimit = RULE_BUDGET_MS * speedOf(probe) * margin
  console.log(`${"rules (p95, ms)".padEnd(22)} ${"plans".padStart(6)} ${"pass".padStart(6)}  budget ${RULE_BUDGET_MS} (pass)`)
  for (const c of RULE_CASES.filter((x) => !only || only.includes(x.id) || only.includes("rules"))) {
    let t = measureRules(c.id)
    if (t.pass > ruleLimit) t = measureRules(c.id, 60, 1)
    ruleResults[c.id] = t
    if (t.pass > ruleLimit) failures.push(`${c.id} rule pass: ${t.pass.toFixed(2)} ms > ${ruleLimit.toFixed(2)} ms (budget ${RULE_BUDGET_MS} ms)`)
    console.log(`${c.id.padEnd(22)} ${t.plans.toFixed(2).padStart(6)} ${t.pass.toFixed(2).padStart(6)}${t.pass > ruleLimit ? "  OVER" : ""}`)
  }
  if (retried.length) console.log(`measured twice: ${retried.join(", ")}`)
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify({ probe, probes, speeds, margin, runs, results, sets: setResults, rules: ruleResults }, null, 2))
  expect(failures, `over budget:\n${failures.join("\n")}`).toEqual([])
}, 1_800_000)
