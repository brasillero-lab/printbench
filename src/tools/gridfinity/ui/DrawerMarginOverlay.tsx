import { useMemo } from "react"
import { OverlayLine } from "@/shared/ui/OverlayLine"
import { NO_RAYCAST } from "@/shared/ui/Viewport"
import type { BaseplateParams } from "../core/baseplate"
import { drawerHatching } from "./drawerHatching"

export function DrawerMarginOverlay({ params }: { params: BaseplateParams }) {
  const points = useMemo(() => drawerHatching(params), [params])
  if (!points.length) return null
  return (
    <OverlayLine
      points={points}
      segments
      color="#fee7a8"
      lineWidth={1.75}
      opacity={0.92}
      renderOrder={8}
      raycast={NO_RAYCAST}
    />
  )
}
