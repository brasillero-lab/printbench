import { useSyncExternalStore } from "react"

const MOBILE_QUERY = "(width < 48rem)"

function subscribe(onChange: () => void) {
  const query = window.matchMedia(MOBILE_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

const isMobile = () => window.matchMedia(MOBILE_QUERY).matches
const serverDefault = () => false

export function useIsMobile() {
  return useSyncExternalStore(subscribe, isMobile, serverDefault)
}
