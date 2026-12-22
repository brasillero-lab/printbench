/** Pure TypeScript, so Node tests and the benchmark run exactly what the client and the export worker run. */
import { PACK_GAP, batchOffsets, packBeds, placement, type Box3 } from "@/tools/gridfinity/core/assembly"
import { bodyHeight } from "@/tools/gridfinity/core/bin"
import { composeAffine, type Affine, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import type { BedArea } from "@/shared/bed/bedArea"
import { message, type Message } from "@/shared/message"
import type { MessageList } from "@/tools/gridfinity/core/errors"
import { misfitAt } from "@/tools/gridfinity/core/project/bedFit"
import { fileBase, partName } from "@/tools/gridfinity/core/project/naming"
import { buildSpec, partErrors, type PartSpec } from "@/tools/gridfinity/core/project/part"
import type { PartSet } from "@/tools/gridfinity/core/project/set"
import { snapshotSpec } from "@/tools/gridfinity/core/project/snapshot"
import { zipSync } from "fflate"
import { EXPORT_MIME, certifyThreeMf, checkBeds, encodeExport, placedExtent, type EncodedFile, type ExportFormat } from "./encode"
import { BuildError, entryMessages } from "./failure"
import { gatherParts, objectManifest, planJobs } from "./jobs"
import type { BuildJob, ExportNaming, NamedMeshData } from "./protocol"

export type SetExportFormat = "3mf" | "beds"

/** `name` is unique, e.g. "Caixa 2×1×3 #2/4". */
export interface SetInstance {
  source: number
  name: string
}

export interface SetPlan {
  distinct: { part: PartSpec; label: string; jobs: BuildJob[]; slots: number[][]; objects: number; keys: string[] }[]
  instances: SetInstance[]
  jobs: { source: number; share: number }[]
  /** Each distinct part once: the progress total. */
  objects: number
  /** Each refused entry: “<name>”: and its errors. */
  errors: Message[]
}

/** Independent of parameter key order. */
function stableKey(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableKey).join(",")}]`
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableKey((v as Record<string, unknown>)[k])}`)
      .join(",")}}`
  }
  return JSON.stringify(v)
}

/** Rough; the heaviest jobs start first so the pool ends together. */
function cost(part: PartSpec, shares: number): number {
  if (part.kind === "baseplate") return (3 * part.params.cellsX * part.params.cellsY) / shares
  if (part.kind === "lid") return (part.params.cellsX * part.params.cellsY * 2) / 7
  if (part.kind === "drawers") return (part.params.cellsX * part.params.cellsY * part.params.rows.length * 3) / 7
  const p = part.params
  return (p.cellsX * p.cellsY * bodyHeight(p)) / 7
}

export function planSetExport(set: PartSet, bedArea: BedArea, workers: number): SetPlan {
  const index = new Map<string, number>()
  const distinct: SetPlan["distinct"] = []
  const instances: SetInstance[] = []
  const errors: Message[] = []
  const usedNames = new Set<string>()
  for (const entry of set.entries) {
    const part = buildSpec(snapshotSpec(entry.part), bedArea)
    let name = entry.part.name
    for (let k = 2; usedNames.has(name); k++) name = `${entry.part.name} (${k})`
    usedNames.add(name)
    const key = stableKey(part)
    let source = index.get(key)
    if (source === undefined) {
      let errs: Message[]
      try {
        errs = partErrors(part)
      } catch (e) {
        // A check that throws is a failure of this entry, not a crash of the export.
        errs = [message("gridfinity.worker.set.uncheckable", { cause: (e as Error).message })]
      }
      if (errs.length) {
        errors.push(...entryMessages(entry.part.name, errs))
        continue
      }
      source = distinct.length
      index.set(key, source)
      const { jobs, slots } = planJobs(part, "export", workers)
      const keys = objectManifest({ part, quality: "export" }).map((e) => e.key)
      distinct.push({ part, label: name, jobs, slots, objects: keys.length, keys })
    }
    for (let k = 1; k <= entry.quantity; k++) instances.push({ source, name: entry.quantity > 1 ? `${name} #${k}/${entry.quantity}` : name })
  }
  const jobs = distinct
    .flatMap((d, source) => d.jobs.map((_, share) => ({ source, share, cost: cost(d.part, d.jobs.length) })))
    .sort((a, b) => b.cost - a.cost)
    .map(({ source, share }) => ({ source, share }))
  return { distinct, instances, jobs, objects: distinct.reduce((n, d) => n + d.objects, 0), errors }
}

