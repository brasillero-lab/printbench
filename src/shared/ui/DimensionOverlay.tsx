import { Html } from "@react-three/drei"
import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"

import { formatMm } from "@/shared/format"
import type { DimensionStyle } from "@/shared/preferences/preferences"
import { OverlayLine } from "./OverlayLine"

type V3 = [number, number, number]
export type DimAxis = "x" | "y" | "z"

/** Geometry coordinates (Z up). */
export interface Bounds3 {
  min: V3
  max: V3
}

const NO_RAYCAST = () => null

function dot3(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross3(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function norm3(v: V3): V3 | null {
  const len = Math.hypot(v[0], v[1], v[2])
  return len > 1e-6 ? [v[0] / len, v[1] / len, v[2] / len] : null
}

export function dimensionLineOffset(bounds: Bounds3): number {
  const spanXY = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1])
  return Math.max(6, 0.08 * spanXY)
}

export function dimensionLabelHeight(bounds: Bounds3): number {
  const spanAll = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2])
  return Math.max(3.2, Math.min(9.5, spanAll * 0.056))
}

/** Extra Y clearance so the floor "FRENTE" marker steps cleanly below the X dimension line + label. */
export function dimensionFrontClearance(bounds: Bounds3): number {
  return dimensionLineOffset(bounds) + dimensionLabelHeight(bounds) * 0.65 + 2
}

/** Position for an unsplit inline label: offset outward past the line and its ticks by half its own extent plus margin. */
export function computeUnsplitLabelPosition(
  axis: DimAxis,
  mid: V3,
  outDir: V3,
  labelWidth: number,
  labelHeight: number,
  tickLen: number
): V3 {
  const halfExtent = axis === "z" ? labelWidth / 2 : labelHeight / 2
  const dist = tickLen + halfExtent + labelHeight * 0.3
  return [mid[0] + outDir[0] * dist, mid[1] + outDir[1] * dist, mid[2] + outDir[2] * dist]
}

/** Splits a dimension line symmetrically around its midpoint when the gap leaves clear end stubs. */
export function computeSplitLine(from: V3, to: V3, gap: number): [V3, V3][] {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const dz = to[2] - from[2]
  const len = Math.hypot(dx, dy, dz)
  if (!(gap > 0) || len <= gap * 1.18) return [[from, to]]
  const half = gap / 2
  const t0 = (len / 2 - half) / len
  const t1 = (len / 2 + half) / len
  const at = (t: number): V3 => [from[0] + dx * t, from[1] + dy * t, from[2] + dz * t]
  return [
    [from, at(t0)],
    [at(t1), to],
  ]
}

export interface LabelBasis {
  right: V3
  up: V3
  normal: V3
}

/**
 * Right-handed orthonormal basis for an inline 3D dimension label in geometry space (Z up).
 * X and Y labels stay aligned along their dimension line and tilt around it toward the camera;
 * Z labels sit upright and horizontal in the gap of the vertical height line.
 */
export function computeLabelBasis(axis: DimAxis, center: V3, camPos: V3, camRight: V3, camUp: V3): LabelBasis {
  const toCam = norm3([camPos[0] - center[0], camPos[1] - center[1], camPos[2] - center[2]]) ?? ([0, -0.707, 0.707] as V3)

  if (axis === "z") {
    const zDir: V3 = dot3([0, 0, 1], camUp) >= 0 ? [0, 0, 1] : [0, 0, -1]
    const nProj: V3 = [toCam[0] - dot3(toCam, zDir) * zDir[0], toCam[1] - dot3(toCam, zDir) * zDir[1], toCam[2] - dot3(toCam, zDir) * zDir[2]]
    const normal = norm3(nProj) ?? ([0, -1, 0] as V3)
    const right = norm3(cross3(zDir, normal)) ?? ([1, 0, 0] as V3)
    const up = norm3(cross3(normal, right)) ?? zDir
    return { right, up, normal }
  }

  const base: V3 = axis === "x" ? [1, 0, 0] : [0, 1, 0]
  const rDot = dot3(base, camRight)
  const flip = Math.abs(rDot) > 1e-4 ? rDot < 0 : dot3(base, camUp) < 0
  const right: V3 = flip ? [-base[0], -base[1], -base[2]] : base
  const nProj: V3 = [toCam[0] - dot3(toCam, right) * right[0], toCam[1] - dot3(toCam, right) * right[1], toCam[2] - dot3(toCam, right) * right[2]]
  const normal = norm3(nProj) ?? ([0, 0, 1] as V3)
  const up = norm3(cross3(normal, right)) ?? ([0, 1, 0] as V3)
  return { right, up, normal }
}

