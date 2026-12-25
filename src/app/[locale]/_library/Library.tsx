"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useRef, useState } from "react"
import { HugeiconsIcon as Icon } from "@hugeicons/react"
import {
  ArrowRight02Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  Coffee01Icon,
  Github01Icon,
  Home01Icon,
  Search01Icon,
  StarIcon,
} from "@hugeicons/core-free-icons"
import { Brand, ThemeSwitch } from "@/components/Brand"
import { LocaleSwitch } from "@/components/LocaleSwitch"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ToolIcon } from "@/shared/ui/ToolIcon"
import { formatCount } from "@/shared/format"
import { catalogText, groups, isBetaSystem, isSystem, pathOf, pieces, search, systems, type Section, type Piece } from "./library"
import { toggleStar, useSaved } from "./saved"
import { SystemIntro } from "./SystemIntro"
import { useForward } from "./Forward"
import { infoPages, infoPath, REPOSITORY, SUPPORT } from "../_site/site"

type Context = { section: Section; stars: Piece[] }
const OPENGRID_AUTHOR = process.env.NEXT_PUBLIC_OPENGRID_AUTHOR

function useText() {
  const t = useTranslations("app.library")
  return { t, ...catalogText(useTranslations("catalog")) }
}

export function Header({ section }: { section?: Section }) {
  const { t, collection } = useText()
  return (
    <header className="pb-header">
      <div className="pb-wrap">
        <Brand href={pathOf()} />
        <nav className="pb-links" aria-label={t("nav")}>
          <Link href={pathOf()} aria-current={section === "" ? "page" : section && isSystem(section) ? "location" : undefined}>
            <Icon icon={Home01Icon} />
            {t("home")}
          </Link>
          <Link href={pathOf("favoritos")} aria-current={section === "favoritos" ? "page" : undefined}>
            <Icon icon={StarIcon} />
            {collection("favoritos")}
          </Link>
          <Link href={pathOf("recentes")} aria-current={section === "recentes" ? "page" : undefined}>
            <Icon icon={Clock01Icon} />
            {collection("recentes")}
          </Link>
        </nav>
        <div className="pb-actions ml-auto flex items-center gap-1 md:gap-2">
          <LocaleSwitch />
          <ThemeSwitch />
          <Button asChild variant="ghost" className="px-0 md:px-2.5">
            <a
              href={REPOSITORY}
              target="_blank"
              rel="noopener noreferrer"
              title={t("github.title")}
            >
              <Icon icon={Github01Icon} className="size-5.5" fill="currentColor" strokeWidth={0.9} aria-hidden="true" />
              <span className="max-md:sr-only">GitHub</span>
              <span className="sr-only">{t("github.srSuffix")}</span>
            </a>
          </Button>
          <Button
            asChild
            className="border-black/10 bg-[#ffdd00] font-semibold text-black hover:bg-[#ffc400] max-md:gap-1 max-md:px-2 max-[23.4375rem]:px-1.5"
          >
            <a
              href={SUPPORT}
              target="_blank"
              rel="noopener noreferrer"
              title={t("support.title")}
            >
              <Icon icon={Coffee01Icon} className="size-4.5 max-[22.5rem]:hidden" strokeWidth={2} aria-hidden="true" />
              <span>{t("support.label")}</span>
              <span className="sr-only">{t("support.srSuffix")}</span>
            </a>
          </Button>
        </div>
      </div>
    </header>
  )
}

export function Footer() {
  const t = useTranslations("app.footer")
  return (
    <footer className="pb-footer">
      <nav className="pb-wrap" aria-label={t("nav")}>
        {infoPages.map((id) => (
          <Link key={id} href={infoPath(id)}>
            {t(id)}
          </Link>
        ))}
      </nav>
    </footer>
  )
}

