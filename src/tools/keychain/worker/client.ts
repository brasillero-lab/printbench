import { LetteringClient } from "@/shared/lettering/client"
import type { Keychain } from "../core/params"
import type { Format, KeychainPreview } from "./build"

export const createKeychainClient = () =>
  new LetteringClient<Keychain, KeychainPreview, Format>(() => new Worker(new URL("./keychain.worker.ts", import.meta.url), { type: "module" }))
