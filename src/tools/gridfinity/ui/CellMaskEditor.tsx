import { useMemo } from "react"

import { CellMaskGrid } from "@/shared/ui/CellMaskGrid"
import { detachedCellIndices } from "@/shared/ui/cellPaintGrid"
import { occupiedMask, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"

export function CellMaskEditor({
  params,
  onChange,
}: {
  params: BaseplateParams
  onChange: (offCells: [number, number][]) => void
}) {
  const { cellsX, cellsY } = params
  const stored = useMemo(() => occupiedMask(params), [params])
  const detached = useMemo(() => detachedCellIndices(stored, cellsX, cellsY), [stored, cellsX, cellsY])
  return (
    <CellMaskGrid
      columns={cellsX}
      rows={cellsY}
      mask={stored}
      ariaLabel="Células da base (frente embaixo)"
      detached={detached}
      allowClear
      onChange={onChange}
    />
  )
}