export function gatherSet(plan: SetPlan, results: readonly NamedMeshData[][]): NamedMeshData[][] {
  const perSource = plan.distinct.map((d) => d.jobs.map((): NamedMeshData[] | undefined => undefined))
  plan.jobs.forEach((j, k) => (perSource[j.source][j.share] = results[k]))
  return plan.distinct.map((d, i) => {
    try {
      return gatherParts(d.part, "export", d.slots, perSource[i] as NamedMeshData[][], d.jobs)
    } catch (e) {
      if (e instanceof BuildError) throw new BuildError({ ...e.failure, entry: d.label, messages: entryMessages(d.label, e.failure.messages) })
      throw e
    }
  })
}

export interface SetEncodeInput {
  format: SetExportFormat
  fileBase: string
  title: string
  bed: [number, number]
  /** `base`: the name prefix the builds carry; `keys`: planned identities, checked before encoding. */
  sources: { base: string; objects: NamedMeshData[]; keys?: string[] }[]
  instances: SetInstance[]
}

export function setEncodeInput(plan: SetPlan, bedArea: BedArea, built: NamedMeshData[][], format: SetExportFormat, fileBase = "conjunto"): SetEncodeInput {
  return {
    format,
    fileBase,
    title: "Conjunto printbench",
    bed: [bedArea.bedWidth, bedArea.bedDepth],
    sources: plan.distinct.map((d, i) => ({ base: partName(d.part), objects: built[i], keys: d.keys })),
    instances: plan.instances,
  }
}

export function uniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>()
  return names.map((n) => {
    let name = n
    for (let k = 2; used.has(name); k++) name = `${n} (${k})`
    used.add(name)
    return name
  })
}

export interface SetItem {
  /** "<copy index>:<object key>": copies share meshes, never identities. */
  key: string
  name: string
  mesh: MeshData
  transform: Affine
  bed: { bed: number; transform: Affine }
  /** False when larger than the bed either way (it gets a bed of its own). */
  fits: boolean
}

const IDENTITY: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

function boundsUnder(mesh: MeshData, t: Affine): Box3 {
  const p = mesh.positions
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2]
    const v = [x * t[0] + y * t[3] + z * t[6] + t[9], x * t[1] + y * t[4] + z * t[7] + t[10], x * t[2] + y * t[5] + z * t[8] + t[11]]
    for (let k = 0; k < 3; k++) {
      if (v[k] < min[k]) min[k] = v[k]
      if (v[k] > max[k]) max[k] = v[k]
    }
  }
  return { min, max }
}

/** Each object keeps its single export's print orientation, may turn 90° about Z to fit, and is packed into bed-sized batches, largest footprint first. */
export function layoutSet(input: SetEncodeInput): SetItem[] {
  const shapes = input.sources.map((s) =>
    s.objects.map((o) => {
      const own = o.bed?.transform ?? o.transform ?? IDENTITY
      return { own, box: boundsUnder(o.mesh, own) }
    })
  )
  const pending: { key: string; name: string; mesh: MeshData; own: Affine; box: Box3 }[] = []
  input.instances.forEach((inst, n) => {
    const { base, objects } = input.sources[inst.source]
    objects.forEach((o, i) => {
      const suffix = o.name.startsWith(base) ? o.name.slice(base.length) : ` — ${o.name}`
      pending.push({ key: `${n}:${o.key ?? i}`, name: `${inst.name}${suffix}`, mesh: o.mesh, ...shapes[inst.source][i] })
    })
  })
  // A user name can equal another entry's copy name ("A #1/2" next to "A" × 2).
  uniqueNames(pending.map((p) => p.name)).forEach((n, i) => (pending[i].name = n))
  const [W, D] = input.bed
  const size = (b: Box3) => ({ w: b.max[0] - b.min[0], d: b.max[1] - b.min[1] })
  const order = pending.map((_, i) => i).sort((a, b) => {
    const sa = size(pending[a].box)
    const sb = size(pending[b].box)
    return sb.w * sb.d - sa.w * sa.d || a - b
  })
  const sizes = order.map((i) => size(pending[i].box))
  const packed = packBeds(sizes, W, D, PACK_GAP)
  const offsets = batchOffsets(packed, sizes, W)
  const items: SetItem[] = new Array(pending.length)
  order.forEach((i, k) => {
    const pk = packed[k]
    const it = pending[i]
    const onBed = composeAffine(it.own, placement(it.box, pk.x, pk.y, pk.rotated))
    const single = [...onBed] as Affine
    single[9] += offsets[pk.bed]
    items[i] = { key: it.key, name: it.name, mesh: it.mesh, transform: single, bed: { bed: pk.bed, transform: onBed }, fits: pk.fits }
  })
  return items
}

