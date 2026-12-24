import { GizmoHelper, GizmoViewport, Grid, OrbitControls } from "@react-three/drei"
import { Canvas, useFrame, useThree } from "@react-three/fiber"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import * as THREE from "three"

import { useIsMobile } from "@/hooks/use-mobile"
import { useTheme } from "@/components/theme-provider"
import { useWorkbenchPreferences } from "@/shared/preferences/usePreferences"
import { DimensionOverlay, dimensionFrontClearance, type Bounds3 } from "./DimensionOverlay"
import {
  GEOMETRY_ROTATION,
  SectionContext,
  capLayout,
  objectBounds,
  sectionCrosses,
  worldPlane,
  worldToDisplay,
  type SectionPlane,
  type Vec3,
} from "./sectionPlane"
import type { MeshData } from "@/shared/geometry/stl"
import type { PreviewTimer } from "@/shared/timing/previewTimer"

export type CameraView = "orbit" | "top" | "bottom"

export interface Controls {
  target: THREE.Vector3
  enabled: boolean
  update: () => void
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

export interface ViewPart {
  mesh: MeshData
  color: string
  opacity?: number
  surface?: THREE.Material["onBeforeCompile"]
  offset?: [number, number, number]
}

export function partsBounds(parts: readonly ViewPart[]): Bounds3 | null {
  if (!parts.length) return null
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const { mesh, offset = [0, 0, 0] } of parts) {
    const p = mesh.positions
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = p[i + k] + offset[k]
        if (v < min[k]) min[k] = v
        if (v > max[k]) max[k] = v
      }
    }
  }
  return { min, max }
}

// Shared, so materials keep their shader program while the section is off.
const NO_CLIP: THREE.Plane[] = []
// Explicit origin so R3F resets mesh.position when an offset transitions back to undefined (e.g. closing drawers).
const ZERO_OFFSET: [number, number, number] = [0, 0, 0]
export function partPosition(offset?: [number, number, number]): [number, number, number] {
  return offset ?? ZERO_OFFSET
}
// Parts, then caps (they need the parts' depth), all before the overlays (renderOrder 0–21, some without depth test).
export const PART_ORDER = -2_000_000
export const CAP_ORDER = -1_000_000

const SECTION_TINT = "#d94f6e"

export function capColor(color: string): string {
  return `#${new THREE.Color(color).lerp(new THREE.Color(SECTION_TINT), 0.65).getHexString()}`
}

function Part({
  mesh,
  geometry,
  color,
  opacity = 1,
  surface,
  offset,
  section,
  clip,
  order,
}: ViewPart & { geometry: THREE.BufferGeometry; section: SectionPlane | null; clip: THREE.Plane[]; order: number }) {
  const sectionOn = section !== null
  const bounds = useMemo(() => (sectionOn ? objectBounds(mesh.positions, offset) : null), [mesh, offset, sectionOn])

  const pos = partPosition(offset)

  return (
    <>
      <mesh geometry={geometry} position={pos} renderOrder={opacity < 1 ? 1 : PART_ORDER}>
        <meshStandardMaterial
          key={`${opacity < 1}-${!!surface}`}
          {...(surface && { onBeforeCompile: surface })}
          color={color}
          opacity={opacity}
          transparent={opacity < 1}
          depthWrite={opacity === 1}
          roughness={0.55}
          metalness={0.05}
          clippingPlanes={clip}
          flatShading
        />
      </mesh>
      {/* Kept mounted while the section is on: unmounting disposes the last user of its shader programs and three recompiles them. */}
      {section && bounds && (
        <SectionCap visible={sectionCrosses(section, bounds)} geometry={geometry} offset={pos} bounds={bounds} section={section} clip={clip} color={color} order={order} />
      )}
    </>
  )
}

const clearStencil = (renderer: THREE.WebGLRenderer) => renderer.clearStencil()

/**
 * Three.js stencil capping for one object. The stencil is cleared after each cap, so touching objects never share
 * a count.
 */