interface LabelTexture {
  texture: THREE.CanvasTexture
  aspect: number
}

function createDimLabelTexture(text: string, dark: boolean): LabelTexture | null {
  if (typeof document === "undefined") return null
  const height = 84
  const font = "600 50px 'Inter Variable', ui-sans-serif, system-ui, -apple-system, sans-serif"
  const measureCanvas = document.createElement("canvas")
  const measureCtx = measureCanvas.getContext("2d")
  if (!measureCtx) return null
  measureCtx.font = font
  const textWidth = Math.ceil(measureCtx.measureText(text).width)
  const padX = 12
  const width = Math.max(48, textWidth + padX * 2)

  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) return null

  ctx.clearRect(0, 0, width, height)
  ctx.font = font
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.lineJoin = "round"
  ctx.lineWidth = 10
  ctx.strokeStyle = dark ? "rgba(16, 23, 27, 0.88)" : "rgba(244, 247, 247, 0.92)"
  ctx.strokeText(text, width / 2, height / 2 + 2)
  ctx.fillStyle = dark ? "#f1f6f6" : "#162529"
  ctx.fillText(text, width / 2, height / 2 + 2)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return { texture, aspect: width / height }
}

const tmpCamPos = new THREE.Vector3()
const tmpCamRight = new THREE.Vector3()
const tmpCamUp = new THREE.Vector3()
const tmpInvMat = new THREE.Matrix4()
const tmpBasisMat = new THREE.Matrix4()
const tmpRight = new THREE.Vector3()
const tmpUp = new THREE.Vector3()
const tmpNormal = new THREE.Vector3()

function useDimLabelTexture(label: string, dark: boolean, enabled: boolean): LabelTexture | null {
  const invalidate = useThree((s) => s.invalidate)
  const [fontVersion, setFontVersion] = useState(0)

  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined
    if (!enabled || !fonts || fonts.check("600 50px 'Inter Variable'")) return
    let active = true
    void fonts.ready.then(() => {
      if (active) setFontVersion((v) => v + 1)
    })
    return () => {
      active = false
    }
  }, [enabled])

  const asset = useMemo(() => {
    void fontVersion
    return enabled ? createDimLabelTexture(label, dark) : null
  }, [label, dark, enabled, fontVersion])

  useEffect(() => {
    if (!asset) return
    invalidate()
    return () => {
      asset.texture.dispose()
    }
  }, [asset, invalidate])

  return asset
}

function InlineDimLabel({
  axis,
  position,
  asset,
  height,
}: {
  axis: DimAxis
  position: V3
  asset: LabelTexture
  height: number
}) {
  const meshRef = useRef<THREE.Mesh>(null)

  useFrame(({ camera }) => {
    const mesh = meshRef.current
    const parent = mesh?.parent
    if (!mesh || !parent) return
    parent.updateWorldMatrix(true, false)
    tmpInvMat.copy(parent.matrixWorld).invert()
    tmpCamPos.copy(camera.position).applyMatrix4(tmpInvMat)
    tmpCamRight.set(1, 0, 0).applyQuaternion(camera.quaternion).transformDirection(tmpInvMat)
    tmpCamUp.set(0, 1, 0).applyQuaternion(camera.quaternion).transformDirection(tmpInvMat)
    const basis = computeLabelBasis(
      axis,
      position,
      [tmpCamPos.x, tmpCamPos.y, tmpCamPos.z],
      [tmpCamRight.x, tmpCamRight.y, tmpCamRight.z],
      [tmpCamUp.x, tmpCamUp.y, tmpCamUp.z]
    )
    tmpRight.set(...basis.right)
    tmpUp.set(...basis.up)
    tmpNormal.set(...basis.normal)
    tmpBasisMat.makeBasis(tmpRight, tmpUp, tmpNormal)
    mesh.quaternion.setFromRotationMatrix(tmpBasisMat)
  })

  const width = height * asset.aspect
  return (
    <mesh ref={meshRef} position={position} renderOrder={4} raycast={NO_RAYCAST}>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial map={asset.texture} transparent depthTest depthWrite={false} toneMapped={false} />
    </mesh>
  )
}

