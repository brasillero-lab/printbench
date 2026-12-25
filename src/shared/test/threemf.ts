// Independent 3MF reader for tests. It does not import the writer, so a typo in a writer constant cannot move
// the check with it; the model part is found through the root relationship, as a slicer does.
// Sources: 3MF Core Specification 1.3; OPC (ECMA-376 Part 2) for [Content_Types].xml and _rels/.rels.

import { DOMParser, type Document, type Element } from "@xmldom/xmldom"
import { strFromU8, unzipSync } from "fflate"

import type { Affine, MeshData } from "@/shared/geometry/stl"

// 3MF Core 1.3, §2.1 / Appendix C.
export const CORE_NS =
  "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
const CONTENT_TYPES_NS =
  "http://schemas.openxmlformats.org/package/2006/content-types"
const RELATIONSHIPS_NS =
  "http://schemas.openxmlformats.org/package/2006/relationships"
// 3MF Core §3.3 / Appendix C.
const MODEL_REL_TYPE =
  "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"
// 3MF Core Appendix C; OPC.
export const MODEL_MIME =
  "application/vnd.ms-package.3dmanufacturing-3dmodel+xml"
export const RELS_MIME =
  "application/vnd.openxmlformats-package.relationships+xml"

export interface ReadObject {
  id: string
  name: string
  mesh: MeshData
}

export interface ReadItem {
  objectId: string
  name: string
  mesh: MeshData
  transform: Affine
  /** Name of the object that holds this mesh as a part. */
  assembly?: string
  /** Callers that need an explicit placement check it. */
  hasTransform: boolean
}

export interface ReadPackage {
  files: Record<string, Uint8Array>
  modelPath: string
  model: Document
  objects: ReadObject[]
  items: ReadItem[]
}

const IDENTITY: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
// ST_Number, 3MF Core §4.1.1.
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/
const INTEGER = /^\d+$/

const fail = (msg: string): never => {
  throw new Error(`3MF: ${msg}`)
}
const parse = (s: string): Document =>
  new DOMParser().parseFromString(s, "text/xml")
const children = (parent: Element, ns: string, tag: string): Element[] =>
  Array.from(parent.childNodes).filter(
    (n): n is Element =>
      n.nodeType === 1 &&
      (n as Element).namespaceURI === ns &&
      (n as Element).localName === tag
  )
function only(
  parent: Element,
  ns: string,
  tag: string,
  where: string
): Element {
  const found = children(parent, ns, tag)
  if (found.length !== 1)
    fail(`${where}: ${found.length} <${tag}> elements (expected 1)`)
  return found[0]
}
function rootOf(doc: Document, ns: string, tag: string, file: string): Element {
  const root = doc.documentElement
  if (!root || root.namespaceURI !== ns || root.localName !== tag)
    fail(`${file}: the root is not <${tag}>`)
  return root!
}

function number(e: Element, attr: string, where: string): number {
  const s = e.getAttribute(attr)
  if (s === null) return fail(`${where}: missing ${attr}`)
  if (!NUMBER.test(s.trim()))
    return fail(`${where}: ${attr}="${s}" is not a number`)
  const v = Number(s)
  if (!Number.isFinite(v)) return fail(`${where}: ${attr}="${s}" is not finite`)
  return v
}

function index(e: Element, attr: string, n: number, where: string): number {
  const s = e.getAttribute(attr)
  if (s === null) return fail(`${where}: missing ${attr}`)
  if (!INTEGER.test(s))
    return fail(`${where}: ${attr}="${s}" is not a non-negative integer`)
  const v = Number(s)
  if (v >= n) return fail(`${where}: ${attr}=${v} out of range (${n} vertices)`)
  return v
}

function contentType(types: Element, path: string): string | null {
  const override = children(types, CONTENT_TYPES_NS, "Override").find(
    (o) =>
      o.getAttribute("PartName")?.toLowerCase() === `/${path}`.toLowerCase()
  )
  if (override) return override.getAttribute("ContentType")
  const ext = path.split(".").pop()!.toLowerCase()
  const def = children(types, CONTENT_TYPES_NS, "Default").find(
    (d) => d.getAttribute("Extension")?.toLowerCase() === ext
  )
  return def ? def.getAttribute("ContentType") : null
}

function readMesh(o: Element, where: string): MeshData {
  const mesh = only(o, CORE_NS, "mesh", where)
  const vertices = children(
    only(mesh, CORE_NS, "vertices", where),
    CORE_NS,
    "vertex"
  )
  const triangles = children(
    only(mesh, CORE_NS, "triangles", where),
    CORE_NS,
    "triangle"
  )
  if (!vertices.length || !triangles.length) fail(`${where}: no mesh`)
  const positions = new Float32Array(vertices.length * 3)
  vertices.forEach((v, i) => {
    positions[3 * i] = number(v, "x", `${where} vertex ${i}`)
    positions[3 * i + 1] = number(v, "y", `${where} vertex ${i}`)
    positions[3 * i + 2] = number(v, "z", `${where} vertex ${i}`)
  })
  const indices = new Uint32Array(triangles.length * 3)
  triangles.forEach((t, i) => {
    const at = `${where} triangle ${i}`
    const [a, b, c] = ["v1", "v2", "v3"].map((k) =>
      index(t, k, vertices.length, at)
    )
    // 3MF Core §4.1.4.
    if (a === b || b === c || a === c)
      fail(`${at}: repeated vertex (${a}, ${b}, ${c})`)
    indices.set([a, b, c], 3 * i)
  })
  return { positions, indices }
}

