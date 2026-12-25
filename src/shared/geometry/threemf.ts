import { strToU8, zipSync } from "fflate"

import type { Affine, MeshData } from "./stl"

export interface NamedMesh {
  name: string
  mesh: MeshData
  transform?: Affine
  /** #RRGGBB, in an assembly only. */
  color?: string
}

export interface ThreeMfOptions {
  title?: string
  /** ISO date; defaults to today. */
  creationDate?: string
  /** Name of one object that holds every mesh as a part, each on its own filament in the given order. */
  assembly?: string
}

export const CORE_NS = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
export const MODEL_PATH = "3D/3dmodel.model"
export const MODEL_CONTENT_TYPE = "application/vnd.ms-package.3dmanufacturing-3dmodel+xml"
export const RELS_CONTENT_TYPE = "application/vnd.openxmlformats-package.relationships+xml"
export const MODEL_REL_TYPE = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"

const contentTypes = (settings: boolean) => `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="${RELS_CONTENT_TYPE}"/>
  <Default Extension="model" ContentType="${MODEL_CONTENT_TYPE}"/>
${settings ? '  <Default Extension="config" ContentType="text/xml"/>\n' : ""}</Types>
`

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/${MODEL_PATH}" Id="rel0" Type="${MODEL_REL_TYPE}"/>
</Relationships>
`

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!)
}

/**
 * The 3MF core has no names or filaments for the parts of an object. The slicers that read this file take both from it,
 * and the others skip it.
 */
const PARTS_PATH = "Metadata/model_settings.config"

function partSettings(parts: readonly NamedMesh[], assembly: string): string {
  const entry = (key: string, value: string) => `<metadata key="${key}" value="${escapeXml(value)}"/>`
  const rows = parts.map((p, i) => `<part id="${i + 1}" subtype="normal_part">${entry("name", p.name)}${entry("extruder", String(i + 1))}</part>\n`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n<object id="${parts.length + 1}">${entry("name", assembly)}${entry("extruder", "1")}\n${rows.join("")}</object>\n</config>\n`
}

// Nine significant digits always round-trip a float32 exactly.
export function num(v: number): string {
  return String(Number(v.toPrecision(9)))
}

// Written as bytes: building the model as one string and encoding it took about twice as long.
class ByteWriter {
  private buf = new Uint8Array(1 << 16)
  private len = 0
  private readonly encoder = new TextEncoder()

  private room(n: number): void {
    if (this.len + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.len + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
  }

  /** Markup and numbers: one byte per character. */
  ascii(s: string): void {
    this.room(s.length)
    for (let i = 0; i < s.length; i++) this.buf[this.len++] = s.charCodeAt(i)
  }

  text(s: string): void {
    this.room(3 * s.length)
    this.len += this.encoder.encodeInto(s, this.buf.subarray(this.len)).written
  }

  /** Room for `n` more bytes, written straight into the returned buffer from `length` on, then `advance`d. */
  reserve(n: number): Uint8Array {
    this.room(n)
    return this.buf
  }

  advance(to: number): void {
    this.len = to
  }

  bytes(b: Uint8Array): void {
    this.room(b.length)
    this.buf.set(b, this.len)
    this.len += b.length
  }

  get length(): number {
    return this.len
  }

  copyFrom(start: number): Uint8Array {
    return this.buf.slice(start, this.len)
  }

  done(): Uint8Array {
    return this.buf.subarray(0, this.len)
  }
}

const asciiBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const VERTEX = ['<vertex x="', '" y="', '" z="', '"/>'].map(asciiBytes)
const TRIANGLE = ['<triangle v1="', '" v2="', '" v3="', '"/>'].map(asciiBytes)
const tagBytes = (tags: Uint8Array[]) => tags.reduce((n, x) => n + x.length, 0)

function writeMesh(out: ByteWriter, mesh: MeshData): void {
  const { positions: p, indices: t } = mesh
  // Grids and flat faces repeat coordinates: each distinct value is formatted once.
  const seen = new Map<number, Uint8Array>()
  const coords: Uint8Array[] = new Array(p.length)
  let widest = 0
  for (let i = 0; i < p.length; i++) {
    let b = seen.get(p[i])
    if (b === undefined) {
      seen.set(p[i], (b = asciiBytes(num(p[i]))))
      widest = Math.max(widest, b.length)
    }
    coords[i] = b
  }
  out.ascii("<mesh><vertices>")
  let buf = out.reserve((p.length / 3) * (tagBytes(VERTEX) + 3 * widest))
  let at = out.length
  const put = (b: Uint8Array) => {
    for (let j = 0; j < b.length; j++) buf[at++] = b[j]
  }
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      put(VERTEX[k])
      put(coords[i + k])
    }
    put(VERTEX[3])
  }
  out.advance(at)
  out.ascii("</vertices><triangles>")
  // A Uint32 index has at most 10 digits.
  buf = out.reserve((t.length / 3) * (tagBytes(TRIANGLE) + 30))
  at = out.length
  const digits = new Uint8Array(10)
  for (let i = 0; i < t.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      put(TRIANGLE[k])
      let n = t[i + k]
      let d = 0
      do {
        digits[d++] = 48 + (n % 10)
        n = (n / 10) | 0
      } while (n > 0)
      while (d > 0) buf[at++] = digits[--d]
    }
    put(TRIANGLE[3])
  }
  out.advance(at)
  out.ascii("</triangles></mesh>")
}

