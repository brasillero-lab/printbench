import { useEffect, useState } from "react"

import { attachInputClock } from "@/shared/timing/inputClock"
import { PreviewTimer } from "@/shared/timing/previewTimer"

// Times nothing started before or while the page is hidden: frames pause there.
export function usePreviewTimer(): PreviewTimer {
  const [timer] = useState(() => new PreviewTimer())
  useEffect(() => {
    const detach = attachInputClock()
    const onVisibility = () => timer.setHidden(document.hidden)
    onVisibility()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      detach()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [timer])
  return timer
}
