import { DOMParser, type Document, type Element } from "@xmldom/xmldom"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { rawManifold } from "@/shared/geometry/raw"
import { exportMesh, meshDefects } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { mergeMeshes, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf, type NamedMesh } from "@/shared/geometry/threemf"
import { CORE_NS, MODEL_MIME, RELS_MIME, duplicateVertices, readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate } from "./baseplate"
import { DEFAULT_BIN, buildBin, cavityContext } from "./bin"
import { LEAF, splitEqual, splitLeaf } from "./layout"

// Read with the independent reader (src/shared/test/threemf.ts).

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const xml = (s: string): Document => new DOMParser().parseFromString(s, "text/xml")
const all = (root: Document | Element, ns: string, tag: string): Element[] =>
  Array.from(root.getElementsByTagNameNS(ns, tag))

function binWithDividersAndHoles(): Manifold {
  const base = { ...DEFAULT_BIN, holes: "magnet+screw" as const }
  const ctx = cavityContext(base)
  const layout = splitLeaf(splitEqual(LEAF, [], "x", 3, ctx), [1], "y", 0, ctx)
  return buildBin(wasm, { ...base, layout }, EXPORT_RESOLUTION)
}

describe("3MF package", () => {
  it("has the core parts: content types, root relationship, model", () => {
    const m = buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION)
    const pkg = readThreeMf(toThreeMf([{ name: "Base 1×1", mesh: exportMesh(m, wasm, "operations").mesh }], { creationDate: "2026-11-17" }))
    m.delete()
    expect(Object.keys(pkg.files).sort()).toEqual(["3D/3dmodel.model", "[Content_Types].xml", "_rels/.rels"])

    const types = xml(strFromU8(pkg.files["[Content_Types].xml"]))
    const ctNs = "http://schemas.openxmlformats.org/package/2006/content-types"
    const defaults = Object.fromEntries(
      all(types, ctNs, "Default").map((d) => [d.getAttribute("Extension"), d.getAttribute("ContentType")])
    )
    expect(defaults).toEqual({ rels: RELS_MIME, model: MODEL_MIME })

    const rels = xml(strFromU8(pkg.files["_rels/.rels"]))
    const [rel] = all(rels, "http://schemas.openxmlformats.org/package/2006/relationships", "Relationship")
    expect(rel.getAttribute("Target")).toBe("/3D/3dmodel.model")
    expect(rel.getAttribute("Type")).toBe("http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel")
    expect(pkg.modelPath).toBe("3D/3dmodel.model")

    const root = pkg.model.documentElement!
    expect(root.namespaceURI).toBe(CORE_NS)
    expect(root.localName).toBe("model")
    expect(root.getAttribute("unit")).toBe("millimeter")
    expect(root.getAttribute("xml:lang")).toBe("en-US")
    const meta = Object.fromEntries(all(pkg.model, CORE_NS, "metadata").map((e) => [e.getAttribute("name"), e.textContent]))
    expect(meta).toEqual({ Title: "Base 1×1", Application: "printbench", CreationDate: "2026-11-17" })
    expect(all(pkg.model, CORE_NS, "object")).toHaveLength(1)
    expect(all(pkg.model, CORE_NS, "object")[0].getAttribute("type")).toBe("model")
    expect(all(pkg.model, CORE_NS, "item").map((i) => i.getAttribute("objectid"))).toEqual(["1"])
  })

  it("writes several named objects with one build item each", () => {
    const a = buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION)
    const b = buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1 }, EXPORT_RESOLUTION)
    const parts: NamedMesh[] = [
      { name: "Base", mesh: exportMesh(a, wasm, "operations").mesh },
      { name: 'Caixa <1×1> & "x"', mesh: exportMesh(b, wasm, "operations").mesh, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 50, 0, 0] },
    ]
    a.delete()
    b.delete()
    const pkg = readThreeMf(toThreeMf(parts))
    const names = parts.map((part) => part.name).sort()
    expect(pkg.objects.map((object) => object.name).sort()).toEqual(names)
    expect(pkg.items.map((item) => item.name).sort()).toEqual(names)
    for (const part of parts) {
      const object = pkg.objects.find((candidate) => candidate.name === part.name)!
      const item = pkg.items.find((candidate) => candidate.name === part.name)!
      const xmlItem = all(pkg.model, CORE_NS, "item").find((node) => node.getAttribute("objectid") === item.objectId)!
      expect(object.mesh.positions.length).toBe(part.mesh.positions.length)
      expect(object.mesh.indices).toEqual(part.mesh.indices)
      if (part.transform) {
        expect(xmlItem.getAttribute("transform")).toBe(part.transform.join(" "))
        expect(item.transform).toEqual(part.transform)
      } else {
        expect(xmlItem.hasAttribute("transform")).toBe(false)
      }
    }
    const merged = mergeMeshes(parts.map((p) => p.mesh))
    expect(merged.indices.length).toBe(parts[0].mesh.indices.length + parts[1].mesh.indices.length)
    expect(Math.max(...merged.indices)).toBe(merged.positions.length / 3 - 1)
  })
})

