import { DEFAULT_SCREWS, DEFAULT_STATE, type BoardParams, type BoardVariant, type OpenGridState } from "../core/params"

const sameNums = (a?: readonly number[], b?: readonly number[]) =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((v, i) => b?.[i] === v)

const sameBoard = (a: BoardParams, b: BoardParams) =>
  a.variant === b.variant &&
  a.columns === b.columns &&
  a.rows === b.rows &&
  a.cornerChamfers === b.cornerChamfers &&
  a.connectorSlots === b.connectorSlots &&
  a.screws === b.screws &&
  (a.autoSplit ?? false) === (b.autoSplit ?? false) &&
  (a.splitPrefer ?? "equal") === (b.splitPrefer ?? "equal") &&
  (a.includePegs ?? true) === (b.includePegs ?? true) &&
  sameNums(a.cutsX, b.cutsX) &&
  sameNums(a.cutsY, b.cutsY) &&
  (a.offCells?.length ?? 0) === (b.offCells?.length ?? 0) &&
  (a.offCells ?? []).every(([x, y], i) => b.offCells?.[i]?.[0] === x && b.offCells?.[i]?.[1] === y)

export function withVariant(board: BoardParams, variant: BoardVariant): BoardParams {
  if (board.variant === variant) return board
  const screws = board.screws === DEFAULT_SCREWS[board.variant] ? DEFAULT_SCREWS[variant] : board.screws
  return { ...board, variant, screws }
}

export function resetPart(s: OpenGridState): OpenGridState {
  switch (s.part) {
    case "board":
      return { ...s, board: DEFAULT_STATE.board }
    case "snap":
      return { ...s, board: withVariant(s.board, DEFAULT_STATE.board.variant), snap: DEFAULT_STATE.snap }
    case "peg":
      return { ...s, peg: DEFAULT_STATE.peg }
    case "kit":
      return {
        ...s,
        board: withVariant(s.board, DEFAULT_STATE.board.variant),
        kit: DEFAULT_STATE.kit,
        peg: { ...s.peg, offset: DEFAULT_STATE.peg.offset },
      }
  }
}

export const isDefaultPart = (s: OpenGridState) => {
  const r = resetPart(s)
  return (
    sameBoard(r.board, s.board) &&
    r.snap.clearance === s.snap.clearance &&
    r.peg.count === s.peg.count &&
    r.peg.offset === s.peg.offset &&
    r.kit.boards === s.kit.boards &&
    r.kit.snaps === s.kit.snaps &&
    r.kit.peg === s.kit.peg
  )
}
