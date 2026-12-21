"use client"

import { useEffect } from "react"

// browser.ts registers itself on window and writes to #log when imported, so it loads after mount.
export default function BenchPage() {
  useEffect(() => {
    void import("@/tools/gridfinity/bench/browser")
  }, [])
  return <pre id="log">carregando…</pre>
}
