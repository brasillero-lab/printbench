/** A worker's share of a split plate stays the same while only the connectors change, so its region cache keeps hitting. */
import { PRINTED } from "@/tools/gridfinity/core/joints"
import { baseplateErrors, bedSize, layoutBoxesForBeds } from "@/tools/gridfinity/core/assembly"
import { baseplateSplit, occupiedMask } from "@/tools/gridfinity/core/baseplate"
import { binRemovable, thumbscrewSites } from "@/tools/gridfinity/core/bin"
import { couponClips, couponPlate } from "@/tools/gridfinity/core/clipCoupon"
import { planJoints } from "@/tools/gridfinity/core/joints"
import { vaseInsertFeet } from "@/tools/gridfinity/core/vase"
import { drawersErrors } from "@/tools/gridfinity/core/drawers"
import { ValidationError } from "@/shared/errors"
import { BuildError, ROLE_LABELS } from "./failure"
import { checkPartStructure } from "./gate"
import type { BuildJob, NamedMeshData, ObjectEntry, ObjectRole, PartSpec, Quality } from "./protocol"

/** Planned from the same plans the generators use, in their order, without building. Throws on parameters the generators refuse. */
export function objectManifest(job: Pick<BuildJob, "part" | "quality" | "select" | "variant">): ObjectEntry[] {
  checkPartStructure(job.part)
  return plannedObjects(job)
}

