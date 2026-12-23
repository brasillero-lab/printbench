import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Html } from "@react-three/drei"
import { useThree } from "@react-three/fiber"
import { useTranslations } from "next-intl"
import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import * as THREE from "three"

import { useTheme } from "@/components/theme-provider"
import { cellCrossPoints, cellFramePoints, cellRect, gridSegments, islandMarkers, paintSigns, pinchMarkerPoints, withoutLoose, type CellGrid, type PaintTint } from "./cellPaintGrid"
import { OverlayLine } from "./OverlayLine"
import { NO_RAYCAST } from "./Viewport"

export interface CellPaintHover {
  index: number
  adds: boolean
  showFill: boolean
}

export interface CellPaintLayerProps {
  grid: CellGrid
  tint: PaintTint
  capacity: number
  showGrid?: boolean
  showOff?: boolean
  showRequestOn?: boolean
  detached?: readonly number[]
  pinches?: readonly [number, number][]
  hover?: CellPaintHover | null
}

const TILE_GAP = 1.6

const PALETTE = {
  light: {
    grid: "#334155",
    gridOpacity: 0.5,
    requestLine: "#0284c7",
    requestFill: new THREE.Color("#0284c7"),
    offFill: new THREE.Color("#475569"),
    offOpacity: 0.24,
    offCross: "#475569",
    removeFill: new THREE.Color("#4f46e5"),
    removeLine: "#312e81",
    addFill: new THREE.Color("#059669"),
    addLine: "#065f46",
    detachedFill: new THREE.Color("#dc2626"),
    detachedLine: "#991b1b",
    pinchLine: "#dc2626",
    hoverRemoveLine: "#3730a3",
    hoverAddLine: "#047857",
  },
  dark: {
    grid: "#94a3b8",
    gridOpacity: 0.55,
    requestLine: "#38bdf8",
    requestFill: new THREE.Color("#38bdf8"),
    offFill: new THREE.Color("#94a3b8"),
    offOpacity: 0.24,
    offCross: "#cbd5e1",
    removeFill: new THREE.Color("#818cf8"),
    removeLine: "#c7d2fe",
    addFill: new THREE.Color("#34d399"),
    addLine: "#059669",
    detachedFill: new THREE.Color("#ef4444"),
    detachedLine: "#b91c1c",
    pinchLine: "#ff2d55",
    hoverRemoveLine: "#c7d2fe",
    hoverAddLine: "#10b981",
  },
} as const

const tmpMatrix = new THREE.Matrix4()
const tmpPos = new THREE.Vector3()
const tmpScale = new THREE.Vector3()
const IDENTITY = new THREE.Quaternion()
const EMPTY_NUMS: readonly number[] = []
const EMPTY_PINCHES: readonly [number, number][] = []

function PaintAlert({ position, label }: { position: [number, number, number]; label: string }) {
  return (
    <Html position={position} center zIndexRange={[22, 0]} style={{ pointerEvents: "none" }}>
      <span role="img" aria-label={label} data-paint-alert="" className="flex size-7 items-center justify-center rounded-full border-2 border-destructive bg-card text-destructive shadow-md">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={2.5} className="size-4.5" />
      </span>
    </Html>
  )
}

