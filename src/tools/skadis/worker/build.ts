import type { ManifoldToplevel } from "manifold-3d"

import type { EncodedFile, ExportProgress } from "@/shared/export"
import { formatNumber } from "@/shared/format"
import { exportMesh, toMeshData, type ExportResult } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { toBinaryStl, transformMesh, translation, type Affine, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import type { Message } from "@/shared/message"
import { loadFont } from "@/shared/text/fonts"
import { buildBoard, buildInstalled, previewShift, toPrint } from "../core/build"
import type { Quality } from "../core/conventions"
import { LABEL_FONT, labelLines } from "../core/label"
import { QUARTER_TURN, bedSize, planTestSet } from "../core/layout"
import { SKADIS_TOOL_NAME, type Accessory, type FitSettings } from "../core/params"
import { blockingIssues, exportIssues, testSetIssues } from "../core/validation"
import { WorkerFailure } from "./failure"
import { bedAreaOf } from "./jobs"
import type { ExportTarget, PreviewJob, SetSeries, WorkerRequest } from "./protocol"

const MIME_3MF = "model/3mf"
const MIME_STL = "model/stl"

export interface BuiltJob {
  mesh: MeshData
  warning?: Message
}

export function needsFont(req: WorkerRequest): boolean {
  switch (req.type) {
    case "warm":
      return req.font === true
    case "board":
      return false
    case "piece":
      return true
    case "part":
      return req.acc.kind === "test"
    case "export":
      return req.target.kind === "testSet" || req.target.acc.kind === "test"
  }
}

/** The worker awaits this before a build that engraves a label. */
export function loadLabelFont(): Promise<unknown> {
  return loadFont(LABEL_FONT)
}

function fail(issues: readonly { message: Message }[]): void {
  if (issues.length) throw new WorkerFailure([issues[0].message])
}

const withWarning = ({ mesh, warning }: ExportResult) => (warning ? { mesh, warning } : { mesh })

/** Print orientation, certified (strict policy). Previews skip the triangle–triangle check. */
function printMesh(wasm: ManifoldToplevel, acc: Accessory, quality: Quality): { mesh: MeshData; warning?: Message } {
  return scoped((s) => {
    const laid = s.own(toPrint(buildInstalled(wasm, acc, quality), acc))
    return withWarning(exportMesh(laid, wasm, "operations", quality === "export"))
  })
}

/** One preview mesh, at coarse resolution; previews skip the triangle–triangle check. */
export function buildJob(wasm: ManifoldToplevel, job: PreviewJob): BuiltJob {
  if (job.type === "piece") return printMesh(wasm, { kind: "test", fit: job.fit }, "preview")
  const { acc } = job
  return scoped((s) => {
    const shift = previewShift(acc)
    if (job.type === "board") return { mesh: toMeshData(s.own(s.own(buildBoard(wasm, acc, "preview")).translate(shift))) }
    return withWarning(exportMesh(s.own(s.own(buildInstalled(wasm, acc, "preview")).translate(shift)), wasm, "operations", false))
  })
}

const slug = (v: number) => String(+v.toFixed(2)).replace(".", "_")

const OBJECT_NAMES: Record<Exclude<Accessory["kind"], "test">, string> = {
  hook: "Gancho compatível com SKÅDIS",
  cup: "Pote compatível com SKÅDIS",
  shelf: "Prateleira compatível com SKÅDIS",
}

function objectName(acc: Accessory): string {
  if (acc.kind !== "test") return OBJECT_NAMES[acc.kind]
  return testName(acc.fit)
}

function testName(fit: FitSettings): string {
  const [l, f] = labelLines(fit)
  return `Corpo de prova ${l} ${f} (língua ${formatNumber(fit.tongueWidth, 2)} mm, folga ${formatNumber(fit.clearance, 2)} mm)`
}

function filename(acc: Accessory, ext: "3mf" | "stl"): string {
  switch (acc.kind) {
    case "hook":
      return `gancho-compativel-skadis-${slug(acc.hook.reach)}mm.${ext}`
    case "cup":
      return `pote-compativel-skadis-${slug(acc.cup.width)}x${slug(acc.cup.depth)}x${slug(acc.cup.height)}.${ext}`
    case "shelf":
      return `prateleira-compativel-skadis-${slug(acc.shelf.width)}x${slug(acc.shelf.depth)}.${ext}`
    case "test":
      return `corpo-de-prova-skadis-l${slug(acc.fit.tongueWidth)}-f${slug(acc.fit.clearance)}.${ext}`
  }
}

const SERIES_SLUG: Record<SetSeries, string> = { width: "larguras", clearance: "folgas" }

export function buildExport(
  wasm: ManifoldToplevel,
  target: ExportTarget,
  onProgress?: (p: ExportProgress) => void
): { file: EncodedFile; triangles: number; warning?: Message } {
  if (target.kind === "part") {
    const { acc } = target
    fail(blockingIssues(exportIssues(acc, bedAreaOf(target.bed))))
    onProgress?.({ phase: "build", done: 0, total: 1 })
    const built = printMesh(wasm, acc, "export")
    const mesh = bedSize(acc, bedAreaOf(target.bed)).turned ? transformMesh(built.mesh, QUARTER_TURN) : built.mesh
    const { warning } = built
    onProgress?.({ phase: "encode" })
    const name = objectName(acc)
    const data =
      target.format === "3mf"
        ? toThreeMf([{ name, mesh }], { title: `${SKADIS_TOOL_NAME}: ${name}` })
        : new Uint8Array(toBinaryStl(mesh, name.normalize("NFD").replace(/[^\x20-\x7e]/g, "")))
    return {
      file: { data, filename: filename(acc, target.format), mime: target.format === "3mf" ? MIME_3MF : MIME_STL },
      triangles: mesh.indices.length / 3,
      ...(warning ? { warning } : {}),
    }
  }
  // Test series is a bed-dependent multi-part layout, so bed overflow refuses set export while preview still builds.
  fail(testSetIssues(target.fit, target.series, bedAreaOf(target.bed)))
  const plan = planTestSet(target.fit, target.series, bedAreaOf(target.bed))
  const parts: { name: string; mesh: MeshData; transform: Affine }[] = []
  const warnings: Message[] = []
  plan.items.forEach((item, i) => {
    onProgress?.({ phase: "build", done: i, total: plan.items.length })
    const built = printMesh(wasm, { kind: "test", fit: item.fit }, "export")
    if (built.warning && !warnings.some((w) => w.key === built.warning!.key)) warnings.push(built.warning)
    parts.push({ name: testName(item.fit), mesh: built.mesh, transform: translation([item.at[0], item.at[1], 0]) })
  })
  onProgress?.({ phase: "encode" })
  const data = toThreeMf(parts, { title: `${SKADIS_TOOL_NAME}: corpos de prova` })
  // exportMesh has one warning; the set shows it once.
  const warning = warnings[0]
  return {
    file: { data, filename: `corpos-de-prova-skadis-${SERIES_SLUG[target.series]}.3mf`, mime: MIME_3MF },
    triangles: parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0),
    ...(warning ? { warning } : {}),
  }
}
