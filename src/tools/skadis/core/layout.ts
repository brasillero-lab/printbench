import { formatNumber } from "@/shared/format"
import type { Affine } from "@/shared/geometry/stl"
import { bedLabel, type BedArea } from "@/shared/bed/bedArea"
import { SET_GAP, TEST_CLEARANCES, TEST_WIDTHS } from "./conventions"
import { printSize } from "./placement"
import type { Accessory, FitSettings, TestSeries } from "./params"

const mm = (v: number) => formatNumber(v, 1)
export const sizeLabel = (x: number, y: number) => `${mm(x)} × ${mm(y)} mm`

/** Allows a 90° turn on the bed. */
export function fitsBed(x: number, y: number, bedArea: BedArea): boolean {
  return (x <= bedArea.bedWidth && y <= bedArea.bedDepth) || (y <= bedArea.bedWidth && x <= bedArea.bedDepth)
}

/** True when the part fits the bed only after a quarter turn about z. */
export function needsTurn(x: number, y: number, bedArea: BedArea): boolean {
  return !(x <= bedArea.bedWidth && y <= bedArea.bedDepth) && y <= bedArea.bedWidth && x <= bedArea.bedDepth
}

/** A quarter turn about z (x′ = −y, y′ = x). */
export const QUARTER_TURN: Affine = [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0]

/** The part's size on the bed (mm), turned when only that fits. */
export function bedSize(acc: Accessory, bedArea: BedArea): { size: [number, number]; turned: boolean } {
  const [x, y] = printSize(acc)
  const turned = needsTurn(x, y, bedArea)
  return { size: turned ? [y, x] : [x, y], turned }
}

const PART_NAMES: Record<Accessory["kind"], string> = {
  hook: "O gancho, deitado de lado,",
  test: "O corpo de prova, deitado de lado,",
  cup: "O pote, em pé,",
  shelf: "A prateleira, em pé,",
}

export function bedIssue(acc: Accessory, bedArea: BedArea): string | null {
  const [x, y] = printSize(acc)
  if (fitsBed(x, y, bedArea)) return null
  return `${PART_NAMES[acc.kind]} ocupa ${sizeLabel(x, y)} e não cabe na mesa de ${bedLabel(bedArea)}.`
}

/** The test pieces a series exports, one changed value each. */
export function seriesFits(fit: FitSettings, series: TestSeries): FitSettings[] {
  if (series === "width") return TEST_WIDTHS.map((tongueWidth) => ({ ...fit, tongueWidth }))
  if (series === "clearance") return TEST_CLEARANCES.map((clearance) => ({ ...fit, clearance }))
  return [fit]
}

export interface SetItem {
  fit: FitSettings
  /** Bed position (mm) of the piece's centre; the piece is built centred on the origin in print orientation. */
  at: [number, number]
}

export type SetLayout =
  | { ok: true; items: SetItem[]; size: [number, number] }
  | { ok: false; items: SetItem[]; size: [number, number]; message: string }

/** Side by side in one row (along x, or along y when only that fits), centred on the origin. Always lays out items even past the bed. */
export function planTestSet(fit: FitSettings, series: TestSeries, bedArea: BedArea): SetLayout {
  const fits = seriesFits(fit, series)
  const sizes = fits.map((f) => printSize({ kind: "test", fit: f }))
  const along = (k: 0 | 1) => sizes.reduce((sum, s) => sum + s[k], 0) + SET_GAP * (sizes.length - 1)
  const across = (k: 0 | 1) => Math.max(...sizes.map((s) => s[k]))
  const rowX: [number, number] = [along(0), across(1)]
  const rowY: [number, number] = [across(0), along(1)]
  const fitAxis: 0 | 1 | null =
    rowX[0] <= bedArea.bedWidth && rowX[1] <= bedArea.bedDepth ? 0 : rowY[0] <= bedArea.bedWidth && rowY[1] <= bedArea.bedDepth ? 1 : null
  const axis: 0 | 1 = fitAxis ?? 0
  const total = axis === 0 ? rowX : rowY
  let pen = -total[axis] / 2
  const items = fits.map((f, i): SetItem => {
    const centre = pen + sizes[i][axis] / 2
    pen += sizes[i][axis] + SET_GAP
    return { fit: f, at: axis === 0 ? [centre, 0] : [0, centre] }
  })
  if (fitAxis === null) {
    return {
      ok: false,
      items,
      size: total,
      message: `Os ${fits.length} corpos de prova lado a lado ocupam ${sizeLabel(...rowX)} e não cabem na mesa de ${bedLabel(bedArea)}. Exporte só esta variante.`,
    }
  }
  return { ok: true, items, size: total }
}
