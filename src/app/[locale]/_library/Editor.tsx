"use client"

import { useTranslations } from "next-intl"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useContext, useEffect } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { Brand } from "@/components/Brand"
import { Spinner } from "@/components/ui/spinner"
import { EditorRoute } from "@/shared/ui/editorRoute"
import { type Piece, catalogText, pathOf, pieces } from "./library"
import { PiecePicker } from "./PiecePicker"
import { recordVisit } from "./saved"

function EditorLoading() {
  const t = useTranslations("app.editor")
  const route = useContext(EditorRoute)
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      <header className="px-2 md:px-3.5">{route?.navigation}</header>
      <p
        role="status"
        className="m-auto flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Spinner aria-hidden="true" /> {t("loading")}
      </p>
    </div>
  )
}

const editors = {
  moveis: dynamic(
    () => import("@/tools/furniture/ui/App").then((m) => m.App),
    { ssr: false, loading: EditorLoading }
  ),
  gridfinity: dynamic(
    () => import("@/tools/gridfinity/ui/App").then((m) => m.App),
    { ssr: false, loading: EditorLoading }
  ),
  skadis: dynamic(() => import("@/tools/skadis/ui/App").then((m) => m.App), {
    ssr: false,
    loading: EditorLoading,
  }),
  opengrid: dynamic(
    () => import("@/tools/opengrid/ui/App").then((m) => m.App),
    { ssr: false, loading: EditorLoading }
  ),
  letras: dynamic(() => import("@/tools/sign/ui/App").then((m) => m.App), {
    ssr: false,
    loading: EditorLoading,
  }),
  sofa: dynamic(() => import("@/tools/sofa/ui/App").then((m) => m.App), {
    ssr: false,
    loading: EditorLoading,
  }),
}
const Keychain = dynamic(
  () => import("@/tools/keychain/ui/App").then((m) => m.App),
  { ssr: false, loading: EditorLoading }
)
const Cables = dynamic(
  () => import("@/tools/cables/ui/App").then((m) => m.App),
  { ssr: false, loading: EditorLoading }
)
const Chargers = dynamic(
  () => import("@/tools/gridfinity/chargers/ui/App").then((m) => m.App),
  { ssr: false, loading: EditorLoading }
)

export function Editor({ piece }: { piece: Piece }) {
  const t = useTranslations("app.editor")
  const { systemName, label } = catalogText(useTranslations("catalog"))
  const router = useRouter()
  const visit = (target: Piece) => router.push(pathOf(target))
  useEffect(() => recordVisit(piece), [piece])
  const Tool =
    piece.id === "chargers" ? Chargers : piece.id === "cables" ? Cables : piece.id === "keychain" ? Keychain : editors[piece.tool]
  const compatNote =
    piece.tool === "skadis"
      ? t("compat.skadis")
      : piece.beta
        ? t("compat.unprinted")
        : undefined
  const navigation = (
    <div className="flex min-w-0 items-center gap-1">
      <nav
        aria-label={t("breadcrumb")}
        className="flex min-h-9 min-w-0 items-center gap-1 text-control sm:min-h-11 sm:gap-2"
      >
        <Brand href={pathOf()} iconOnly />
        <Link
          href={pathOf(piece.tool)}
          className="truncate text-muted-foreground hover:text-primary hover:underline"
        >
          {systemName(piece.tool)}
        </Link>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <h1 className="shrink-0 font-semibold">{label(piece)}</h1>
      </nav>
      <PiecePicker piece={piece} onSelect={visit} />
    </div>
  )
  const open = (part: string) => {
    const target = pieces.find(
      (p) => p.tool === piece.tool && p.id === part
    )
    if (target && target.id !== piece.id) visit(target)
  }
  return (
    <EditorRoute.Provider
      value={{
        part: piece.id,
        navigation,
        compatNote,
        open,
      }}
    >
      <Tool />
    </EditorRoute.Provider>
  )
}
