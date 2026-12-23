import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { useEffect, useMemo, useState, type RefObject } from "react"
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three"
import type { MeshData } from "@/shared/geometry/stl"
import {
  acceptClick,
  ClickGestureTracker,
  trackPointerTravel,
} from "@/shared/ui/clickGesture"
import { OverlayLine } from "@/shared/ui/OverlayLine"
import { NO_RAYCAST } from "@/shared/ui/Viewport"
import { roundedRectPoints } from "@/shared/geometry/shapes"
import { BIN_OUTER_RADIUS, binOuterSize, PITCH } from "../../core/spec"
import { address, center, HEIGHT, type Grid, type PlugType } from "../core/grid"
import { CHARGER_HEIGHT, collarHeight, seat } from "../core/plugs"
import type { PickMode } from "./selection"
import type { Examples } from "../worker/build"

function meshToGeometry(mesh: MeshData): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute("position", new BufferAttribute(mesh.positions, 3))
  g.setIndex(new BufferAttribute(mesh.indices, 1))
  return g
}

interface ExampleGeometries {
  body: BufferGeometry
  port: BufferGeometry
  plugs: Partial<
    Record<PlugType, { metal: BufferGeometry; collar?: BufferGeometry }>
  >
}

function Label({
  name,
  turn = 0,
  z,
  onBody = false,
  plane,
}: {
  name: string
  turn?: number
  z: number
  onBody?: boolean
  plane: PlaneGeometry
}) {
  const map = useMemo(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 128
    canvas.height = 64
    const ctx = canvas.getContext("2d")!
    ctx.fillStyle = "#fff"
    ctx.font = "600 46px system-ui"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(name, 64, 32)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    return texture
  }, [name])
  useEffect(() => () => map.dispose(), [map])
  // The unused corner depends on the diagonal of the recess.
  const orientation = turn % 2
  const x =
    orientation === 0
      ? 0
      : orientation === 1
        ? -14.6
        : orientation === 0.5
          ? -13
          : 13
  return (
    <mesh
      geometry={plane}
      position={onBody ? [0, 0, z] : [x, orientation === 1 ? 0 : 14.6, z]}
      raycast={NO_RAYCAST}
    >
      <meshBasicMaterial
        color={onBody ? "#293646" : "white"}
        map={map}
        transparent
        depthWrite={false}
      />
    </mesh>
  )
}

interface Selection {
  anchor: RefObject<HTMLDivElement | null>
  onMiss: () => void
  selected: readonly string[]
  pick: (name: string, mode: PickMode) => void
}

// Follows a bin's rounded outline, far enough inside for neighbouring lines to stay apart.
const FRAME_INSET = 1
const frame = (() => {
  const size = binOuterSize(1) - 2 * FRAME_INSET
  const ring = roundedRectPoints(size, size, BIN_OUTER_RADIUS - FRAME_INSET, {
    arcStepDeg: 10,
  }).map(([x, y]): [number, number, number] => [x, y, 0])
  return [...ring, ring[0]]
})()

