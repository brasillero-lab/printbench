import type { Manifold, ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { bounds, layText, textLines } from "@/shared/lettering/layout"
import { buildParts, type Quality } from "../core/build"
import { layout, letterBox, restLine, type Sign } from "../core/params"

export type Format = "3mf" | "stl"

export interface SignPreview {
  letters: MeshData
  body?: MeshData
  links: number
  pieces: number
  thin: boolean
  fused: boolean
  loose?: [number, number][]
  chamfer?: number
}

function ownParts(wasm: ManifoldToplevel, p: Sign, quality: Quality, s: Scope) {
  const parts = buildParts(wasm, p, quality)
  s.own(parts.letters)
  if (parts.body) s.own(parts.body)
  return parts
}

/** Letters and body stay apart so each keeps its colour. The desk sign is shown standing, as it is used. */
export function preview(wasm: ManifoldToplevel, p: Sign): SignPreview {
  return scoped((s) => {
    const { letters, body, ...info } = ownParts(wasm, p, "preview", s)
    const mesh = (m: Manifold) =>
      toMeshData(p.shape === "stand" ? s.own(s.own(m.rotate([90, 0, 0])).translate([0, 0, p.baseHeight - restLine(p, letterBox(p))])) : m)
    return { letters: mesh(letters), body: body && mesh(body), ...info }
  })
}

const slug = (text: string) =>
  textLines(text)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)

/** Each solid with the letters it holds as its name, in reading order, so dots and accents are easy to match. */
function looseLetters(solids: readonly Manifold[], p: Sign) {
  const { lines, chars } = layText(p, { arcStepDeg: 15 })
  const glyphs = lines.flat().map((loops, i) => ({ box: bounds(loops), char: chars.flat()[i] }))
  return solids
    .map((solid) => {
      const { min, max } = solid.boundingBox()
      const [x, y] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]
      const away = ({ box }: (typeof glyphs)[number]) => Math.max(box.x0 - x, x - box.x1, box.y0 - y, y - box.y1, 0)
      // Fused letters share a solid. A dot or an accent holds no centre, so it takes the letter around it.
      const held = glyphs.filter(({ box }) => {
        const [cx, cy] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2]
        return cx > min[0] && cx < max[0] && cy > min[1] && cy < max[1]
      })
      const own = held.length ? held : [glyphs.reduce((a, b) => (away(b) < away(a) ? b : a))]
      return { solid, first: glyphs.indexOf(own[0]), text: own.map((g) => g.char).join("") }
    })
    .sort((a, b) => a.first - b.first)
    .map(({ solid, text }, i) => ({ solid, name: `${i + 1} ${text}` }))
}

const SHAPE_SLUG = { letters: "letras", plate: "placa", stand: "mesa" } as const

function filename(p: Sign, format: Format) {
  return ["letreiro", slug(p.text), p.font, SHAPE_SLUG[p.shape], `${p.size}mm`].filter(Boolean).join("-") + `.${format}`
}

export function buildExport(
  wasm: ManifoldToplevel,
  p: Sign,
  bed: BedArea,
  format: Format,
  progress?: (p: ExportProgress) => void
) {
  progress?.({ phase: "build", done: 0, total: 1 })
  // A shaped edge is assembled outside the kernel's operations, so it goes through full certification.
  const provenance = p.edge === "straight" ? "operations" : "mesh"
  const name = "Letreiro"
  const parts = scoped((s) => {
    const { letters, body } = ownParts(wasm, p, "export", s)
    const loose = p.shape === "letters" && p.join === "loose"
    if (format === "3mf" && loose) {
      const { turned } = layout(p, bed)
      return looseLetters(letters.decompose().map((m) => s.own(m)), p).map(({ solid, name }) => ({
        name,
        mesh: exportMesh(turned ? s.own(solid.rotate([0, 0, 90])) : solid, wasm, provenance).mesh,
      }))
    }
    const whole = body ? s.own(letters.add(body)) : letters
    const placed = layout(p, bed).turned ? s.own(whole.rotate([0, 0, 90])) : whole
    const solids = format === "3mf" ? placed.decompose().map((m) => s.own(m)) : [placed]
    if (format === "3mf" && solids.length > 1) throw new Error(`Expected one solid, got ${solids.length}.`)
    return solids.map((m) => ({
      name,
      mesh: exportMesh(m, wasm, provenance).mesh,
    }))
  })
  progress?.({ phase: "encode" })
  const file: EncodedFile = {
    filename: filename(p, format),
    mime: format === "3mf" ? "model/3mf" : "model/stl",
    data: format === "3mf" ? toThreeMf(parts, { title: name }) : new Uint8Array(toBinaryStl(parts[0].mesh)),
  }
  return { file, triangles: parts.reduce((n, { mesh }) => n + mesh.indices.length / 3, 0) }
}