function plannedObjects(job: Pick<BuildJob, "part" | "quality" | "select" | "variant">): ObjectEntry[] {
  const { part } = job
  const entries = (role: ObjectRole, keys: readonly string[]): ObjectEntry[] => keys.map((key) => ({ role, key }))
  const numbered = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}:${i + 1}`)
  if (job.variant === "clipCoupon") {
    if (part.kind !== "baseplate") return []
    const halves = baseplateSplit(couponPlate(part.params)).pieces.map((_, i) => `piece:${i}`)
    return [...entries("piece", halves), ...entries("connector", couponClips().map((c) => `clip:${c.tag}`))]
  }
  if (part.kind === "lid") return [{ role: "body", key: "body" }]
  if (part.kind === "drawers") {
    const p = part.params
    const errors = drawersErrors(p)
    if (errors.length) throw new ValidationError(errors)
    const drawers = p.rows.flatMap((_, r) => Array.from({ length: p.columns }, (_, c) => `drawer:${c + 1}-${r + 1}`))
    return [{ role: "body", key: "chest" }, ...entries("drawer", drawers)]
  }
  if (part.kind === "bin") {
    const p = part.params
    if (p.vaseMode) return [{ role: "body", key: "body" }, ...entries("foot", numbered("foot", vaseInsertFeet(p).length))]
    return [
      { role: "body", key: "body" },
      ...(p.slidingLid ? [{ role: "lid" as const, key: "lid" }] : []),
      ...entries("screw", numbered("screw", thumbscrewSites(p).length)),
      ...entries("plate", binRemovable(p).plates.map((pl) => `plate:${pl.index}`)),
    ]
  }
  const p = part.params
  const plan = baseplateSplit(p)
  const jp = planJoints(p, plan)
  const printed = PRINTED[jp.ctx.method]
  const band = job.select?.band
  const pieces = band ? [`band:${band.from}-${band.to}`] : (job.select?.pieces ?? plan.pieces.map((_, i) => i)).map((i) => `piece:${i}`)
  const connectors = printed || job.quality === "preview" ? (job.select?.connectors ?? jp.joints.map((_, k) => k)).map((k) => `connector:${k}`) : []
  return [...entries("piece", pieces), ...entries(printed ? "connector" : "hardware", connectors)]
}

/** Identity is the key, never the mesh (copies share meshes). */
export function checkObjects(
  objects: readonly { key?: string; role?: ObjectRole; name: string }[],
  expected: readonly (ObjectEntry | string)[],
  where: string,
  retryable = false
): void {
  const fail = (message: string): never => {
    throw new BuildError({ operation: 0, stage: "manifest", rule: "worker.manifest", message: `${where}: ${message}`, retryable })
  }
  const plan = expected.map((e) => (typeof e === "string" ? { key: e } : e))
  if (new Set(plan.map((e) => e.key)).size !== plan.length) fail("o plano repete um objeto.")
  if (objects.length !== plan.length) fail(`${objects.length} objeto(s) em vez de ${plan.length}.`)
  objects.forEach((o, i) => {
    const e = plan[i]
    if (o.key !== e.key) {
      const again = objects.findIndex((x, j) => j !== i && x.key === o.key) >= 0
      fail(`“${o.name}” (${o.key ?? "sem identidade"}) ${again ? "aparece duas vezes" : "está fora do lugar"}; o plano prevê ${e.key} na posição ${i + 1}.`)
    }
    if ("role" in e && e.role && (o.role ?? "body") !== e.role) fail(`“${o.name}” é ${ROLE_LABELS[o.role ?? "body"] ?? o.role}; o plano prevê ${ROLE_LABELS[e.role]}.`)
  })
}

function manifestOrNone(job: BuildJob): ObjectEntry[] | undefined {
  try {
    return plannedObjects(job)
  } catch {
    return undefined
  }
}

function withManifest(job: BuildJob): BuildJob {
  const expect = manifestOrNone(job)
  return expect ? { ...job, expect } : job
}

export { workerCount } from "@/shared/worker/pool"

export function planJobs(part: PartSpec, quality: Quality, workers: number): { jobs: BuildJob[]; slots: number[][] } {
  checkPartStructure(part)
  const planned = planShares(part, quality, workers)
  return { ...planned, jobs: planned.jobs.map(withManifest) }
}

function planShares(part: PartSpec, quality: Quality, workers: number): { jobs: BuildJob[]; slots: number[][] } {
  const whole = { jobs: [{ part, quality }], slots: [] as number[][] }
  if (part.kind !== "baseplate" || workers < 2) return whole
  const p = part.params
  // Invalid parameters go to one worker so it can report them.
  if (baseplateErrors(p, { allowIslands: quality === "preview" }).length) return whole
  const plan = baseplateSplit(p)
  const n = plan.pieces.length
  if (n < 2) return quality === "preview" ? previewBands(part, occupiedMask(p), p.cellsX, p.cellsY, workers) : whole
  const jp = planJoints(p, plan)
  const connectors = PRINTED[jp.ctx.method] || quality === "preview" ? jp.joints.length : 0
  const w = Math.min(workers, n)
  const jobs: BuildJob[] = []
  const slots: number[][] = []
  for (let k = 0; k < w; k++) {
    const pieces = plan.pieces.map((_, i) => i).filter((i) => i % w === k)
    const conns = Array.from({ length: connectors }, (_, i) => i).filter((i) => i % w === k)
    jobs.push({ part, quality, select: { pieces, connectors: conns } })
    slots.push([...pieces, ...conns.map((i) => n + i)])
  }
  return { jobs, slots }
}

/** Occupied cells (42 mm) per band; smaller plates stay one job. Exports stay one solid. */
const BAND_MIN_CELLS = 8
export function previewBands(part: PartSpec, on: readonly boolean[], cellsX: number, cellsY: number, workers: number): { jobs: BuildJob[]; slots: number[][] } {
  const axis = cellsX >= cellsY ? "x" : "y"
  const along = axis === "x" ? cellsX : cellsY
  const perLine = Array.from({ length: along }, (_, k) => {
    let c = 0
    for (let i = 0; i < on.length; i++) if (on[i] && (axis === "x" ? i % cellsX : Math.floor(i / cellsX)) === k) c++
    return c
  })
  const total = perLine.reduce((a, b) => a + b, 0)
  const lines = perLine.filter((c) => c > 0).length
  const w = Math.min(workers, lines, Math.floor(total / BAND_MIN_CELLS))
  const single = { jobs: [{ part, quality: "preview" as const }], slots: [] as number[][] }
  if (w < 2) return single
  // Band k starts at the last line with at most k/w of the occupied cells before it; an empty band merges into its neighbour.
  const before = [0]
  for (let k = 0; k < along; k++) before.push(before[k] + perLine[k])
  const starts = [0]
  for (let k = 1; k < w; k++) {
    let line = 0
    while (line + 1 < along && before[line + 1] <= (k * total) / w) line++
    if (before[line] > before[starts[starts.length - 1]] && before[line] < total) starts.push(line)
  }
  if (starts.length < 2) return single
  const jobs: BuildJob[] = starts.map((from, k) => ({ part, quality: "preview", select: { band: { axis, from, to: k + 1 < starts.length ? starts[k + 1] : along } } }))
  return { jobs, slots: jobs.map((_, k) => [k]) }
}

/** Also checks the manifest: every share present with exactly its planned objects and roles, and the slots a partition of the output. */
export function gatherParts(part: PartSpec, quality: Quality, slots: number[][], results: NamedMeshData[][], jobs?: readonly BuildJob[]): NamedMeshData[] {
  const fail = (message: string): never => {
    throw new BuildError({ operation: 0, stage: "manifest", rule: "worker.manifest", message, retryable: true })
  }
  const shares = slots.length || 1
  if (results.length !== shares) fail(`A geração voltou com ${results.length} de ${shares} partes do trabalho.`)
  for (let k = 0; k < shares; k++) {
    const got = results[k]
    if (!Array.isArray(got)) fail(`A parte ${k + 1} de ${shares} do trabalho não voltou.`)
    // A replayed or swapped share has other keys.
    const expect = jobs?.[k]?.expect
    if (expect) checkObjects(got, expect, `A parte ${k + 1} de ${shares} do trabalho`, true)
  }
  if (!slots.length) return results[0]
  const out: NamedMeshData[] = []
  let total = 0
  slots.forEach((slot, k) => {
    if (results[k].length !== slot.length) fail(`A parte ${k + 1} de ${shares} do trabalho voltou com ${results[k].length} objeto(s); o plano prevê ${slot.length}.`)
    total += slot.length
    slot.forEach((at, i) => {
      if (out[at] !== undefined) fail(`Dois trabalhos devolveram o objeto ${at + 1}.`)
      out[at] = results[k][i]
    })
  })
  for (let i = 0; i < total; i++) if (out[i] === undefined) fail(`Falta o objeto ${i + 1} de ${total} na saída.`)
  if (out.length !== total) fail(`A saída tem ${out.length} objetos; o plano prevê ${total}.`)
  // Shares planned with overlapping keys would repeat one.
  if (jobs?.every((j) => j.expect)) {
    const keys = out.map((o) => o.key)
    if (new Set(keys).size !== keys.length) fail("Um objeto saiu duas vezes na saída.")
  }
  if (quality === "export" && part.kind === "baseplate") {
    layoutBoxesForBeds(
      out.map((p) => {
        if (!p.box) fail("Faltam as medidas de uma peça para arrumar as mesas.")
        return { part: p, box: p.box! }
      }),
      ...bedSize(part.params)
    )
  }
  return out
}
