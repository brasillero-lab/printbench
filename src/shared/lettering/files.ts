import { zipSync } from "fflate"

import type { EncodedFile } from "@/shared/export"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { textLines } from "./layout"
import { COLORS } from "./params"

/** The text as part of a file name. */
const slug = (text: string) =>
  textLines(text)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)

export const fileBase = (kind: string, text: string, ...details: string[]) => [kind, slug(text), ...details].filter(Boolean).join("-")

export const stl = (mesh: MeshData) => new Uint8Array(toBinaryStl(mesh))

/** `3mf-each`: one 3MF for each part of a list. */
export type LetteringFormat = "3mf" | "stl" | "3mf-colors" | "stl-colors" | "3mf-each"
/** These hold the letters and the body as two solids that touch without overlapping. */
export const inColors = (format: LetteringFormat): format is "3mf-colors" | "stl-colors" => format === "3mf-colors" || format === "stl-colors"

export const zipFile = (base: string, files: Record<string, Uint8Array>): EncodedFile => ({
  filename: `${base}.zip`,
  mime: "application/zip",
  data: zipSync(files, { level: 1 }),
})

export const threeMfFile = (base: string, title: string, parts: { name: string; mesh: MeshData }[]): EncodedFile => ({
  filename: `${base}.3mf`,
  mime: "model/3mf",
  data: toThreeMf(parts, { title }),
})

export const stlFile = (base: string, mesh: MeshData): EncodedFile => ({ filename: `${base}.stl`, mime: "model/stl", data: stl(mesh) })

export const colorParts = (bodyName: string, body: MeshData, letters: MeshData) => [
  { name: bodyName, mesh: body, color: COLORS.body },
  { name: "Letras", mesh: letters, color: COLORS.letters },
]

/** One file with a part per colour, in place: a 3MF with both parts in one object, or a ZIP with an STL for each. */
export function colorsFile(format: "3mf-colors" | "stl-colors", base: string, title: string, bodyName: string, body: MeshData, letters: MeshData): EncodedFile {
  const parts = colorParts(bodyName, body, letters)
  if (format === "3mf-colors") return { filename: `${base}-cores.3mf`, mime: "model/3mf", data: toThreeMf(parts, { assemblies: [{ name: title, parts: 2 }] }) }
  const files = parts.map(({ name, mesh }) => [`${base}-${name.toLowerCase()}.stl`, stl(mesh)])
  return zipFile(`${base}-cores`, Object.fromEntries(files))
}
