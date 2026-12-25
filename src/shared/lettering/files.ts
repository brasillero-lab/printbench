import { zipSync } from "fflate"

import type { EncodedFile } from "@/shared/export"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { textLines } from "./layout"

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

const stl = (mesh: MeshData) => new Uint8Array(toBinaryStl(mesh))

export const threeMfFile = (base: string, title: string, parts: { name: string; mesh: MeshData }[]): EncodedFile => ({
  filename: `${base}.3mf`,
  mime: "model/3mf",
  data: toThreeMf(parts, { title }),
})

export const stlFile = (base: string, mesh: MeshData): EncodedFile => ({ filename: `${base}.stl`, mime: "model/stl", data: stl(mesh) })

/** One STL per colour in a ZIP, aligned to load together. The keys end the file names. */
export const colorsFile = (base: string, meshes: Readonly<Record<string, MeshData>>): EncodedFile => ({
  filename: `${base}-cores.zip`,
  mime: "application/zip",
  data: zipSync(Object.fromEntries(Object.entries(meshes).map(([part, mesh]) => [`${base}-${part}.stl`, stl(mesh)])), { level: 1 }),
})
