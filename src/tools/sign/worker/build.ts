import type { Manifold, ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { bounds, layText, textLines } from "@/shared/lettering/layout"
import { looseAdvice, type Advice } from "../core/advice"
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
  /** Loose letters only. */
  advice?: Advice
  chamfer?: number
}

function ownParts(wasm: ManifoldToplevel, p: Sign, quality: Quality, s: Scope) {
  const parts = buildParts(wasm, p, quality)
  s.own(parts.letters)
  if (parts.body) s.own(parts.body)
  return parts
}

/** Letters and body stay apart so each keeps its colour. The desk sign is shown standing, as it is used. */
export function preview(wasm: ManifoldToplevel, p: Sign, bed: BedArea): SignPreview {
  return scoped((s) => {
    const { letters, body, ...info } = ownParts(wasm, p, "preview", s)
    const mesh = (m: Manifold) =>
      toMeshData(p.shape === "stand" ? s.own(s.own(m.rotate([90, 0, 0])).translate([0, 0, p.baseHeight - restLine(p, letterBox(p))])) : m)
    const advice = p.shape === "letters" && p.join === "loose" ? looseAdvice(wasm, p, bed) : undefined
    return { letters: mesh(letters), body: body && mesh(body), advice, ...info }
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

/** Each solid with the letters whose ink it holds as its name, in reading order, so dots and accents are easy to match. */
function looseLetters(wasm: ManifoldToplevel, solids: readonly Manifold[], p: Sign, s: Scope) {
  const { lines, chars } = layText(p, { arcStepDeg: 15 })
  const glyphs = lines.flat().map((loops, i) => ({
    ink: s.own(new wasm.CrossSection(loops, "NonZero")),
    box: bounds(loops),
    char: chars.flat()[i],
  }))
  return solids
    .map((solid) => {
      // Low enough to miss every chamfer and balloon.
      const foot = s.own(solid.slice(p.depth / 100))
      const { min, max } = foot.bounds()
      const held = glyphs.flatMap(({ ink, box }, i) => {
        const near = box.x0 < max[0] && box.x1 > min[0] && box.y0 < max[1] && box.y1 > min[1]
        return near && s.own(ink.intersect(foot)).area() > 0.01 ? [i] : []
      })
      return { solid, first: held[0] ?? Infinity, text: held.map((i) => glyphs[i].char).join("") }
    })
    .sort((a, b) => a.first - b.first)
    .map(({ solid, text }, i) => ({ solid, name: `${i + 1} ${text}`.trim() }))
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
      return looseLetters(wasm, letters.decompose().map((m) => s.own(m)), p, s).map(({ solid, name }) => ({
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
