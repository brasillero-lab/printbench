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
})