function Star({ piece, stars }: { piece: Piece; stars: Piece[] }) {
  const { t, label } = useText()
  const saved = stars.some((p) => p.id === piece.id)
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={saved}
      aria-label={t("star.label", { piece: label(piece) })}
      title={saved ? t("star.remove") : t("star.add")}
      className="pb-star"
      onClick={() => toggleStar(piece)}
    >
      <Icon icon={StarIcon} fill={saved ? "currentColor" : "none"} />
    </Button>
  )
}

function Art({ piece }: { piece: Piece }) {
  return <img className="pb-render" src={piece.image} alt="" />
}

function Tile({ piece, ctx }: { piece: Piece; ctx: Context }) {
  const { systemName, label, description } = useText()
  return (
    <article className="pb-tile" data-system={piece.tool}>
      <Link prefetch={false} href={pathOf(piece)}>
        <div className="pb-art">
          <Art piece={piece} />
          {piece.beta && <Badge variant="outline" className="absolute top-3 left-3">beta</Badge>}
        </div>
        <div className="pb-text">
          {!isSystem(ctx.section) && <span>{systemName(piece.tool)}</span>}
          <h3>
            {label(piece)}
            <Icon icon={ArrowUpRight01Icon} className="pb-go" />
          </h3>
          <p>{description(piece)}</p>
        </div>
      </Link>
      <Star piece={piece} stars={ctx.stars} />
    </article>
  )
}

function Shelf({ list, ctx }: { list: Piece[]; ctx: Context }) {
  return (
    <div className="pb-tiles">
      {list.map((piece) => (
        <Tile key={piece.id} piece={piece} ctx={ctx} />
      ))}
    </div>
  )
}

function SystemsHome({ ctx, recent }: { ctx: Context; recent: Piece[] | null }) {
  const { t, systemName } = useText()
  return (
    <>
      <div className="pb-posters">
        {systems.slice(0, 3).map((id) => (
          <Link key={id} href={pathOf(id)} className={"pb-poster pb-" + id}>
            <div className="pb-poster-name">
              <div className="pb-eyeline">
                <ToolIcon tool={id} />
                {t("count", { count: pieces.filter((p) => p.tool === id).length, formatted: formatCount(pieces.filter((p) => p.tool === id).length) })}
                {isBetaSystem(id) && <Badge variant="outline">beta</Badge>}
              </div>
              <h2>{systemName(id)}</h2>
              <p>{t(`subtitle.${id}`)}</p>
            </div>
            <span className="pb-post-arrow">
              <Icon icon={ArrowRight02Icon} />
            </span>
            {id === "gridfinity" ? (
              <div className="pb-assembly">
                <img alt="" src="/generators/baseplate.webp" />
                <img alt="" src="/tools/gridfinity.webp" />
              </div>
            ) : (
              <img alt="" src={`/tools/${id}.webp`} />
            )}
          </Link>
        ))}
      </div>
      <section className="pb-band">
        <h2>{t("independent")}</h2>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <Link href={pathOf("moveis")} className="pb-solo">
            <img src="/generators/pull.webp" alt="" />
            <div>
              <strong>{systemName("moveis")}</strong>
              <p>{t("subtitle.moveis")}</p>
            </div>
            <Icon icon={ArrowRight02Icon} />
          </Link>
          <Link href={pathOf("sofa")} className="pb-solo">
            <img src="/tools/sofa.webp" alt="" />
            <div>
              <strong>{t("sofaTitle")}</strong>
              <p>{t("subtitle.sofa")}</p>
            </div>
            <Icon icon={ArrowRight02Icon} />
          </Link>
          <Link href={pathOf("letras")} className="pb-solo">
            <img src="/generators/sign.webp" alt="" />
            <div>
              <strong>{systemName("letras")}</strong>
              <p>{t("subtitle.letras")}</p>
            </div>
            <Icon icon={ArrowRight02Icon} />
          </Link>
        </div>
      </section>
      {recent !== null && (
        <section className="pb-section">
          <h2>{recent.length ? t("recent") : t("quickAccess")}</h2>
          <Shelf
            list={
              recent.length
                ? recent.slice(0, 4)
                : ["bin", "chargers", "board", "cup"].map((id) => pieces.find((p) => p.id === id)!)
            }
            ctx={ctx}
          />
        </section>
      )}
    </>
  )
}