function Dim({
  axis,
  color,
  from,
  to,
  tickDir,
  outDir,
  label,
  floatingAt,
  style,
  labelHeight,
  dark,
}: {
  axis: DimAxis
  color: string
  from: V3
  to: V3
  tickDir: V3
  outDir: V3
  label: string
  floatingAt: V3
  style: DimensionStyle
  labelHeight: number
  dark: boolean
}) {
  const asset = useDimLabelTexture(label, dark, style === "line")
  const tick = (p: V3): V3[] => [
    [p[0] - tickDir[0], p[1] - tickDir[1], p[2] - tickDir[2]],
    [p[0] + tickDir[0], p[1] + tickDir[1], p[2] + tickDir[2]],
  ]
  const mid: V3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
  const tickLen = Math.hypot(tickDir[0], tickDir[1], tickDir[2])
  const labelWidth = asset ? labelHeight * asset.aspect : labelHeight * Math.max(1.8, label.length * 0.42 + 0.65)
  const gap = style === "line" && asset ? (axis === "z" ? labelHeight * 1.05 : labelWidth + labelHeight * 0.14) : 0
  const segments = computeSplitLine(from, to, gap)
  const split = segments.length > 1
  const inlinePos: V3 = split ? mid : computeUnsplitLabelPosition(axis, mid, outDir, labelWidth, labelHeight, tickLen)

  return (
    <>
      {segments.map((seg, i) => (
        <OverlayLine key={i} points={seg} color={color} lineWidth={1.5} depthTest renderOrder={3} />
      ))}
      <OverlayLine points={tick(from)} color={color} lineWidth={1.5} depthTest renderOrder={3} />
      <OverlayLine points={tick(to)} color={color} lineWidth={1.5} depthTest renderOrder={3} />
      {style === "line" ? (
        asset && <InlineDimLabel axis={axis} position={inlinePos} asset={asset} height={labelHeight} />
      ) : (
        <Html position={floatingAt} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <div className="rounded-md border bg-card px-2 text-xs leading-6 font-medium whitespace-nowrap text-foreground tabular-nums shadow">
            {label}
          </div>
        </Html>
      )}
    </>
  )
}

export function DimensionOverlay({
  bounds,
  color,
  style = "line",
  dark = true,
}: {
  bounds: Bounds3
  color: string
  style?: DimensionStyle
  dark?: boolean
}) {
  const [x0, y0, z0] = bounds.min
  const [x1, y1, z1] = bounds.max
  const off = dimensionLineOffset(bounds)
  const t = off / 4
  const yf = y0 - off
  const xr = x1 + off
  const labelHeight = dimensionLabelHeight(bounds)
  return (
    <group>
      <Dim
        axis="x"
        color={color}
        from={[x0, yf, z0]}
        to={[x1, yf, z0]}
        tickDir={[0, t, 0]}
        outDir={[0, -1, 0]}
        label={formatMm(x1 - x0, 1)}
        floatingAt={[(x0 + x1) / 2, yf - t, z0]}
        style={style}
        labelHeight={labelHeight}
        dark={dark}
      />
      <Dim
        axis="y"
        color={color}
        from={[xr, y0, z0]}
        to={[xr, y1, z0]}
        tickDir={[t, 0, 0]}
        outDir={[1, 0, 0]}
        label={formatMm(y1 - y0, 1)}
        floatingAt={[xr + t, (y0 + y1) / 2, z0]}
        style={style}
        labelHeight={labelHeight}
        dark={dark}
      />
      <Dim
        axis="z"
        color={color}
        from={[xr, y1, z0]}
        to={[xr, y1, z1]}
        tickDir={[t, 0, 0]}
        outDir={[1, 0, 0]}
        label={formatMm(z1 - z0, 1)}
        floatingAt={[xr + t, y1, (z0 + z1) / 2]}
        style={style}
        labelHeight={labelHeight}
        dark={dark}
      />
    </group>
  )
}
