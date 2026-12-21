import { useThree } from "@react-three/fiber"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"

import { cellAt, cellsAlong, offCellsOf, paintCells, paintTint, uniformCellGrid } from "@/shared/ui/cellPaintGrid"
import { CellPaintLayer } from "@/shared/ui/CellPaintLayer"
import type { Controls } from "@/shared/ui/Viewport"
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

const tmpRaycaster = new THREE.Raycaster()
const tmpNdc = new THREE.Vector2()
const tmpPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
const tmpHit = new THREE.Vector3()
const tmpInv = new THREE.Matrix4()

export function BoardPaintOverlay({ board, shownBoard, baseMask, diag, interactive, onPaint, onPainting }: Props) {
  const get = useThree((s) => s.get)
  const cols = board.columns
  const rows = board.rows
  const z = boardThickness(board.variant) + Z_LIFT

  const grid = useMemo(() => uniformCellGrid(cols, rows, PITCH, z), [cols, rows, z])
  const meshMask = useMemo(
    () => (shownBoard && shownBoard.columns === cols && shownBoard.rows === rows ? occupiedMask(cols, rows, shownBoard.offCells) : baseMask),
    [shownBoard, cols, rows, baseMask]
  )

  const [hover, setHover] = useState<number | null>(null)
  const [draft, setDraft] = useState<{ mask: boolean[]; brush: boolean } | null>(null)
  const groupRef = useRef<THREE.Group>(null)
  const strokeRef = useRef<{
    pointerId: number
    brush: boolean
    last: [number, number]
    current: boolean[]
  } | null>(null)

  const latest = useRef({ baseMask, grid, onPaint })
  useEffect(() => {
    latest.current = { baseMask, grid, onPaint }
  })

  const targetMask = draft?.mask ?? baseMask
  const reference = draft || diag.pinches.length ? baseMask : meshMask
  const tint = useMemo(() => paintTint(targetMask, reference), [targetMask, reference])
  const showGrid = interactive || diag.active === 0 || diag.pinches.length > 0

  useLayoutEffect(() => {
    const dom = get().gl.domElement
    dom.dataset.paintDetached = String(diag.detached.length)
    dom.dataset.paintPinches = String(diag.pinches.length)
  }, [diag.detached.length, diag.pinches.length, get])

  useEffect(
    () => () => {
      const dom = get().gl.domElement
      delete dom.dataset.paintDetached
      delete dom.dataset.paintPinches
    },
    [get]
  )

  const pickPlane = useCallback(
    (clientX: number, clientY: number): [number, number] | null => {
      const { camera, gl } = get()
      const group = groupRef.current
      if (!group) return null
      const rect = gl.domElement.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return null
      tmpNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
      tmpRaycaster.setFromCamera(tmpNdc, camera)
      group.updateWorldMatrix(true, false)
      tmpInv.copy(group.matrixWorld).invert()
      tmpRaycaster.ray.applyMatrix4(tmpInv)
      tmpPlane.constant = -latest.current.grid.top
      if (!tmpRaycaster.ray.intersectPlane(tmpPlane, tmpHit)) return null
      return [tmpHit.x, tmpHit.y]
    },
    [get]
  )

  const finishStroke = useCallback(
    (commit: boolean) => {
      const st = strokeRef.current
      if (!st) return
      strokeRef.current = null
      const { controls, gl } = get()
      const orbit = controls as Controls | null
      if (orbit) orbit.enabled = true
      try {
        if (gl.domElement.hasPointerCapture?.(st.pointerId)) gl.domElement.releasePointerCapture(st.pointerId)
      } catch {
        // Released implicitly on pointerup.
      }
      gl.domElement.style.cursor = ""
      setDraft(null)
      onPainting(false)
      setHover(null)
      if (commit) latest.current.onPaint(offCellsOf(st.current, latest.current.grid.cellsX))
    },
    [get, onPainting]
  )

  // Capture phase so a cell hit takes the pointer before OrbitControls starts a drag.
  useEffect(() => {
    if (!interactive) return
    const dom = get().gl.domElement
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.target !== dom || strokeRef.current) return
      const hit = pickPlane(e.clientX, e.clientY)
      if (!hit) return
      const { baseMask: base, grid: g } = latest.current
      const idx = cellAt(g, hit[0], hit[1])
      if (idx === null) return
      const orbit = get().controls as Controls | null
      if (orbit) orbit.enabled = false
      const brush = !base[idx]
      const next = [...base]
      next[idx] = brush
      strokeRef.current = { pointerId: e.pointerId, brush, last: hit, current: next }
      try {
        dom.setPointerCapture(e.pointerId)
      } catch {
        // Window listeners still complete the stroke.
      }
      setHover(idx)
      setDraft({ mask: next, brush })
      onPainting(true)
      dom.style.cursor = "crosshair"
    }
    const onMove = (e: PointerEvent) => {
      const st = strokeRef.current
      if (!st && e.target !== dom) return
      const hit = pickPlane(e.clientX, e.clientY)
      const g = latest.current.grid
      const idx = hit ? cellAt(g, hit[0], hit[1]) : null
      if (!st) {
        setHover((prev) => (prev === idx ? prev : idx))
        if (e.target === dom) dom.style.cursor = idx !== null ? "pointer" : ""
        return
      }
      if (e.pointerId !== st.pointerId || !hit) return
      setHover((prev) => (prev === idx ? prev : idx))
      const cells = cellsAlong(g, st.last, hit)
      st.last = hit
      const next = paintCells(st.current, cells, st.brush)
      if (next) {
        st.current = next
        setDraft({ mask: next, brush: st.brush })
      }
    }
    const onLeave = () => {
      if (!strokeRef.current) {
        setHover(null)
        dom.style.cursor = ""
      }
    }
    const onUp = (e: PointerEvent) => {
      if (strokeRef.current?.pointerId !== e.pointerId) return
      onMove(e)
      finishStroke(true)
    }
    const onCancel = (e: PointerEvent) => {
      if (strokeRef.current?.pointerId === e.pointerId) finishStroke(false)
    }
    const cancel = () => finishStroke(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !strokeRef.current) return
      e.stopPropagation()
      cancel()
    }
    window.addEventListener("keydown", onKey, true)
    window.addEventListener("blur", cancel)
    dom.addEventListener("lostpointercapture", onCancel)
    dom.addEventListener("pointerdown", onDown, true)
    dom.addEventListener("pointerleave", onLeave)
    window.addEventListener("pointermove", onMove, true)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    return () => {
      window.removeEventListener("keydown", onKey, true)
      window.removeEventListener("blur", cancel)
      dom.removeEventListener("lostpointercapture", onCancel)
      dom.removeEventListener("pointerdown", onDown, true)
      dom.removeEventListener("pointerleave", onLeave)
      window.removeEventListener("pointermove", onMove, true)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      finishStroke(false)
      setHover(null)
      dom.style.cursor = ""
    }
  }, [interactive, get, pickPlane, finishStroke, onPainting])

  useEffect(() => {
    finishStroke(false)
  }, [baseMask, grid, finishStroke])

  const validHover = interactive && hover !== null && hover < targetMask.length ? hover : null
  const hoverState = useMemo(
    () =>
      validHover !== null
        ? { index: validHover, adds: draft !== null ? draft.brush : !baseMask[validHover], showFill: draft === null }
        : null,
    [validHover, draft, baseMask]
  )

  return (
    <group ref={groupRef}>
      <CellPaintLayer
        grid={grid}
        tint={tint}
        capacity={CAPACITY}
        showGrid={showGrid}
        showOff={showGrid}
        showRequestOn={shownBoard === null && diag.active > 0}
        detached={draft ? undefined : diag.detached}
        pinches={draft ? undefined : diag.pinches}
        hover={hoverState}
      />
    </group>
  )
}
