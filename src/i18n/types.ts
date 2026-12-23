import type messages from "../../messages/pt-BR"
import type { routing } from "./routing"

// pt-BR is the source catalog: keys and ICU arguments are checked against it.
declare module "next-intl" {
  interface AppConfig {
    Locale: (typeof routing.locales)[number]
    Messages: typeof messages
  }
}