export function CellPaintLayer({
  grid,
  tint,
  capacity,
  showGrid = false,
  showOff = true,
  showRequestOn = false,
  detached = EMPTY_NUMS,
  pinches = EMPTY_PINCHES,
  hover = null,
}: CellPaintLayerProps) {
  const t = useTranslations("shared.paint")
  const { resolvedTheme } = useTheme()
  const palette = resolvedTheme === "dark" ? PALETTE.dark : PALETTE.light
  const invalidate = useThree((s) => s.invalidate)
  // An Html mounted before the canvas connects its events loses its content when they do, as on a reload.
  const connected = useThree((s) => !!s.events.connected)
  const z = grid.top

  const offRef = useRef<THREE.InstancedMesh>(null)
  const diffRef = useRef<THREE.InstancedMesh>(null)
  const hoverRef = useRef<THREE.Mesh>(null)

  const unitPlane = useMemo(() => new THREE.PlaneGeometry(1, 1), [])
  useEffect(() => () => unitPlane.dispose(), [unitPlane])

  const diff = useMemo(() => withoutLoose(tint, detached), [tint, detached])

  const islands = useMemo(() => islandMarkers(grid, detached), [grid, detached])
  const signs = useMemo(() => paintSigns(grid, diff, z + 0.07), [grid, diff, z])
  const gridLines = useMemo(() => (showGrid ? gridSegments(grid, z) : []), [showGrid, grid, z])
  const offCrosses = useMemo(() => (showOff ? cellCrossPoints(grid, tint.off, z + 0.02) : []), [showOff, grid, tint.off, z])
  const removeFrames = useMemo(() => cellFramePoints(grid, diff.remove, z + 0.04, TILE_GAP / 2), [grid, diff.remove, z])
  const addFrames = useMemo(() => cellFramePoints(grid, diff.add, z + 0.04, TILE_GAP / 2), [grid, diff.add, z])
  const detachedFrames = useMemo(() => cellFramePoints(grid, detached, z + 0.05, TILE_GAP / 2), [grid, detached, z])
  const pinchLines = useMemo(() => pinchMarkerPoints(grid, pinches, z + 0.08), [grid, pinches, z])
  const hoverFrames = useMemo(
    () => (hover ? cellFramePoints(grid, [hover.index], z + 0.06, TILE_GAP / 2) : []),
    [grid, hover, z]
  )

  // Mounted for the overlay's lifetime: only instances change, never the shader program.
  useLayoutEffect(() => {
    const put = (mesh: THREE.InstancedMesh, n: number, idx: number, zAt: number, color?: THREE.Color) => {
      const [x0, y0, x1, y1] = cellRect(grid, idx)
      tmpPos.set((x0 + x1) / 2, (y0 + y1) / 2, zAt)
      tmpScale.set(Math.max(0.5, x1 - x0 - TILE_GAP), Math.max(0.5, y1 - y0 - TILE_GAP), 1)
      mesh.setMatrixAt(n, tmpMatrix.compose(tmpPos, IDENTITY, tmpScale))
      if (color) mesh.setColorAt(n, color)
    }

    const offMesh = offRef.current
    if (offMesh) {
      if (!offMesh.instanceColor || offMesh.instanceColor.count < capacity) {
        offMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
      }
      let n = 0
      if (showOff) {
        for (const idx of tint.off) {
          if (n >= capacity) break
          put(offMesh, n++, idx, z + 0.01, palette.offFill)
        }
      }
      offMesh.count = n
      offMesh.instanceMatrix.needsUpdate = true
      offMesh.instanceColor.needsUpdate = true
    }

    const diffMesh = diffRef.current
    if (diffMesh) {
      if (!diffMesh.instanceColor || diffMesh.instanceColor.count < capacity) {
        diffMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
      }
      let n = 0
      if (showRequestOn) {
        const skip = new Set(detached)
        for (const idx of tint.on) {
          if (n >= capacity || skip.has(idx)) continue
          put(diffMesh, n++, idx, z + 0.01, palette.requestFill)
        }
      }
      for (const idx of diff.remove) {
        if (n >= capacity) break
        put(diffMesh, n++, idx, z + 0.03, palette.removeFill)
      }
      for (const idx of diff.add) {
        if (n >= capacity) break
        put(diffMesh, n++, idx, z + 0.03, palette.addFill)
      }
      for (const idx of detached) {
        if (n >= capacity) break
        put(diffMesh, n++, idx, z + 0.03, palette.detachedFill)
      }
      diffMesh.count = n
      diffMesh.instanceMatrix.needsUpdate = true
      diffMesh.instanceColor.needsUpdate = true
    }

    invalidate()
  }, [grid, tint, diff, detached, capacity, showOff, showRequestOn, z, palette, invalidate])

  useEffect(() => {
    const mesh = hoverRef.current
    if (!mesh) return
    if (!hover || !hover.showFill) {
      mesh.visible = false
    } else {
      const [x0, y0, x1, y1] = cellRect(grid, hover.index)
      mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, z + 0.05)
      mesh.scale.set(Math.max(0.5, x1 - x0 - TILE_GAP), Math.max(0.5, y1 - y0 - TILE_GAP), 1)
      ;(mesh.material as THREE.MeshBasicMaterial).color.copy(hover.adds ? palette.addFill : palette.removeFill)
      mesh.visible = true
    }
    invalidate()
  }, [hover, grid, z, palette, invalidate])

  return (
    <>
      {gridLines.length > 0 && (
        <>
          {resolvedTheme === "dark" && !showRequestOn && (
            <OverlayLine points={gridLines} segments color="#0f172a" transparent opacity={0.45} lineWidth={2.25} depthTest={false} renderOrder={9} />
          )}
          <OverlayLine
            points={gridLines}
            segments
            color={showRequestOn ? palette.requestLine : palette.grid}
            opacity={showRequestOn ? 1 : palette.gridOpacity}
            lineWidth={showRequestOn ? 1.5 : 1.25}
            depthTest={false}
            renderOrder={10}
          />
        </>
      )}
      <instancedMesh ref={offRef} args={[unitPlane, undefined, capacity]} count={0} frustumCulled={false} renderOrder={11} raycast={NO_RAYCAST}>
        <meshBasicMaterial transparent opacity={palette.offOpacity} depthTest={false} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </instancedMesh>
      {offCrosses.length > 0 && (
        <OverlayLine points={offCrosses} segments color={palette.offCross} transparent opacity={0.7} lineWidth={1.5} depthTest={false} renderOrder={11} />
      )}
      <instancedMesh ref={diffRef} args={[unitPlane, undefined, capacity]} count={0} frustumCulled={false} renderOrder={12} raycast={NO_RAYCAST}>
        <meshBasicMaterial transparent opacity={0.54} depthTest={false} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </instancedMesh>
      {removeFrames.length > 0 && (
        <OverlayLine points={removeFrames} segments color={palette.removeLine} lineWidth={2} depthTest={false} renderOrder={13} />
      )}
      {addFrames.length > 0 && <OverlayLine points={addFrames} segments color={palette.addLine} lineWidth={2} depthTest={false} renderOrder={13} />}
      {detachedFrames.length > 0 && (
        <OverlayLine points={detachedFrames} segments color={palette.detachedLine} lineWidth={2.5} depthTest={false} renderOrder={13} />
      )}
      {signs.length > 0 && (
        <>
          <OverlayLine points={signs} segments color="#172033" lineWidth={6} depthTest={false} renderOrder={14} />
          <OverlayLine points={signs} segments color="#ffffff" lineWidth={3} depthTest={false} renderOrder={15} />
        </>
      )}
      {connected && islands.map((position) => (
        <PaintAlert key={position.join(",")} position={position} label={t("detached")} />
      ))}
      {connected && pinches.map(([x, y]) => (
        <PaintAlert key={`pinch-${x}-${y}`} position={[grid.xs[x], grid.ys[y], z]} label={t("pinch")} />
      ))}
      {pinchLines.length > 0 && (
        <>
          <OverlayLine points={pinchLines} segments color="#0f172a" lineWidth={5.5} depthTest={false} renderOrder={15} />
          <OverlayLine points={pinchLines} segments color={palette.pinchLine} lineWidth={2.5} depthTest={false} renderOrder={16} />
        </>
      )}
      <mesh ref={hoverRef} geometry={unitPlane} visible={false} renderOrder={12} raycast={NO_RAYCAST}>
        <meshBasicMaterial color={palette.removeFill} transparent opacity={0.38} depthTest={false} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      {hoverFrames.length > 0 && (
        <OverlayLine
          points={hoverFrames}
          segments
          color={hover?.adds ? palette.hoverAddLine : palette.hoverRemoveLine}
          lineWidth={2.5}
          depthTest={false}
          renderOrder={14}
        />
      )}
    </>
  )
}
