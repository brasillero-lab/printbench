import { REPOSITORY, type InfoPageId } from "./site"

// The sections of each page, in order: message keys under `site.sections` and where each one links.
export const infoSections = {
  sobre: [
    { key: "generators", href: "/" },
    { key: "local", href: "/aviso-legal/" },
    { key: "beta", href: `${REPOSITORY}/discussions/categories/show-and-tell` },
    { key: "source", href: REPOSITORY },
  ],
  contato: [
    { key: "bugs", href: `${REPOSITORY}/issues/new/choose` },
    { key: "ideas", href: `${REPOSITORY}/discussions/categories/ideas` },
    { key: "security", href: `${REPOSITORY}/security/advisories/new` },
    { key: "brand", href: REPOSITORY },
  ],
  "aviso-legal": [
    { key: "license", href: `${REPOSITORY}/blob/main/LICENSE` },
    { key: "trademark", href: `${REPOSITORY}/blob/main/TRADEMARK.md` },
    { key: "compatibility", href: `${REPOSITORY}/blob/main/TRADEMARK.md#third-party-compatibility-marks` },
    { key: "notices", href: `${REPOSITORY}/blob/main/THIRD_PARTY_LICENSES.md` },
    { key: "data", href: `${REPOSITORY}/blob/main/SECURITY.md` },
  ],
} as const satisfies Record<InfoPageId, readonly { key: string; href: string }[]>
