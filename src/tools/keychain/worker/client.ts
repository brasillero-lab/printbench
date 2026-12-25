import { LetteringClient } from "@/shared/lettering/client"
import type { Keychain } from "../core/params"
import type { KeychainPreview } from "./build"

export const createKeychainClient = () =>
  new LetteringClient<Keychain, KeychainPreview>(() => new Worker(new URL("./keychain.worker.ts", import.meta.url), { type: "module" }))
