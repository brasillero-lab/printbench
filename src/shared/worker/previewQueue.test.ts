import { expect, it, vi } from "vitest"
import { PreviewQueue } from "./previewQueue"

it("runs only the latest waiting edit even when the active build fails", async () => {
  const queue = new PreviewQueue()
  const build = vi.fn(async () => 3)
  const first = queue.run(async () => { throw new Error("failed") })
  const skipped = queue.run(build)
  const last = queue.run(build)
  expect(build).not.toHaveBeenCalled()
  await expect(first).rejects.toThrow("failed")
  expect(await skipped).toBeNull()
  expect(await last).toBe(3)
  expect(build).toHaveBeenCalledTimes(1)
})

it("drops waiting work on reset without losing a new request", async () => {
  const queue = new PreviewQueue()
  const first = queue.run(async () => 1)
  const dropped = queue.run(async () => 2)
  queue.clear()
  const retry = queue.run(async () => 3)
  expect(await Promise.all([first, dropped, retry])).toEqual([1, null, 3])
})