export function Cells({
  grid,
  selected,
  pick,
  anchor,
  onMiss,
  examples,
  lift,
  interactive,
}: {
  grid: Grid
  examples?: Examples
  lift: number
  /** Off while another overlay takes the clicks. */
  interactive: boolean
} & Selection) {
  const [tracker] = useState(() => new ClickGestureTracker())
  useEffect(() => trackPointerTravel(window, tracker), [tracker])
  const [hover, setHover] = useState<string | null>(null)
  if (!interactive && hover) setHover(null)
  const canvas = useThree((state) => state.gl.domElement)
  useEffect(() => {
    if (!hover) return
    const previous = canvas.style.cursor
    canvas.style.setProperty("cursor", "pointer")
    return () => {
      canvas.style.setProperty("cursor", previous)
    }
  }, [canvas, hover])

  // Share static geometries and materials across all cells so 10×10 edits avoid hundreds of WebGL allocations.
  const shared = useMemo(() => {
    const std = (color: string) =>
      new MeshStandardMaterial({ color, roughness: 0.55, flatShading: true })
    return {
      hitBox: new BoxGeometry(PITCH, PITCH, HEIGHT),
      hitMat: new MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
      labelPlane: new PlaneGeometry(9, 4.5),
      metalMat: std("#9caaba"),
      collarMat: std("#ccd3da"),
      bodyMat: std("#eef2f6"),
      activeBodyMat: std("#ffdda0"),
      portMat: std("#263445"),
    }
  }, [])
  useEffect(
    () => () => {
      shared.hitBox.dispose()
      shared.hitMat.dispose()
      shared.labelPlane.dispose()
      shared.metalMat.dispose()
      shared.collarMat.dispose()
      shared.bodyMat.dispose()
      shared.activeBodyMat.dispose()
      shared.portMat.dispose()
    },
    [shared]
  )

  const exampleGeos = useMemo<ExampleGeometries | null>(() => {
    if (!examples) return null
    const plugs: ExampleGeometries["plugs"] = {}
    for (const [type, plug] of Object.entries(examples.plugs) as [
      PlugType,
      { metal: MeshData; collar?: MeshData } | undefined,
    ][]) {
      if (!plug) continue
      plugs[type] = {
        metal: meshToGeometry(plug.metal),
        collar: plug.collar ? meshToGeometry(plug.collar) : undefined,
      }
    }
    return {
      body: meshToGeometry(examples.body),
      port: meshToGeometry(examples.port),
      plugs,
    }
  }, [examples])
  useEffect(
    () => () => {
      if (!exampleGeos) return
      exampleGeos.body.dispose()
      exampleGeos.port.dispose()
      for (const plug of Object.values(exampleGeos.plugs)) {
        plug?.metal.dispose()
        plug?.collar?.dispose()
      }
    },
    [exampleGeos]
  )

  const focus = selected.length
    ? grid.cells.findIndex((_, i) => address(grid, i) === selected[0])
    : -1
  const point = useMemo(() => new Vector3(), [])
  // Project the cell edges into the preview stage so zooming keeps the menu beside the plug.
  useFrame(({ camera, size }) => {
    const target = anchor.current
    if (!target || focus < 0) return
    const [x, y] = center(grid, focus)
    const { type } = grid.cells[focus]
    const z =
      type !== "none" && examples
        ? seat(type) + collarHeight(type) + CHARGER_HEIGHT + lift
        : HEIGHT
    let left = Infinity,
      right = -Infinity,
      bottom = 0,
      top = Infinity
    for (const dx of [-PITCH / 2, PITCH / 2])
      for (const dy of [-PITCH / 2, PITCH / 2]) {
        point.set(x + dx, z, -y - dy).project(camera)
        const px = ((point.x + 1) * size.width) / 2,
          py = ((1 - point.y) * size.height) / 2
        left = Math.min(left, px)
        right = Math.max(right, px)
        top = Math.min(top, py)
        bottom = Math.max(bottom, py)
      }
    // Leave the adjacent cells clickable when the margins can fit the editor.
    const margin = 288 + 22
    if (size.width > 2 * margin && !(grid.rows === 1 && grid.columns >= 3)) {
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          point
            .set(
              (dx * PITCH * grid.columns) / 2,
              z,
              (dy * PITCH * grid.rows) / 2
            )
            .project(camera)
          const px = ((point.x + 1) * size.width) / 2
          left = Math.min(left, Math.max(margin, px))
          right = Math.max(right, Math.min(size.width - margin, px))
        }
    }
    target.style.setProperty("transform", `translate(${left}px,${top}px)`)
    target.style.setProperty("width", `${right - left}px`)
    target.style.setProperty("height", `${bottom - top}px`)
  })
  const several = grid.cells.filter((c) => !c.off).length > 1
  return (
    <group
      onPointerMissed={(e) => {
        if (e.type === "click" && e.button === 0) onMiss()
      }}
    >
      {grid.cells.map(({ type, turn, off }, i) => {
        if (off) return null
        const name = address(grid, i),
          active = selected.includes(name)
        const plug = type !== "none" ? exampleGeos?.plugs[type] : null
        const face = type === "none" ? 0 : seat(type),
          body = type === "none" ? 0 : collarHeight(type)
        return (
          <group
            key={name}
            position={[...center(grid, i), 0]}
            {...(interactive && {
              onPointerDown: (e: ThreeEvent<PointerEvent>) => {
                e.stopPropagation()
                tracker.down(e.pointerId, e.clientX, e.clientY)
              },
              onPointerOver: (e: ThreeEvent<PointerEvent>) => {
                e.stopPropagation()
                setHover(name)
              },
              onPointerOut: () => setHover(null),
              onClick: (e: ThreeEvent<MouseEvent>) => {
                e.stopPropagation()
                if (!acceptClick(tracker, e)) return
                const toggle = e.ctrlKey || e.metaKey
                pick(
                  name,
                  e.shiftKey
                    ? toggle
                      ? "extendRange"
                      : "range"
                    : toggle
                      ? "toggle"
                      : "single"
                )
              },
            })}
          >
            {/* Hit target for the entire cell, including the holes. */}
            <mesh
              position-z={HEIGHT / 2}
              geometry={shared.hitBox}
              material={shared.hitMat}
            />
            {(active || several || hover === name) && (
              <group position-z={HEIGHT + 0.07}>
                {interactive && (
                  <OverlayLine
                    points={frame}
                    color={active ? "#ffce62" : "#eaffff"}
                    opacity={active || hover === name ? 1 : 0.25}
                    lineWidth={active ? 3 : hover === name ? 2 : 1}
                    raycast={NO_RAYCAST}
                  />
                )}
                {!plug && (
                  <Label
                    name={name}
                    turn={turn}
                    z={0.04}
                    plane={shared.labelPlane}
                  />
                )}
              </group>
            )}
            {exampleGeos && plug && (
              <group rotation-z={(turn * Math.PI) / 2} position-z={face + lift}>
                <mesh geometry={plug.metal} material={shared.metalMat} />
                {plug.collar && (
                  <mesh geometry={plug.collar} material={shared.collarMat} />
                )}
                <mesh
                  geometry={exampleGeos.body}
                  material={active ? shared.activeBodyMat : shared.bodyMat}
                  position-z={body}
                />
                <mesh
                  geometry={exampleGeos.port}
                  material={shared.portMat}
                  position-z={body}
                />
                {several && (
                  <group position={[0, -6, body + CHARGER_HEIGHT + 0.05]}>
                    <group rotation-z={(-turn * Math.PI) / 2}>
                      <Label
                        name={name}
                        z={0}
                        onBody
                        plane={shared.labelPlane}
                      />
                    </group>
                  </group>
                )}
              </group>
            )}
          </group>
        )
      })}
    </group>
  )
}
