import { LetteringClient } from "@/shared/lettering/client"
import type { Sign } from "../core/params"
import type { SignPreview } from "./build"

export const createSignClient = () =>
  new LetteringClient<Sign, SignPreview>(() => new Worker(new URL("./sign.worker.ts", import.meta.url), { type: "module" }))