function SectionCap({
  visible,
  geometry,
  offset,
  bounds,
  section,
  clip,
  color,
  order,
}: {
  visible: boolean
  geometry: THREE.BufferGeometry
  offset?: [number, number, number]
  bounds: Bounds3
  section: SectionPlane
  clip: THREE.Plane[]
  color: string
  order: number
}) {
  const layout = capLayout(section, bounds)
  const pass = {
    depthWrite: false,
    depthTest: false,
    colorWrite: false,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    clippingPlanes: clip,
  }
  const pos = partPosition(offset)
  return (
    <group visible={visible}>
      <mesh geometry={geometry} position={pos} renderOrder={CAP_ORDER + 2 * order} raycast={NO_RAYCAST}>
        <meshBasicMaterial
          {...pass}
          side={THREE.BackSide}
          stencilFail={THREE.IncrementWrapStencilOp}
          stencilZFail={THREE.IncrementWrapStencilOp}
          stencilZPass={THREE.IncrementWrapStencilOp}
        />
      </mesh>
      <mesh geometry={geometry} position={pos} renderOrder={CAP_ORDER + 2 * order} raycast={NO_RAYCAST}>
        <meshBasicMaterial
          {...pass}
          side={THREE.FrontSide}
          stencilFail={THREE.DecrementWrapStencilOp}
          stencilZFail={THREE.DecrementWrapStencilOp}
          stencilZPass={THREE.DecrementWrapStencilOp}
        />
      </mesh>
      <mesh
        position={layout.position}
        quaternion={layout.quaternion}
        renderOrder={CAP_ORDER + 2 * order + 1}
        raycast={NO_RAYCAST}
        // A culled quad would skip onAfterRender, leaving its stencil count for the next object.
        frustumCulled={false}
        onAfterRender={clearStencil}
      >
        <planeGeometry args={layout.size} />
        <meshBasicMaterial
          color={capColor(color)}
          side={THREE.FrontSide}
          stencilWrite
          stencilRef={0}
          stencilFunc={THREE.NotEqualStencilFunc}
          stencilFail={THREE.ReplaceStencilOp}
          stencilZFail={THREE.ReplaceStencilOp}
          stencilZPass={THREE.ReplaceStencilOp}
        />
      </mesh>
    </group>
  )
}

/**
 * Walks the subtree only when the planes change or a child is added (`childadded`). A material replaced in place on
 * a watched mesh fires no event and stays unclipped until the next walk.
 */
export class SubtreeClipping {
  private applied: THREE.Plane[] | null = null
  private dirty = true
  private readonly watched = new WeakSet<THREE.Object3D>()
  private readonly markDirty = () => {
    this.dirty = true
  }
  private readonly onRemoved = (e: { child: THREE.Object3D | null }) => {
    if (e.child) this.unwatch(e.child)
  }
  walks = 0

  update(root: THREE.Object3D, clip: THREE.Plane[]): void {
    if (!this.dirty && this.applied === clip) return
    this.dirty = false
    this.applied = clip
    this.walks++
    root.traverse((obj) => {
      if (!this.watched.has(obj)) {
        this.watched.add(obj)
        obj.addEventListener("childadded", this.markDirty)
        obj.addEventListener("childremoved", this.onRemoved)
      }
      const material = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
      if (!material) return
      if (Array.isArray(material)) {
        for (const m of material) if (m.clippingPlanes !== clip) m.clippingPlanes = clip
      } else if (material.clippingPlanes !== clip) material.clippingPlanes = clip
    })
  }

  unwatch(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!this.watched.delete(obj)) return
      obj.removeEventListener("childadded", this.markDirty)
      obj.removeEventListener("childremoved", this.onRemoved)
    })
  }

  dispose(root: THREE.Object3D): void {
    this.unwatch(root)
    this.applied = null
    this.dirty = true
  }
}

// Html labels and popovers are DOM and are not clipped here; the overlays gate them themselves.
function ClipScope({ clip, children }: { clip: THREE.Plane[]; children?: ReactNode }) {
  const group = useRef<THREE.Group>(null)
  const [clipping] = useState(() => new SubtreeClipping())
  useFrame(() => {
    if (group.current) clipping.update(group.current, clip)
  })
  useEffect(() => {
    const root = group.current
    return () => {
      if (root) clipping.dispose(root)
    }
  }, [clipping])
  return <group ref={group}>{children}</group>
}

function CameraProbe({ probeRef }: { probeRef: RefObject<(() => Vec3) | null> }) {
  const get = useThree((s) => s.get)
  useEffect(() => {
    probeRef.current = () => worldToDisplay(get().camera.position)
    return () => {
      probeRef.current = null
    }
  }, [get, probeRef])
  return null
}

