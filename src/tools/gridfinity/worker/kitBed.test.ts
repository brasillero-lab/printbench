/** The fake worker answers with the parts buildPart really builds: a mocked footprint once agreed with a wrong analytic one. */
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { listText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { DEFAULT_BASEPLATE_BUILD } from "@/tools/gridfinity/core/baseplate"
import { COUPON_FONT } from "@/tools/gridfinity/core/clipCoupon"
import { kitMisfits } from "@/tools/gridfinity/core/project/bedFit"
import { loadFont } from "@/shared/text/fonts"
import { buildPart } from "./build"
import { GeometryClient, type WorkerLike } from "./client"
import type { PartSpec, WorkerMessage, WorkerRequest } from "./protocol"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadFont(COUPON_FONT)
})

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null
  onerror: WorkerLike["onerror"] = null
  onmessageerror: WorkerLike["onmessageerror"] = null
  requests: WorkerRequest[] = []
  postMessage(message: unknown) {
    this.requests.push(message as WorkerRequest)
  }
  terminate() {}
  reply(m: WorkerMessage) {
    this.onmessage?.({ data: m } as MessageEvent)
  }
}

const settle = async (w: FakeWorker, type: string) => {
  for (let i = 0; i < 100 && !w.requests.some((r) => r.type === type); i++) await new Promise((r) => setTimeout(r, 0))
  return w.requests.find((r) => r.type === type)!
}

async function kit(bedWidth: number, bedDepth: number): Promise<{ format: string; warning: string }> {
  const workers: FakeWorker[] = []
  const client = new GeometryClient({ workers: 2, createWorker: () => (workers.push(new FakeWorker()), workers[workers.length - 1]) })
  const part: PartSpec = { kind: "baseplate", params: { ...DEFAULT_BASEPLATE_BUILD, bedWidth, bedDepth } }
  const out = client.exportClipCoupon(part)
  const exporter = workers[1]
  const build = await settle(exporter, "build")
  if (build.type !== "build") throw new Error("no build")
  const built = buildPart(wasm, build)
  exporter.reply({ id: build.id, type: "built", ok: true, parts: built.parts, stats: built.stats } as WorkerMessage)
  const encode = await settle(exporter, "encode")
  if (encode.type !== "encode") throw new Error("no encode")
  exporter.reply({ id: encode.id, type: "file", file: { data: new Uint8Array(1), filename: "kit", mime: "x" } } as WorkerMessage)
  const r = await out
  client.dispose()
  return { format: encode.format, warning: listText(r.warning ?? []) }
}

describe("clip kit on the bed", () => {
  it("80 × 80: the halves (14 × 48) fit; the kit spans several beds: one 3MF per bed, as the analysis says", async () => {
    expect(kitMisfits({ ...DEFAULT_BASEPLATE_BUILD, bedWidth: 80, bedDepth: 80 })).toEqual([])
    const r = await kit(80, 80)
    expect(r.format).toBe("beds")
    expect(r.warning).not.toMatch(/não cabe/)
  })

  it("46 × 46: a half (14 × 48) larger than the bed either way: one 3MF, with the warning", async () => {
    expect(kitMisfits({ ...DEFAULT_BASEPLATE_BUILD, bedWidth: 46, bedDepth: 46 })).toHaveLength(2)
    const r = await kit(46, 46)
    expect(r.format).toBe("3mf")
    expect(r.warning).toMatch(/O kit não cabe na mesa de 46 × 46 mm: saiu num 3MF único\./)
  })
})