describe("3MF round trip", () => {
  const cases: [string, () => Manifold][] = [
    ["bin with dividers and holes", binWithDividersAndHoles],
    ["padded baseplate", () => buildBaseplate(wasm, { ...DEFAULT_BASEPLATE_BUILD, fitWidth: 150, alignX: "start" }, EXPORT_RESOLUTION)],
  ]
  for (const [name, build] of cases) {
    it(`${name}: same counts, valid indices, same volume and genus`, () => {
      const source = build()
      const mesh = exportMesh(source, wasm, "operations").mesh
      const [obj] = readThreeMf(toThreeMf([{ name, mesh }])).objects
      // Float32: exact through the text encoding.
      expect(obj.mesh.positions.length).toBe(mesh.positions.length)
      expect(obj.mesh.indices.length).toBe(mesh.indices.length)
      expect(obj.mesh.positions).toEqual(mesh.positions)
      const nVerts = obj.mesh.positions.length / 3
      expect(obj.mesh.indices.every((i) => i < nVerts)).toBe(true)
      expect(meshDefects(obj.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
      expect(duplicateVertices(obj.mesh)).toBe(0)

      const rebuilt = rawManifold(wasm, obj.mesh, "untrusted")
      expect(rebuilt.status()).toBe("NoError")
      expect(rebuilt.genus()).toBe(source.genus())
      // Relative: Float32 vertices.
      expect(Math.abs(rebuilt.volume() - source.volume()) / source.volume()).toBeLessThan(1e-6)
      rebuilt.delete()
      source.delete()
    })
  }
})

describe("the test reader rejects malformed packages", () => {
  // The reader, not the geometry, is under test.
  const tetra: MeshData = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]),
  }
  const good = () => toThreeMf([{ name: "t", mesh: tetra, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0] }], { creationDate: "2026-11-19" })
  function edited(path: string, from: string | RegExp, to: string): Uint8Array {
    const files = unzipSync(good())
    const text = strFromU8(files[path])
    const out = text.replace(from, to)
    expect(out).not.toBe(text)
    return zipSync({ ...files, [path]: strToU8(out) })
  }
  const MODEL = "3D/3dmodel.model"

  it("reads the good package", () => {
    const pkg = readThreeMf(good())
    expect(pkg.items).toHaveLength(1)
    expect(Array.from(pkg.items[0].mesh.indices)).toEqual(Array.from(tetra.indices))
  })

  it.each([
    ["a missing coordinate", MODEL, / y="[^"]*"/, ""],
    ["a non-numeric coordinate", MODEL, /x="1"/, 'x="1,5"'],
    ["a missing triangle index", MODEL, / v3="[^"]*"/, ""],
    ["a fractional triangle index", MODEL, /v2="2"/, 'v2="2.5"'],
    ["an index out of range", MODEL, /v2="2"/, 'v2="4"'],
    ["a repeated index", MODEL, /v1="0" v2="2"/, 'v1="2" v2="2"'],
    ["a build item without its object", MODEL, /objectid="1"/, 'objectid="7"'],
    ["a short transform", MODEL, /transform="1 0 0 0 1 0 0 0 1 5 0 0"/, 'transform="1 0 0 0 1 0 0 0 1 5 0"'],
    ["a non-finite transform", MODEL, /transform="1 0 0 0 1 0 0 0 1 5 0 0"/, 'transform="1 0 0 0 1 0 0 0 1 Infinity 0 0"'],
    ["a wrong core namespace", MODEL, /core\/2015\/02/g, "core/2015/03"],
    ["a wrong model MIME type", "[Content_Types].xml", /3dmanufacturing-3dmodel\+xml/, "3dmanufacturing-model+xml"],
    ["<build> renamed (items outside the build)", MODEL, /(<\/?)build>/g, "$1items>"],
    ["<vertices> renamed (vertices outside their list)", MODEL, /(<\/?)vertices>/g, "$1verts>"],
    ["the object outside <resources>", MODEL, /<resources>([^]*)<\/resources>/, "<resources></resources>$1"],
    ["a model relationship to a missing part", "_rels/.rels", /Target="\/3D\/3dmodel.model"/, 'Target="/3D/model.model"'],
  ] as const)("rejects %s", (_, path, from, to) => {
    expect(() => readThreeMf(edited(path, from, to))).toThrow(/^3MF: /)
  })
})
