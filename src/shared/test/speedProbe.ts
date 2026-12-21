import type { ManifoldToplevel } from "manifold-3d"
import { scoped } from "@/shared/geometry/scope"

export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function speedProbe(wasm: ManifoldToplevel, runs = 7): number {
  const { Manifold } = wasm
  const once = () => {
    const t = performance.now()
    scoped((s) => {
      const box = s.own(Manifold.cube([120, 90, 20], true))
      const pin = s.own(Manifold.cylinder(30, 3, 3, 64))
      const pins = Array.from({ length: 108 }, (_, k) =>
        s.own(
          pin.translate([Math.floor(k / 9) * 9.5 - 52, (k % 9) * 9.5 - 38, -15])
        )
      )
      const ball = s.own(Manifold.sphere(40, 128))
      const all = s.own(Manifold.union([...pins, ball]))
      s.own(box.subtract(all)).getMesh()
    })
    return performance.now() - t
  }
  once()
  return median(Array.from({ length: runs }, once))
}
