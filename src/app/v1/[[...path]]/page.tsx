import { pieces, retiredGridfinity, sections, sectionSlug } from "../../_library/library"
import { Forward } from "../../_library/Forward"

// Saved /v1/ links from the prototype; the page only forwards to the same path without the prefix.
export function generateStaticParams() {
  return [
    ...retiredGridfinity.map((slug) => ({ path: ["gridfinity", slug] })),
    ...sections.map((section) => ({ path: section ? [sectionSlug(section)] : [] })),
    ...pieces.map((piece) => ({ path: [sectionSlug(piece.tool), piece.slug] })),
  ]
}

export const dynamicParams = false
export const metadata = { robots: { index: false } }

export default function Page() {
  return <Forward />
}
