import { strFromU8, unzipSync } from "fflate"
import { describe, expect, it } from "vitest"

import type { MeshData } from "./stl"
import { MODEL_PATH, toThreeMf } from "./threemf"

const tri: MeshData = { positions: new Float32Array([0, 0, 0, 1.5, 0, 0, 0, 0.1, 0]), indices: new Uint32Array([0, 1, 2]) }
const other: MeshData = { positions: new Float32Array([-2, 0, 0, 0, 1234567, 0, 0, 0, 3]), indices: new Uint32Array([2, 1, 0]) }

describe("3MF model", () => {
  it("writes every object, a repeated mesh in full each time, names and title escaped as UTF-8", () => {
    const file = toThreeMf(
      [
        { name: "Placa <ação> & \"x\"", mesh: tri },
        { name: "b", mesh: other, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 2.5, -1, 0] },
        { name: "c", mesh: tri },
      ],
      { title: "Título — 1", creationDate: "2026-12-12" }
    )
    const body = (a: string) =>
      `<mesh><vertices>${a}</vertices><triangles>`
    const triMesh = `${body('<vertex x="0" y="0" z="0"/><vertex x="1.5" y="0" z="0"/><vertex x="0" y="0.100000001" z="0"/>')}<triangle v1="0" v2="1" v3="2"/></triangles></mesh>`
    const otherMesh = `${body('<vertex x="-2" y="0" z="0"/><vertex x="0" y="1234567" z="0"/><vertex x="0" y="0" z="3"/>')}<triangle v1="2" v2="1" v3="0"/></triangles></mesh>`
    expect(strFromU8(unzipSync(file)[MODEL_PATH])).toBe(
      [
        `<?xml version="1.0" encoding="UTF-8"?>`,
        `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">`,
        `<metadata name="Title">Título — 1</metadata>`,
        `<metadata name="Application">printbench</metadata>`,
        `<metadata name="CreationDate">2026-12-12</metadata>`,
        `<resources>`,
        `<object id="1" type="model" name="Placa &lt;ação&gt; &amp; &quot;x&quot;">${triMesh}</object>`,
        `<object id="2" type="model" name="b">${otherMesh}</object>`,
        `<object id="3" type="model" name="c">${triMesh}</object>`,
        `</resources>`,
        `<build><item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 2.5 -1 0"/><item objectid="3"/></build>`,
        `</model>`,
        ``,
      ].join("\n")
    )
  })

  it("gathers named parts in one object, each with its color and its own filament", () => {
    const files = unzipSync(
      toThreeMf(
        [
          { name: "Fundo & cia", mesh: tri, color: "#112233" },
          { name: "Letras", mesh: other, color: "#aabbcc" },
        ],
        { assemblies: [{ name: "Chaveiro", parts: 2 }], creationDate: "2026-12-25" }
      )
    )
    const model = strFromU8(files[MODEL_PATH]).replace(/<mesh>.*?<\/mesh>/g, "…")
    expect(model.split("\n").slice(2)).toEqual([
      `<metadata name="Title">Chaveiro</metadata>`,
      `<metadata name="Application">printbench</metadata>`,
      `<metadata name="CreationDate">2026-12-25</metadata>`,
      `<resources>`,
      `<basematerials id="4"><base name="Fundo &amp; cia" displaycolor="#112233"/><base name="Letras" displaycolor="#aabbcc"/></basematerials>`,
      `<object id="1" type="model" pid="4" pindex="0" name="Fundo &amp; cia">…</object>`,
      `<object id="2" type="model" pid="4" pindex="1" name="Letras">…</object>`,
      `<object id="3" type="model" name="Chaveiro"><components><component objectid="1"/><component objectid="2"/></components></object>`,
      `</resources>`,
      `<build><item objectid="3"/></build>`,
      `</model>`,
      ``,
    ])
    expect(strFromU8(files["Metadata/model_settings.config"]).split("\n").slice(1)).toEqual([
      `<config>`,
      `<object id="3"><metadata key="name" value="Chaveiro"/><metadata key="extruder" value="1"/>`,
      `<part id="1" subtype="normal_part"><metadata key="name" value="Fundo &amp; cia"/><metadata key="extruder" value="1"/></part>`,
      `<part id="2" subtype="normal_part"><metadata key="name" value="Letras"/><metadata key="extruder" value="2"/></part>`,
      `</object>`,
      `</config>`,
      ``,
    ])
    expect(strFromU8(files["[Content_Types].xml"])).toContain('<Default Extension="config" ContentType="text/xml"/>')
  })
})
