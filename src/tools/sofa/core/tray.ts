import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { loftRings } from "@/shared/geometry/shapes"
import { buildVGrooveCutter, trayGrooveLength } from "./connector"
import { SOFA_RESOLUTION, TRAY_TOP_CHAMFER, type Quality } from "./conventions"
import { cupCentresY, type TrayParams } from "./params"
import { validateTray } from "./validation"
import { MessageError } from "@/shared/errors"

/** mm; no coplanar faces with the top. */
const CUP_TOP_OVERSHOOT = 1.0

/** Exact floor at `z = thickness - depth`, quarter-round rim `rim` flush with the top (sharp when 0). */
function buildCupCutter(
  wasm: ManifoldToplevel,
  thickness: number,
  diameter: number,
  depth: number,
  rim: number,
  segments: number,
  filletSteps: number
): Manifold {
  const r = diameter / 2
  const zFloor = thickness - depth
  const zTop = thickness
  const zOver = zTop + CUP_TOP_OVERSHOOT

  // CCW (r, z): floor → wall → rim arc → top overshoot → axis.
  const profile: Vec2[] = [
    [0, zFloor],
    [r, zFloor],
    [r, zTop - rim],
  ]
  if (rim > 0) {
    for (let k = 1; k <= filletSteps; k++) {
      const a = Math.PI - (Math.PI / 2) * (k / filletSteps)
      profile.push([r + rim + rim * Math.cos(a), zTop - rim + rim * Math.sin(a)])
    }
  }
  profile.push([r + rim, zOver], [0, zOver])

  return scoped((s) => {
    const cs = s.own(new wasm.CrossSection([profile]))
    const revolved = s.own(cs.revolve(segments))
    return s.keep(revolved)
  })
}

/** One cup template translated per cup, all cutters unioned once and subtracted once from the body. */
export function buildTray(
  wasm: ManifoldToplevel,
  params: TrayParams,
  quality: Quality = "preview"
): Manifold {
  const issues = validateTray(params)
  if (issues.length > 0) throw new MessageError(issues[0].message)

  const res = SOFA_RESOLUTION[quality]
  const w = params.width
  const l = params.length
  const c = TRAY_TOP_CHAMFER
  const h = params.thickness
  const rc = params.cornerRadius

  return scoped((s) => {
    const body = s.own(
      loftRings(
        wasm,
        [
          { z: 0, width: w, depth: l, radius: rc },
          { z: h - c, width: w, depth: l, radius: rc },
          { z: h, width: w - 2 * c, depth: l - 2 * c, radius: rc - c },
        ],
        res.corner
      )
    )

    const grooveLen = trayGrooveLength(params)
    const cutters: Manifold[] = [
      s.own(buildVGrooveCutter(wasm, grooveLen, w / 2, 1, h)),
      s.own(buildVGrooveCutter(wasm, grooveLen, -w / 2, -1, h)),
    ]

    if (params.cupCount > 0) {
      const cupTemplate = s.own(
        buildCupCutter(
          wasm,
          h,
          params.cupDiameter,
          params.cupDepth,
          params.cupRimRadius,
          res.cupSegments,
          res.cupFilletSteps
        )
      )
      for (const cy of cupCentresY(params)) {
        cutters.push(s.own(cupTemplate.translate([0, cy, 0])))
      }
    }

    const allCutters = s.own(wasm.Manifold.union(cutters))
    const result = s.own(body.subtract(allCutters))
    return s.keep(result)
  })
}
