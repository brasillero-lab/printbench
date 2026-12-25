import type { ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import { MessageError } from "@/shared/errors"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import type { MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import type { Quality } from "@/shared/lettering/build"
import { colorParts, colorsFile, fileBase, inColors, stlFile, threeMfFile, zipFile, type LetteringFormat } from "@/shared/lettering/files"
import type { LetteringPreview } from "@/shared/lettering/protocol"
import { message, type Message } from "@/shared/message"
import { buildParts } from "../core/build"
import { arrange, check, keychains, nameOf, textKey } from "../core/list"
import { layout, type Keychain } from "../core/params"

export type KeychainPreview = LetteringPreview

function ownParts(wasm: ManifoldToplevel, p: Keychain, quality: Quality, s: Scope, apart?: boolean) {
  const parts = buildParts(wasm, p, quality, apart)
  s.own(parts.letters)
  s.own(parts.plate)
  return parts
}

export function preview(wasm: ManifoldToplevel, p: Keychain): KeychainPreview {
  return scoped((s) => {
    const { letters, plate, ...info } = ownParts(wasm, p, "preview", s)
    return { letters: toMeshData(letters), body: toMeshData(plate), ...info }
  })
}

/** One mesh, or the backing and the letters when each has its color, and what the keychain had to give up. */
function certified(wasm: ManifoldToplevel, p: Keychain, colors: boolean, turned: boolean) {
  // A shaped edge is assembled outside the kernel's operations, so it goes through full certification.
  const provenance = p.edge === "straight" && !p.bevel ? "operations" : "mesh"
  return scoped((s) => {
    const { letters, plate, thin, chamfer } = ownParts(wasm, p, "export", s, colors)
    const solids = colors ? [plate, letters] : [s.own(plate.add(letters))]
    const meshes = solids.map((m) => exportMesh(turned ? s.own(m.rotate([0, 0, 90])) : m, wasm, provenance).mesh)
    return { meshes, thin, chamfer }
  })
}

/** `names`, with a number after each one that is taken. */
function unique(names: readonly string[], numbered: (name: string, n: number) => string) {
  const used = new Set<string>()
  return names.map((name) => {
    let free = name
    for (let n = 2; used.has(free); n++) free = numbered(name, n)
    used.add(free)
    return free
  })
}

type Progress = (p: ExportProgress) => void

/** Every keychain of a list: by bed, ready to print, or in a file for each. */
function listFile(wasm: ManifoldToplevel, p: Keychain, bed: BedArea, format: LetteringFormat, progress?: Progress) {
  const list = keychains(p)
  const colors = inColors(format)
  // On a bed, the place turns the keychain.
  const alone = format === "3mf-each" || format === "stl"
  const built = new Map<string, ReturnType<typeof certified>>()
  list.forEach((one, i) => {
    progress?.({ phase: "build", done: i, total: list.length })
    if (!built.has(textKey(one))) built.set(textKey(one), certified(wasm, one, colors, alone && layout(one, bed).turned))
  })
  progress?.({ phase: "encode" })
  const names = unique(list.map(nameOf), (name, n) => `${name} (${n})`)
  const all = list.map((one, i) => ({ name: names[i], ...built.get(textKey(one))! }))
  const base = fileBase("chaveiros", "", String(list.length), p.font, `${p.size}mm`)
  const triangles = all.reduce((n, { meshes }) => n + triangleCount(meshes), 0)
  // The editor shows these for one keychain at a time.
  const some = (key: "thin" | "narrow", texts: string[]) => (texts.length ? [message(`keychain.editor.${key}List`, { count: texts.length, name: nameOf({ ...p, text: texts[0] }) })] : [])
  const texts = [...built.keys()]
  const notes = [
    ...some("thin", texts.filter((text) => built.get(text)!.thin)),
    ...(p.edge === "chamfer" ? some("narrow", texts.filter((text) => built.get(text)!.chamfer !== undefined)) : []),
  ]
  if (alone) {
    const bases = unique(list.map((one) => fileBase("chaveiro", one.text, p.font, `${p.size}mm`)), (name, n) => `${name}-${n}`)
    const files = all.map(({ name, meshes: [mesh] }, i) => {
      const { filename, data } = format === "stl" ? stlFile(bases[i], mesh) : threeMfFile(bases[i], "Chaveiro", [{ name, mesh }])
      return [filename, data]
    })
    return { file: zipFile(`${base}-${format === "stl" ? "stl" : "3mf"}`, Object.fromEntries(files)), triangles, notes }
  }
  const { places, beds: counts } = arrange(list, bed)
  const beds = counts.length
  const suffix = colors ? "-cores" : ""
  const sheets = Array.from({ length: beds }, (_, k) => {
    const here = all.flatMap((one, i) => (places[i].bed === k ? [{ ...one, transform: places[i].transform }] : []))
    const title = beds > 1 ? `Chaveiros, mesa ${k + 1} de ${beds}` : "Chaveiros"
    const data = colors
      ? toThreeMf(
          here.flatMap(({ meshes: [body, letters] }) => colorParts("Fundo", body, letters)),
          { title, assemblies: here.map(({ name, transform }) => ({ name, parts: 2, transform })) }
        )
      : toThreeMf(here.map(({ name, meshes: [mesh], transform }) => ({ name, mesh, transform })), { title })
    return { filename: `${base}${beds > 1 ? `-mesa-${k + 1}-de-${beds}` : ""}${suffix}.3mf`, mime: "model/3mf", data }
  })
  const file = beds > 1 ? zipFile(`${base}-${beds}-mesas${suffix}`, Object.fromEntries(sheets.map(({ filename, data }) => [filename, data]))) : sheets[0]
  return { file, triangles, notes }
}

const triangleCount = (meshes: readonly MeshData[]) => meshes.reduce((n, mesh) => n + mesh.indices.length / 3, 0)

export function buildExport(wasm: ManifoldToplevel, p: Keychain, bed: BedArea, format: LetteringFormat, progress?: Progress): { file: EncodedFile; triangles: number; notes?: Message[] } {
  const [issue] = Object.values(check(p))
  if (issue) throw new MessageError(issue)
  if (p.batch === "each") return listFile(wasm, p, bed, format, progress)
  progress?.({ phase: "build", done: 0, total: 1 })
  const { meshes } = certified(wasm, p, inColors(format), layout(p, bed).turned)
  progress?.({ phase: "encode" })
  const name = nameOf(p)
  const base = fileBase("chaveiro", p.text, p.font, `${p.size}mm`)
  const file =
    format === "stl"
      ? stlFile(base, meshes[0])
      : inColors(format)
        ? colorsFile(format, base, name, "Fundo", meshes[0], meshes[1])
        : threeMfFile(base, "Chaveiro", [{ name, mesh: meshes[0] }])
  return { file, triangles: triangleCount(meshes) }
}
