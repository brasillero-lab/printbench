import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { collections, isSystem, pieces, retiredGridfinity, sections, sectionSlug, systemName } from "../_library/library"
import { Forward } from "../_library/Forward"
import { Library } from "../_library/Library"
import { Editor } from "../_library/Editor"
import "../_library/library.css"

export function generateStaticParams() {
  return [
    ...retiredGridfinity.map((slug) => ({ path: ["gridfinity", slug] })),
    ...sections.map((section) => ({ path: section ? [sectionSlug(section)] : [] })),
    ...pieces.map((piece) => ({ path: [sectionSlug(piece.tool), piece.slug] })),
  ]
}

export const dynamicParams = false
type Props = { params: Promise<{ path?: string[] }> }

function resolve(path: string[]) {
  const [group = "", slug] = path
  const section = sections.find((id) => sectionSlug(id) === group)
  const piece = slug ? pieces.find((p) => p.tool === section && p.slug === slug) : undefined
  return { section, piece, missing: section === undefined || (slug !== undefined && !piece) }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { section, piece } = resolve((await params).path ?? [])
  if (piece) return { title: `${piece.label} · ${systemName(piece.tool)} · printbench` }
  if (section && isSystem(section)) return { title: `${systemName(section)} · printbench` }
  if (section) return { title: `${collections[section]} · printbench` }
  return { title: "printbench · Geradores 3D" }
}

export default async function Page({ params }: Props) {
  const { path = [] } = await params
  const { section, piece, missing } = resolve(path)
  if (section === "gridfinity" && retiredGridfinity.includes(path[1])) return <Forward />
  if (missing || section === undefined) notFound()
  if (piece) return <Editor piece={piece} key={piece.id} />
  return <Library section={section} key={section} />
}
