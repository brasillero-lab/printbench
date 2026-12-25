import { LetteringClient } from "@/shared/lettering/client"
import type { Sign } from "../core/params"
import type { Format, SignPreview } from "./build"

export const createSignClient = () =>
  new LetteringClient<Sign, SignPreview, Format>(() => new Worker(new URL("./sign.worker.ts", import.meta.url), { type: "module" }))
