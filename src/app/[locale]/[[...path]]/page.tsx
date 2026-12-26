import type { Metadata } from "next"
import { NextIntlClientProvider } from "next-intl"
import { getMessages, getTranslations } from "next-intl/server"
import { notFound } from "next/navigation"
import { SHELL_NAMESPACES, pickMessages, type Namespace } from "@/i18n/messages"
import { catalogText, isSystem, pieces, pathOf, retiredGridfinity, sections, sectionSlug, type Piece } from "../_library/library"
import { Forward } from "../_library/Forward"
import { Library } from "../_library/Library"
import { Editor } from "../_library/Editor"
import { alternates } from "../_site/site"
import { StructuredData } from "../_site/StructuredData"
import "../_library/library.css"

export function generateStaticParams() {
  return [
    ...retiredGridfinity.map((slug) => ({ path: ["gridfinity", slug] })),
    ...sections.map((section) => ({ path: section ? [sectionSlug(section)] : [] })),
    ...pieces.map((piece) => ({ path: [sectionSlug(piece.tool), piece.slug] })),
  ]
}

// Unknown paths must reach notFound() below: refusing them here would skip the translated 404 page.
export const dynamicParams = true
type Props = { params: Promise<{ path?: string[] }> }

// An editor's page carries its tool's messages besides the shell's.
function editorNamespaces(piece: Piece): Namespace[] {
  if (piece.id === "chargers" || piece.id === "cables") return [piece.id]
  if (piece.id === "sign" || piece.id === "keychain") return ["lettering", piece.id]
  // Its page is prerendered, so a new part without messages of its own stops the build.
  if (piece.tool === "letras") throw new Error(`No messages for ${piece.id}`)
  return [piece.tool === "moveis" ? "furniture" : piece.tool]
}

function resolve(path: string[]) {
  if (path.length > 2) return { section: undefined, piece: undefined, retired: false, missing: true }
  const [group = "", slug] = path
  const section = sections.find((id) => sectionSlug(id) === group)
  const retired = section === "gridfinity" && slug !== undefined && retiredGridfinity.includes(slug)
  const piece = slug ? pieces.find((p) => p.tool === section && p.slug === slug) : undefined
  return { section, piece, retired, missing: section === undefined || (slug !== undefined && !piece && !retired) }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path = [] } = await params
  const { section, piece, missing } = resolve(path)
  // The locale comes from the root param through i18n/request.ts.
  const t = await getTranslations("app.metadata")
  const { systemName, label, description, collection } = catalogText(await getTranslations("catalog"))
  if (missing) return { title: t("section", { name: (await getTranslations("app.error"))("missingTitle") }) }
  const about = await getTranslations("site.description")
  if (piece) {
    return {
      title: t("piece", { piece: label(piece), system: systemName(piece.tool) }),
      description: about("generator", { description: description(piece) }),
      alternates: alternates(pathOf(piece)),
    }
  }
  if (section && isSystem(section)) {
    const subtitle = (await getTranslations("app.library"))(`subtitle.${section}`)
    return {
      title: t("section", { name: systemName(section) }),
      description: about("generator", { description: subtitle }),
      alternates: alternates(pathOf(section)),
    }
  }
  if (section) return { title: t("section", { name: collection(section) }) }
  return { title: t("home"), description: about("home"), alternates: alternates("/") }
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params
  const { section, piece, retired, missing } = resolve(path)
  if (retired) return <Forward />
  if (missing || section === undefined) notFound()
  if (piece) {
    const messages = await getMessages()
    return (
      <NextIntlClientProvider messages={pickMessages(messages, [...SHELL_NAMESPACES, ...editorNamespaces(piece)])}>
        <Editor piece={piece} key={piece.id} />
      </NextIntlClientProvider>
    )
  }
  return (
    <>
      {section === "" && <StructuredData />}
      <Library section={section} key={section} />
    </>
  )
}
