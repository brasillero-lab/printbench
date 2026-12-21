import { Line } from "@react-three/drei"
import { useState, type ComponentProps } from "react"

type Point = readonly [number, number, number]
type LineProps = Omit<ComponentProps<typeof Line>, "points"> & { points: Point[] }

export function samePoints(a: readonly Point[], b: readonly Point[]): boolean {
  return a === b || (a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1] && p[2] === b[i][2]))
}

// Same points keep the same array: drei rebuilds the geometry for a new array and disposes the material, and
// three then recompiles the shader on the next frame (~100 ms per step under SwiftShader).
// Default transparent + depthWrite=false keeps overlay lines in the transparent pass ordered by renderOrder
// alongside translucent fills and above GroundGrid.
export function OverlayLine({ points, transparent = true, depthWrite = false, ...rest }: LineProps) {
  const [kept, setKept] = useState(points)
  const same = samePoints(kept, points)
  if (!same) setKept(points)
  return <Line {...rest} transparent={transparent} depthWrite={depthWrite} points={same ? kept : points} />
}
