import { useTranslations } from "next-intl"
import type { ViewPart } from "@/shared/ui/Viewport"
import { VisibilityMenu } from "@/shared/ui/VisibilityMenu"
import { wood, woodSurface } from "./wood"
import { panelMargin } from "../core/assembly"
import type { Pull } from "../core/params"
import type { AssemblyMeshes } from "../worker/build"
import type { MeshData } from "@/shared/geometry/stl"

export const hidden = { panel: false, screw: false, insert: false }
type Layers = typeof hidden

export function visibleLayers(p: Pull, layers: Layers) {
  return {
    panel: layers.panel && p.panel > 0,
    screw: layers.screw,
    insert: layers.insert && p.mounting === "insert",
  }
}

export function AssemblyMenu({
  p,
  layers,
  set,
}: {
  p: Pull
  layers: Layers
  set: (layers: Layers) => void
}) {
  const t = useTranslations("furniture.assembly")
  const visible = visibleLayers(p, layers)
  function layer(key: keyof Layers, label: string, unavailable?: string) {
    return {
      label,
      visible: visible[key],
      unavailable,
      onChange: (show: boolean) => set({ ...layers, [key]: show }),
    }
  }
  return (
    <VisibilityMenu
      layers={[
        layer(
          "panel",
          t("panel"),
          p.panel === 0 ? t("panelUnavailable") : undefined
        ),
        layer("screw", t("screws")),
        layer(
          "insert",
          t("inserts"),
          p.mounting !== "insert" ? t("insertsUnavailable") : undefined
        ),
      ]}
      note={t("note")}
    />
  )
}

export function sceneParts(
  {
    params: p,
    mesh,
    assembly,
  }: { params: Pull; mesh: MeshData; assembly?: AssemblyMeshes },
  layers: Layers
) {
  const visible = visibleLayers(p, layers)
  const board = visible.panel && assembly?.panel
  const screw = visible.screw && assembly?.screw
  const insert = visible.insert && assembly?.insert
  const lift = board ? panelMargin : 0
  const rear = p.depth / 2,
    axis = lift + p.height / 2
  const parts: ViewPart[] = [
    {
      mesh,
      color: "#5485a6",
      offset: [0, 0, lift],
      opacity: screw || insert ? 0.35 : 1,
    },
  ]
  if (board)
    parts.push({
      mesh: board,
      color: wood.base,
      surface: woodSurface,
      offset: [0, rear, 0],
      opacity: screw || insert ? 0.46 : 1,
    })
  for (const x of [-p.spacing / 2, p.spacing / 2]) {
    if (screw)
      parts.push({
        mesh: screw,
        color: "#526579",
        offset: [x, rear + p.panel, axis],
      })
    if (insert)
      parts.push({ mesh: insert, color: "#e19d34", offset: [x, rear, axis] })
  }
  return parts
}