export function Library({ section }: { section: Section }) {
  useForward()
  const { t, systemName, collection, group, describe } = useText()
  const router = useRouter()
  const [query, setQuery] = useState("")
  const stars = useSaved("favoritos")
  const recent = useSaved("recentes")
  const field = useRef<HTMLInputElement>(null)
  const ctx = { section, stars: stars ?? [] }
  const tool = isSystem(section) ? section : null
  const home = !section
  const cards =
    section === "favoritos" ? stars : section === "recentes" ? recent : tool ? pieces.filter((p) => p.tool === tool) : pieces
  const list = search(cards ?? [], query, describe)
  const searching = Boolean(query.trim())
  const title = isSystem(section) ? systemName(section) : section ? collection(section) : t("title")
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        field.current?.focus()
        field.current?.select()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const input = (
    <div className="pb-search" role="search">
      <Icon icon={Search01Icon} />
      <input
        ref={field}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setQuery("")
          if (e.key === "Enter" && searching && list.length === 1) router.push(pathOf(list[0]))
        }}
        aria-label={t("search.label")}
        placeholder={tool ? t("search.inSystem") : section ? t("search.inList") : t("search.everywhere")}
      />
      {query ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("search.clear")}
          onClick={() => {
            setQuery("")
            field.current?.focus()
          }}
        >
          <Icon icon={Cancel01Icon} />
        </Button>
      ) : (
        <kbd>Ctrl K</kbd>
      )}
    </div>
  )
  const empty = (
    <div className="pb-empty">
      <Icon icon={searching ? Search01Icon : section === "favoritos" ? StarIcon : Clock01Icon} />
      <h2>
        {searching ? t("empty.searchTitle") : section === "favoritos" ? t("empty.favoritesTitle") : t("empty.recentTitle")}
      </h2>
      <p>
        {searching ? t("empty.searchBody") : section === "favoritos" ? t("empty.favoritesBody") : t("empty.recentBody")}
      </p>
      {searching ? (
        <Button
          onClick={() => {
            setQuery("")
            field.current?.focus()
          }}
        >
          {t("search.clear")}
        </Button>
      ) : (
        <Button asChild>
          <Link href={pathOf()}>{t("empty.browse")}</Link>
        </Button>
      )}
    </div>
  )
  return (
    <div className="pb-demo">
      <Header section={section} />
      <main className="pb-wrap">
        <div className="pb-title">
          <div>
            <h1>
              {title}
              {tool && isBetaSystem(tool) && <Badge variant="secondary">beta</Badge>}
            </h1>
            <p>
              {section === "opengrid" && OPENGRID_AUTHOR
                ? t("description.opengridBy", { author: OPENGRID_AUTHOR })
                : t(`description.${section || "home"}`)}
            </p>
          </div>
          {input}
        </div>
        <div className="pb-content" aria-busy={cards === null}>
          {tool && <SystemIntro tool={tool} />}
          {home && !searching ? (
            <SystemsHome ctx={ctx} recent={recent} />
          ) : cards === null ? null : !list.length ? (
            empty
          ) : tool && !searching ? (
            groups.map((g) => {
              const entries = list.filter((p) => p.group === g)
              return entries.length ? (
                <section className="pb-section" key={g}>
                  <h2>{group(g)}</h2>
                  <Shelf list={entries} ctx={ctx} />
                </section>
              ) : null
            })
          ) : (
            <section className="pb-section">
              <h2>{t("count", { count: list.length, formatted: formatCount(list.length) })}</h2>
              <Shelf ctx={ctx} list={list} />
            </section>
          )}
        </div>
      </main>
      <Footer />
    </div>
  )
}