function CameraRig({
  bounds,
  fitKey,
  fitOnEdit,
  view,
  viewRequest,
  compact,
  children,
}: {
  bounds: Bounds3 | null
  fitKey?: string
  fitOnEdit: boolean
  view: CameraView
  viewRequest: number
  compact: boolean
  children: ReactNode
}) {
  const get = useThree((s) => s.get)
  const hasControls = useThree((s) => s.controls !== null)
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  const lastFit = useRef<string | undefined>(undefined)
  const lastRequest = useRef(viewRequest)
  const lastSize = useRef<[number, number]>([0, 0])
  const autoMode = useRef<CameraView | null>(null)

  useEffect(() => {
    const controls = get().controls as Controls | null
    if (!controls?.addEventListener || !controls.removeEventListener) return
    // OrbitControls starts a gesture even for a click that never moves the camera.
    let interacting = false
    const onStart = () => { interacting = true }
    const onChange = () => {
      if (interacting) autoMode.current = null
    }
    const onEnd = () => { interacting = false }
    controls.addEventListener("start", onStart)
    controls.addEventListener("change", onChange)
    controls.addEventListener("end", onEnd)
    return () => {
      controls.removeEventListener?.("start", onStart)
      controls.removeEventListener?.("change", onChange)
      controls.removeEventListener?.("end", onEnd)
    }
  }, [get, hasControls])

  useEffect(() => {
    const state = get()
    const camera = state.camera as THREE.PerspectiveCamera
    const controls = state.controls as Controls | null
    if (!bounds || !controls) return
    const refit = fitKey !== lastFit.current
    const requested = viewRequest !== lastRequest.current
    const resized = width !== lastSize.current[0] || height !== lastSize.current[1]
    if (!refit && !requested && !((resized || fitOnEdit) && autoMode.current !== null)) return
    const mode: CameraView = requested ? view : refit ? "orbit" : autoMode.current!
    lastFit.current = fitKey
    lastRequest.current = viewRequest
    lastSize.current = [width, height]

    const aspect = width / Math.max(1, height)
    const pose = computeCameraPose(bounds, mode, camera.fov, aspect)
    camera.position.copy(pose.position)
    // Near/far scale with distance: a fixed near plane of 1 lets the z = 0 grid show through the bin floor.
    camera.near = pose.near
    camera.far = pose.far
    camera.updateProjectionMatrix()
    controls.target.copy(pose.target)
    controls.update()
    autoMode.current = mode
  }, [bounds, get, hasControls, fitKey, fitOnEdit, view, viewRequest, width, height])

  // An axis click starts a tween that can outlast the pointer gesture.
  const axisTarget = useCallback(() => {
    autoMode.current = null
    return (get().controls as Controls | null)?.target ?? new THREE.Vector3()
  }, [get])

  return (
    <GizmoHelper alignment="bottom-right" margin={compact ? [44, 54] : [64, 64]} onTarget={axisTarget}>
      {children}
    </GizmoHelper>
  )
}

// No shadow maps: the default shadow camera covers only ±5 units, and full-scene shadows show acne on the bin floor.
function Lights() {
  const head = useRef<THREE.DirectionalLight>(null)
  const aim = useRef<THREE.Object3D>(null)
  const offset = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ camera, controls }) => {
    const light = head.current
    const target = aim.current
    if (!light || !target) return
    const focus = (controls as unknown as Controls | null)?.target ?? new THREE.Vector3()
    offset.set(0.35, 0.45, 0).applyQuaternion(camera.quaternion)
    const dist = camera.position.distanceTo(focus)
    light.position.copy(camera.position).addScaledVector(offset, dist)
    target.position.copy(focus)
    light.target = target
  })
  return (
    <>
      <ambientLight intensity={0.4} />
      <hemisphereLight args={["#ffffff", "#a3aab4", 0.65]} />
      <directionalLight position={[80, 160, 60]} intensity={0.8} />
      <directionalLight ref={head} intensity={1.0} />
      <object3D ref={aim} />
    </>
  )
}

const FRONT_MARKER_ASPECT = 512 / 160
export const NO_RAYCAST = () => null

