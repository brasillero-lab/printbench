import { expect, it } from "vitest"

import { catalog, catalogPartIds } from "./catalog"

it("lists every tool's parts by id, in editor order", () => {
  expect(catalog.map((tool) => tool.id)).toEqual(["gridfinity", "sofa", "opengrid", "skadis", "moveis", "letras"])
  expect(catalogPartIds("gridfinity")).toEqual(["bin", "baseplate", "lid", "drawers"])
  expect(catalogPartIds("sofa")).toEqual(["tray", "chain"])
})