/** One failed or missing entry aborts the whole file. */
function checkSetInput(input: SetEncodeInput): void {
  const fail = (messages: MessageList, entry?: string): never => {
    throw new BuildError({ operation: 0, stage: "manifest", rule: "worker.manifest.set", ...(entry ? { entry } : {}), messages, retryable: false })
  }
  if (!input.instances.length) fail([message("gridfinity.worker.set.empty")])
  for (const inst of input.instances) {
    const source = input.sources[inst.source]
    if (!source) fail(entryMessages(inst.name, [message("gridfinity.worker.set.noSource")]), inst.name)
    if (!source.objects?.length) fail(entryMessages(inst.name, [message("gridfinity.worker.set.noObjects")]), inst.name)
  }
  input.sources.forEach((source, i) => {
    const entry = input.instances.find((inst) => inst.source === i)?.name ?? source.base
    try {
      certifyThreeMf(
        source.objects.map((o) => ({ key: o.key, name: o.name, mesh: o.mesh })),
        source.keys
      )
    } catch (e) {
      if (e instanceof BuildError) throw new BuildError({ ...e.failure, entry, messages: entryMessages(entry, e.failure.messages) })
      throw e
    }
  })
}

export function encodeSetExport(input: SetEncodeInput): { file: EncodedFile; warning?: MessageList } {
  checkSetInput(input)
  const items = layoutSet(input)
  const expected = input.instances.flatMap((inst, n) => input.sources[inst.source].objects.map((o, i) => `${n}:${o.key ?? i}`))
  certifyThreeMf(
    items.map((it) => ({ key: it.key, name: it.name, mesh: it.mesh, transform: input.format === "3mf" ? it.transform : it.bed.transform })),
    expected,
    input.format === "3mf",
    false
  )
  const tooBig = items.filter((i) => !i.fits)
  // The editor blocks this earlier; this checks the final list.
  if (input.format === "beds") checkBeds(items.map((it) => ({ name: it.name, mesh: it.mesh, transform: it.bed.transform })), input.bed)
  const [W, D] = input.bed
  const first = tooBig[0]
  const extent = first ? placedExtent(first.mesh, first.bed.transform) : null
  const warning: MessageList | undefined =
    first && extent
      ? [
          misfitAt({ subject: { kind: "part", name: first.name }, w: +(extent.x1 - extent.x0).toFixed(2), d: +(extent.y1 - extent.y0).toFixed(2) }, W, D, tooBig.length - 1),
          message("gridfinity.worker.set.ownBed"),
        ]
      : undefined
  if (input.format === "3mf") {
    return { file: { data: toThreeMf(items, { title: input.title }), filename: `${input.fileBase}.3mf`, mime: EXPORT_MIME["3mf"] }, ...(warning ? { warning } : {}) }
  }
  const beds = new Map<number, SetItem[]>()
  for (const it of items) {
    const list = beds.get(it.bed.bed)
    if (list) list.push(it)
    else beds.set(it.bed.bed, [it])
  }
  const total = beds.size
  const files: Record<string, Uint8Array> = {}
  for (const [i, list] of [...beds.entries()].sort((a, b) => a[0] - b[0])) {
    files[`${input.fileBase}-mesa-${i + 1}-de-${total}.3mf`] = toThreeMf(
      list.map((it) => ({ name: it.name, mesh: it.mesh, transform: it.bed.transform })),
      { title: `${input.title} — mesa ${i + 1}/${total}` }
    )
  }
  return { file: { data: zipSync(files, { level: 0 }), filename: `${input.fileBase}-por-mesa.zip`, mime: EXPORT_MIME.beds }, ...(warning ? { warning } : {}) }
}

/** Baseplates carry their own bed layout. */
export function encodePartExport(
  target: PartSpec,
  parts: readonly NamedMeshData[],
  format: ExportFormat,
  bed: [number, number],
  naming?: ExportNaming,
  expectedKeys?: readonly string[]
): { file: EncodedFile; warning?: MessageList } {
  if ((target.kind !== "bin" && target.kind !== "drawers") || parts.length < 2) return { file: encodeExport(target, parts, format, naming, expectedKeys, bed) }
  const name = partName(target)
  const input: SetEncodeInput = {
    format: format === "stl" ? "3mf" : format,
    fileBase: fileBase(target),
    title: name,
    bed,
    sources: [{ base: name, objects: [...parts], ...(expectedKeys ? { keys: [...expectedKeys] } : {}) }],
    instances: [{ source: 0, name }],
  }
  if (format !== "stl") return encodeSetExport(input)
  // Drawers come out at the origin, so the merged STL needs them laid apart as in the 3MF.
  if (target.kind === "bin") return { file: encodeExport(target, parts, format, naming, expectedKeys, bed) }
  const placed = layoutSet(input)
  return { file: encodeExport(target, parts.map((p, i) => ({ ...p, transform: placed[i].transform })), format, naming, expectedKeys, bed) }
}