export interface FrontMarkerLayout {
  cx: number
  y: number
  z: number
  width: number
  height: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export function frontMarkerLayout(bounds: Bounds3, extraGap = 0): FrontMarkerLayout {
  const cx = (bounds.min[0] + bounds.max[0]) / 2
  const span = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1])
  const gap = Math.max(2.5, Math.min(7, span * 0.1)) + extraGap
  const width = Math.max(12, Math.min(44, span * 0.42))
  const height = width / FRONT_MARKER_ASPECT
  const maxY = bounds.min[1] - gap
  const minY = maxY - height
  return {
    cx,
    y: (minY + maxY) / 2,
    z: 0.05,
    width,
    height,
    minX: cx - width / 2,
    maxX: cx + width / 2,
    minY,
    maxY,
  }
}

export interface CameraPose {
  position: THREE.Vector3
  target: THREE.Vector3
  near: number
  far: number
}

export function computeCameraPose(bounds: Bounds3, mode: CameraView, fovDeg: number, aspect: number): CameraPose {
  // Geometry (x, y, z) maps to three (x, z, −y) under the group rotation.
  const c = bounds.min.map((v, i) => (v + bounds.max[i]) / 2)
  const target = new THREE.Vector3(c[0], c[2], -c[1])
  const half = bounds.max.map((v, i) => (v - bounds.min[i]) / 2)
  const vfov = (fovDeg * Math.PI) / 180
  const tanHalfV = Math.tan(vfov / 2)
  const tanHalfH = tanHalfV * aspect
  const marker = frontMarkerLayout(bounds)
  const position = new THREE.Vector3()
  if (mode === "top" || mode === "bottom") {
    const partDist = Math.max(half[1] / tanHalfV, half[0] / tanHalfH) * 1.25 + half[2]
    const markerDist =
      mode === "top"
        ? Math.max((c[1] - marker.minY) / tanHalfV, (marker.width / 2) / tanHalfH) * 1.15 - (c[2] - marker.z)
        : 0
    const dist = Math.max(partDist, markerDist)
    const sign = mode === "top" ? 1 : -1
    position.set(target.x, target.y + sign * dist, target.z + dist * 1e-4)
  } else {
    let radius = Math.hypot(half[0], half[1], half[2])
    for (const mx of [marker.minX, marker.maxX]) {
      for (const my of [marker.minY, marker.maxY]) {
        const corner = new THREE.Vector3(mx, marker.z, -my)
        radius = Math.max(radius, corner.distanceTo(target))
      }
    }
    const fit = Math.min(vfov, 2 * Math.atan(tanHalfH))
    const dist = (radius / Math.sin(fit / 2)) * 1.05
    const dir = new THREE.Vector3(0.55, 0.62, 0.72).normalize()
    position.copy(target).addScaledVector(dir, dist)
  }
  const distance = position.distanceTo(target)
  return { position, target, near: distance / 100, far: distance * 100 }
}

function createFrontMarkerTexture(dark: boolean, label: string): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = 512
  canvas.height = 160
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const chevronColor = dark ? "rgba(148, 163, 184, 0.85)" : "rgba(71, 85, 105, 0.85)"
  const textColor = dark ? "rgba(203, 213, 225, 0.9)" : "rgba(30, 41, 59, 0.9)"

  ctx.strokeStyle = chevronColor
  ctx.lineWidth = 10
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.beginPath()
  ctx.moveTo(222, 54)
  ctx.lineTo(256, 20)
  ctx.lineTo(290, 54)
  ctx.stroke()

  ctx.fillStyle = textColor
  ctx.font = "600 58px ui-sans-serif, system-ui, -apple-system, sans-serif"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "8px"
  ctx.fillText(label, 256, 114)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

function FrontFloorMarker({ bounds, dark = true, extraGap = 0 }: { bounds: Bounds3; dark?: boolean; extraGap?: number }) {
  const mesh = useRef<THREE.Mesh>(null)
  const t = useTranslations("shared.viewport")
  const label = t("front")
  const texture = useMemo(() => createFrontMarkerTexture(dark, label), [dark, label])
  useEffect(() => () => texture?.dispose(), [texture])
  useFrame(({ camera }) => {
    if (mesh.current) mesh.current.visible = camera.position.y > 0
  })
  if (!texture) return null
  const { cx, y, z, width, height } = frontMarkerLayout(bounds, extraGap)
  return (
    <mesh ref={mesh} position={[cx, y, z]} renderOrder={1} raycast={NO_RAYCAST}>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} toneMapped={false} />
    </mesh>
  )
}

