"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { forwardOf } from "./library"

export function useForward() {
  const router = useRouter()
  useEffect(() => {
    const target = forwardOf(location.pathname, location.search)
    if (target) router.replace(target + location.hash)
  }, [router])
}

export function Forward() {
  useForward()
  return null
}
