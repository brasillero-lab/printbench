import Module from "manifold-3d"
import type { ManifoldToplevel } from "manifold-3d"

let kernel: Promise<ManifoldToplevel> | undefined

// Node finds the wasm next to the module; the browser passes its URL.
export function loadKernel(wasmUrl?: string): Promise<ManifoldToplevel> {
  kernel ??= Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined).then(
    (wasm) => {
      wasm.setup()
      return wasm
    }
  )
  return kernel
}