/** The floor grid: scene reference, never part of the model. */
export const sceneColors = {
  dark: { floor: "#172127", cell: "#25343b", section: "#455860", dimension: "#e0eeee", ghost: "#596e79" },
  light: { floor: "#e9efef", cell: "#d9e3e4", section: "#bbcdd0", dimension: "#254658", ghost: "#879ba0" },
} as const

function GroundGrid({ sectionSize, cellSize, colors }: { sectionSize: number; cellSize: number; colors: { cell: string; section: string } }) {
  const grid = useRef<THREE.Mesh>(null)
  // drei's Grid leaves depthWrite enabled on its transparent shader, causing z-fighting against floor markers.
  useLayoutEffect(() => {
    const mat = grid.current?.material
    if (mat && !Array.isArray(mat)) mat.depthWrite = false
  }, [])
  useFrame(({ camera }) => {
    if (grid.current) grid.current.visible = camera.position.y > 0
  })
  return (
    <Grid
      ref={grid}
      // followCamera centres the ±901 mm quad on the camera's floor projection so panning never clips the fade edge.
      args={[2, 2]}
      renderOrder={-1}
      cellSize={cellSize}
      sectionSize={sectionSize}
      cellColor={colors.cell}
      sectionColor={colors.section}
      fadeDistance={900}
      infiniteGrid
      followCamera
    />
  )
}

// Geometry Z-up mapped into Three.js world axes (under GEOMETRY_ROTATION = [-PI/2, 0, 0]):
// world +X = geo +X (red), world +Y = geo +Z (blue), world +Z = geo -Y (green).
export const GIZMO_GEOMETRY_LABELS: [string, string, string] = ["X", "Z", "−Y"]
export const GIZMO_AXIS_COLORS: Record<"light" | "dark", [string, string, string]> = {
  light: ["#dc2626", "#2563eb", "#16a34a"],
  dark: ["#f87171", "#60a5fa", "#4ade80"],
}

const GL_OPTIONS = { stencil: true, localClippingEnabled: true }

const MARKER_GEOMETRY = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3))
const MARKER_MATERIAL = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, transparent: true })

function FrameReporter({ previewKey, timer }: { previewKey: object; timer: PreviewTimer }) {
  const pending = useRef<object | null>(null)
  const raf = useRef(0)
  useLayoutEffect(() => {
    timer.committed(previewKey)
    pending.current = previewKey
  }, [previewKey, timer])
  useFrame(() => {
    if (pending.current) timer.frameStart(pending.current)
  })
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  const onDrawn = useCallback(() => {
    const key = pending.current
    if (!key) return
    pending.current = null
    timer.drawn(key)
    raf.current = requestAnimationFrame(() => timer.presented(key))
  }, [timer])
  // Never culled and drawn last, so its callback marks the end of the whole scene's draw.
  return (
    <mesh
      geometry={MARKER_GEOMETRY}
      material={MARKER_MATERIAL}
      frustumCulled={false}
      renderOrder={Number.MAX_SAFE_INTEGER}
      raycast={NO_RAYCAST}
      dispose={null}
      onAfterRender={onDrawn}
    />
  )
}

function uniqueMeshes(parts: readonly ViewPart[]): MeshData[] {
  const seen = new Set<MeshData>()
  for (const { mesh } of parts) seen.add(mesh)
  return [...seen]
}

function sameMeshes(a: readonly MeshData[], b: readonly MeshData[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function createBufferGeometry(mesh: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3))
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
  return g
}

