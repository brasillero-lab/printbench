import { useEffect, useMemo } from "react"
import * as THREE from "three"

import type { MeshData } from "@/shared/geometry/stl"
import { useTheme } from "@/components/theme-provider"
import { sceneColors } from "@/shared/ui/Viewport"

const NO_RAYCAST = () => {}

/** The board patch behind the part, in the floor grid's colour: see-through, drawn after the part, never in the bounds or the export. */
export function BoardGhost({ mesh }: { mesh: MeshData }) {
  const { resolvedTheme } = useTheme()
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3))
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
    return g
  }, [mesh])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh geometry={geometry} renderOrder={1} raycast={NO_RAYCAST}>
      <meshStandardMaterial color={sceneColors[resolvedTheme].ghost} roughness={0.9} transparent opacity={0.55} depthWrite={false} side={THREE.DoubleSide} flatShading />
    </mesh>
  )
}
