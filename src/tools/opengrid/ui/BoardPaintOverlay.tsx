import { useMemo } from "react"

import { CellPaintOverlay } from "@/shared/ui/CellPaintOverlay"
import { uniformCellGrid } from "@/shared/ui/cellPaintGrid"
import { PITCH } from "../core/dimensions"
import { occupiedMask, type MaskDiagnosis } from "../core/mask"
import { boardThickness, CELL_LIMITS, type BoardParams } from "../core/params"

interface Props {
  board: BoardParams
  shownBoard: BoardParams | null
  baseMask: readonly boolean[]
  diag: MaskDiagnosis
  interactive: boolean
  onPainting: (active: boolean) => void
  onPaint: (offCells: [number, number][]) => void
}

const CAPACITY = CELL_LIMITS[1] * CELL_LIMITS[1]
const Z_LIFT = 0.1

export function BoardPaintOverlay({ board, shownBoard, baseMask, diag, ...stroke }: Props) {
  const { columns, rows } = board
  const z = boardThickness(board.variant) + Z_LIFT
  const grid = useMemo(() => uniformCellGrid(columns, rows, PITCH, z), [columns, rows, z])
  const shownMask = useMemo(
    () => (shownBoard && shownBoard.columns === columns && shownBoard.rows === rows ? occupiedMask(columns, rows, shownBoard.offCells) : null),
    [shownBoard, columns, rows]
  )
  return (
    <CellPaintOverlay
      grid={grid}
      mask={baseMask}
      capacity={CAPACITY}
      shownMask={shownMask}
      diag={diag}
      showRequestOn={shownBoard === null && diag.active > 0}
      {...stroke}
    />
  )
}