export function Viewport({
  parts,
  fitKey,
  fitOnEdit = false,
  view = "orbit",
  viewRequest = 0,
  showDimensions = false,
  dimensionParts,
  section = null,
  frame,
  cameraProbe,
  gridSectionSize = 50,
  gridCellSize = gridSectionSize / 5,
  previewKey = null,
  timer,
  children,
}: {
  parts: readonly ViewPart[]
  fitKey?: string
  /** Follow the displayed bounds in preset views until the user moves the camera. */
  fitOnEdit?: boolean
  view?: CameraView
  viewRequest?: number
  showDimensions?: boolean
  /** Limit measurements to the first parts when the rest are assembly aids. */
  dimensionParts?: number
  section?: SectionPlane | null
  frame?: Bounds3 | null
  cameraProbe?: RefObject<(() => Vec3) | null>
  /** mm */
  gridSectionSize?: number
  /** mm */
  gridCellSize?: number
  /** A new object for each preview. */
  previewKey?: object | null
  timer?: PreviewTimer
  children?: ReactNode
}) {
  const { resolvedTheme } = useTheme()
  const { preferences } = useWorkbenchPreferences()
  const colors = sceneColors[resolvedTheme]
  const compact = useIsMobile()
  const bounds = useMemo(() => partsBounds(parts), [parts])
  const measured = useMemo(
    () => showDimensions && dimensionParts !== undefined ? partsBounds(parts.slice(0, dimensionParts)) : bounds,
    [showDimensions, dimensionParts, parts, bounds]
  )
  const clip = useMemo(() => (section ? [worldPlane(section)] : NO_CLIP), [section])
  // Preserve one BufferGeometry per MeshData identity across renders so offset-only updates (e.g. opening drawers)
  // upload zero buffers while identical copies still share a single GPU geometry.
  const [geoCache, setGeoCache] = useState<{
    meshes: readonly MeshData[]
    map: Map<MeshData, THREE.BufferGeometry>
  }>(() => {
    const meshes = uniqueMeshes(parts)
    const map = new Map<MeshData, THREE.BufferGeometry>()
    for (const m of meshes) map.set(m, createBufferGeometry(m))
    return { meshes, map }
  })
  const currentMeshes = uniqueMeshes(parts)
  let geometries = geoCache.map
  if (!sameMeshes(currentMeshes, geoCache.meshes)) {
    const nextMap = new Map<MeshData, THREE.BufferGeometry>()
    for (const m of currentMeshes) {
      nextMap.set(m, geoCache.map.get(m) ?? createBufferGeometry(m))
    }
    geometries = nextMap
    setGeoCache({ meshes: currentMeshes, map: nextMap })
  }
  const committedGeometries = useRef<Map<MeshData, THREE.BufferGeometry>>(new Map())
  useEffect(() => {
    const prev = committedGeometries.current
    for (const [mesh, g] of prev) {
      if (!geometries.has(mesh)) g.dispose()
    }
    committedGeometries.current = geometries
  }, [geometries])
  useEffect(
    () => () => {
      for (const g of committedGeometries.current.values()) g.dispose()
      committedGeometries.current = new Map()
    },
    []
  )
  return (
    <Canvas
      // On demand: a continuous loop keeps the main thread and GPU busy at 60 fps and slows the geometry worker.
      frameloop="demand"
      style={{ position: "absolute", inset: 0, height: "var(--scene-height, 100%)" }}
      camera={{ position: [120, 110, 140], fov: 35, near: 1, far: 5000 }}
      // Stencil (off by default since three r163) for the section cap, and per-material clipping.
      gl={GL_OPTIONS}
    >
      <color attach="background" args={[colors.floor]} />
      <Lights />
      {cameraProbe && <CameraProbe probeRef={cameraProbe} />}
      <group rotation={GEOMETRY_ROTATION}>
        {parts.map((part, i) => (
          <Part key={i} {...part} geometry={geometries.get(part.mesh)!} section={section} clip={clip} order={i} />
        ))}
        {bounds && (
          <FrontFloorMarker
            bounds={bounds}
            dark={resolvedTheme === "dark"}
            extraGap={showDimensions ? dimensionFrontClearance(bounds) : 0}
          />
        )}
        {showDimensions && measured && (
          <DimensionOverlay bounds={measured} color={colors.dimension} style={preferences.dimensionStyle} dark={resolvedTheme === "dark"} />
        )}
        <SectionContext.Provider value={section}>
          <ClipScope clip={clip}>{children}</ClipScope>
        </SectionContext.Provider>
      </group>
      <GroundGrid colors={colors} sectionSize={gridSectionSize} cellSize={gridCellSize} />
      <OrbitControls makeDefault />
      <CameraRig bounds={frame ?? bounds} fitKey={fitKey} fitOnEdit={fitOnEdit} view={view} viewRequest={viewRequest} compact={compact}>
        <group scale={compact ? 0.68 : 1}>
          <GizmoViewport
            axisColors={GIZMO_AXIS_COLORS[resolvedTheme]}
            labels={GIZMO_GEOMETRY_LABELS}
            font="600 16px ui-sans-serif, system-ui, sans-serif"
            labelColor={resolvedTheme === "dark" ? "#0f172a" : "#ffffff"}
            axisHeadScale={0.9}
          />
        </group>
      </CameraRig>
      {timer && previewKey && <FrameReporter previewKey={previewKey} timer={timer} />}
    </Canvas>
  )
}
