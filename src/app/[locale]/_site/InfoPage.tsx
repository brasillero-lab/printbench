import type { Metadata } from "next"
import { useTranslations } from "next-intl"
import { getTranslations } from "next-intl/server"
import Link from "next/link"
import { Footer, Header } from "../_library/Library"
import { infoSections } from "./info"
import { alternates, infoPath, type InfoPageId } from "./site"
import "../_library/library.css"

export async function infoMetadata(id: InfoPageId): Promise<Metadata> {
  const name = (await getTranslations("app.footer"))(id)
  const title = (await getTranslations("app.metadata"))("section", { name })
  return { title, description: (await getTranslations("site.pages"))(`${id}.lead`), alternates: alternates(infoPath(id)) }
}

export function InfoPage({ id }: { id: InfoPageId }) {
  const t = useTranslations("site")
  const newTab = useTranslations("app.intro.links")("newTab")
  return (
    <div className="pb-demo">
      <Header />
      <main className="pb-wrap">
        <div className="pb-info">
          <div>
            <h1>{t(`pages.${id}.title`)}</h1>
            <p>{t(`pages.${id}.lead`)}</p>
          </div>
          {infoSections[id].map(({ key, href }) => (
            <section key={key}>
              <h2>{t(`sections.${key}.heading`)}</h2>
              <p>{t(`sections.${key}.body`)}</p>
              {href.startsWith("/") ? (
                <Link href={href}>{t(`sections.${key}.link`)}</Link>
              ) : (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {t(`sections.${key}.link`)}
                  <span className="sr-only">{newTab}</span>
                </a>
              )}
            </section>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  )
}