/** The model part as UTF-8. */
export function modelBytes(parts: readonly NamedMesh[], options: ThreeMfOptions = {}): Uint8Array {
  if (!parts.length) throw new Error("3MF export needs at least one part.")
  const date = options.creationDate ?? new Date().toISOString().slice(0, 10)
  const { assembly } = options
  const title = options.title ?? assembly ?? parts[0].name
  const materials = parts.length + 2
  const colored = assembly !== undefined && parts.every((p) => p.color)
  const out = new ByteWriter()
  out.ascii(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}">\n<metadata name="Title">`)
  out.text(escapeXml(title))
  out.ascii(`</metadata>\n<metadata name="Application">printbench</metadata>\n<metadata name="CreationDate">`)
  out.text(escapeXml(date))
  out.ascii("</metadata>\n<resources>\n")
  if (colored) {
    out.ascii(`<basematerials id="${materials}">`)
    for (const { name, color } of parts) {
      out.ascii('<base name="')
      out.text(escapeXml(name))
      out.ascii(`" displaycolor="${color}"/>`)
    }
    out.ascii("</basematerials>\n")
  }
  // Copies of one mesh are separate objects with the same body: written once, then repeated.
  const bodies = new Map<MeshData, Uint8Array>()
  parts.forEach((part, i) => {
    out.ascii(`<object id="${i + 1}" type="model"${colored ? ` pid="${materials}" pindex="${i}"` : ""} name="`)
    out.text(escapeXml(part.name))
    out.ascii('">')
    const body = bodies.get(part.mesh)
    if (body) out.bytes(body)
    else {
      const start = out.length
      writeMesh(out, part.mesh)
      if (parts.some((q, j) => j > i && q.mesh === part.mesh)) bodies.set(part.mesh, out.copyFrom(start))
    }
    out.ascii("</object>\n")
  })
  const place = (tag: string) =>
    parts.forEach(({ transform: t }, i) => out.ascii(`<${tag} objectid="${i + 1}"${t ? ` transform="${t.map(num).join(" ")}"` : ""}/>`))
  if (assembly !== undefined) {
    out.ascii(`<object id="${parts.length + 1}" type="model" name="`)
    out.text(escapeXml(assembly))
    out.ascii('"><components>')
    place("component")
    out.ascii("</components></object>\n")
  }
  out.ascii("</resources>\n<build>")
  if (assembly === undefined) place("item")
  else out.ascii(`<item objectid="${parts.length + 1}"/>`)
  out.ascii("</build>\n</model>\n")
  return out.done()
}

export function toThreeMf(parts: readonly NamedMesh[], options: ThreeMfOptions = {}): Uint8Array {
  const { assembly } = options
  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypes(assembly !== undefined)),
      "_rels/.rels": strToU8(RELS),
      [MODEL_PATH]: modelBytes(parts, options),
      ...(assembly !== undefined && { [PARTS_PATH]: strToU8(partSettings(parts, assembly)) }),
    },
    // Level 1: 267 ms vs 708 ms at level 6 on a 10 × 8 Weighted plate (335k triangles), for a file 14% larger.
    { level: 1 }
  )
}