export function readThreeMf(bytes: Uint8Array): ReadPackage {
  const files = unzipSync(bytes)
  if (!files["[Content_Types].xml"]) fail("no [Content_Types].xml")
  if (!files["_rels/.rels"]) fail("no _rels/.rels")
  const types = rootOf(
    parse(strFromU8(files["[Content_Types].xml"])),
    CONTENT_TYPES_NS,
    "Types",
    "[Content_Types].xml"
  )
  if (contentType(types, "_rels/.rels") !== RELS_MIME)
    fail("_rels/.rels has the wrong content type")

  const rels = children(
    rootOf(
      parse(strFromU8(files["_rels/.rels"])),
      RELATIONSHIPS_NS,
      "Relationships",
      "_rels/.rels"
    ),
    RELATIONSHIPS_NS,
    "Relationship"
  ).filter((r) => r.getAttribute("Type") === MODEL_REL_TYPE)
  if (rels.length !== 1)
    fail(`${rels.length} root 3D model relationships (expected 1)`)
  const target = rels[0].getAttribute("Target") ?? ""
  const modelPath = target.replace(/^\//, "")
  if (!files[modelPath])
    fail(
      `the model relationship targets "${target}", which is not in the package`
    )
  if (contentType(types, modelPath) !== MODEL_MIME)
    fail(`${modelPath} has content type ${contentType(types, modelPath)}`)

  const model = parse(strFromU8(files[modelPath]))
  const root = model.documentElement
  if (!root || root.namespaceURI !== CORE_NS || root.localName !== "model")
    fail("the model part's root is not a core <model>")
  const unit = root!.getAttribute("unit")
  if (unit && unit !== "millimeter")
    fail(`unit "${unit}" (expected millimeter)`)

  const objects: ReadObject[] = []
  const byId = new Map<string, ReadObject>()
  const assemblies = new Map<string, { name: string; parts: Element[] }>()
  const resources = only(root!, CORE_NS, "resources", "model")
  const build = only(root!, CORE_NS, "build", "model")
  for (const o of children(resources, CORE_NS, "object")) {
    const id = o.getAttribute("id") ?? ""
    if (!INTEGER.test(id) || Number(id) < 1)
      fail(`object id "${id}" is not a positive integer`)
    if (byId.has(id) || assemblies.has(id)) fail(`object id ${id} repeated`)
    const type = o.getAttribute("type")
    if (type && type !== "model") fail(`object ${id} has type "${type}"`)
    const components = children(o, CORE_NS, "components")
    if (components.length) {
      assemblies.set(id, {
        name: o.getAttribute("name") ?? "",
        parts: children(components[0], CORE_NS, "component"),
      })
      continue
    }
    const obj = {
      id,
      name: o.getAttribute("name") ?? "",
      mesh: readMesh(o, `object ${id}`),
    }
    objects.push(obj)
    byId.set(id, obj)
  }

  const placed = children(build, CORE_NS, "item").flatMap((it): { it: Element; at?: string | null; assembly?: string }[] => {
    const whole = assemblies.get(it.getAttribute("objectid") ?? "")
    if (!whole) return [{ it }]
    const at = it.getAttribute("transform")
    return whole.parts.map((part) => {
      if (at !== null && part.getAttribute("transform") !== null)
        fail("a transform on an assembly and on its part is not supported")
      return { it: part, at, assembly: whole.name }
    })
  })
  const items = placed.map(({ it, at, assembly }, i): ReadItem => {
    const objectId = it.getAttribute("objectid") ?? ""
    const obj =
      byId.get(objectId) ??
      fail(
        `build item ${i} references object "${objectId}", which does not exist`
      )
    const t = it.getAttribute("transform") ?? at ?? null
    let transform = IDENTITY
    if (t !== null) {
      const parts = t.trim().split(/\s+/)
      if (
        parts.length !== 12 ||
        !parts.every((s) => NUMBER.test(s) && Number.isFinite(Number(s)))
      )
        fail(`build item ${i}: transform "${t}" is not 12 finite numbers`)
      transform = parts.map(Number) as Affine
    }
    return {
      objectId,
      name: obj.name,
      mesh: obj.mesh,
      transform,
      ...(assembly !== undefined && { assembly }),
      hasTransform: t !== null,
    }
  })
  if (!items.length) fail("no build items")
  return { files, modelPath, model, objects, items }
}

// 3MF row-vector convention, as applyAffine.
export function placedBounds(
  mesh: MeshData,
  t: Affine
): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [p[i], p[i + 1], p[i + 2]]
    const q = [
      x * t[0] + y * t[3] + z * t[6] + t[9],
      x * t[1] + y * t[4] + z * t[7] + t[10],
      x * t[2] + y * t[5] + z * t[8] + t[11],
    ]
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], q[k])
      max[k] = Math.max(max[k], q[k])
    }
  }
  return { min, max }
}

export function duplicateVertices(mesh: MeshData): number {
  const seen = new Set<string>()
  let dup = 0
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    const key = `${p[i]},${p[i + 1]},${p[i + 2]}`
    if (seen.has(key)) dup++
    else seen.add(key)
  }
  return dup
}
