import { getTranslations } from "next-intl/server"
import { routing } from "@/i18n/routing"
import { catalogText, pathOf, systems } from "../_library/library"
import { ORIGIN, REPOSITORY, SUPPORT, infoPath } from "./site"

/** The home page's JSON-LD: who runs the site, the site itself, the app and its generator systems. */
export async function StructuredData() {
  const description = (await getTranslations("site.description"))("home")
  const { systemName } = catalogText(await getTranslations("catalog"))
  const organization = { "@id": `${ORIGIN}/#organization` }
  const graph = [
    {
      ...organization,
      "@type": "Organization",
      name: "printbench",
      url: `${ORIGIN}/`,
      logo: `${ORIGIN}/icon.svg`,
      description,
      sameAs: [REPOSITORY, SUPPORT],
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer support",
        url: ORIGIN + infoPath("contato"),
        availableLanguage: routing.locales,
      },
    },
    { "@type": "WebSite", "@id": `${ORIGIN}/#website`, name: "printbench", url: `${ORIGIN}/`, inLanguage: routing.locales, publisher: organization },
    {
      "@type": "WebApplication",
      name: "printbench",
      url: `${ORIGIN}/`,
      description,
      applicationCategory: "DesignApplication",
      operatingSystem: "Any",
      browserRequirements: "JavaScript, WebAssembly, WebGL",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: 0, priceCurrency: "BRL" },
      license: `${REPOSITORY}/blob/main/LICENSE`,
      publisher: organization,
    },
    {
      "@type": "ItemList",
      itemListElement: systems.map((id, i) => ({ "@type": "ListItem", position: i + 1, name: systemName(id), url: ORIGIN + pathOf(id) })),
    },
  ]
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c")
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
}
