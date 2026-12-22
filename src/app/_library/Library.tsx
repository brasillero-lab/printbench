"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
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
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ToolIcon } from "@/shared/ui/ToolIcon"
import { formatCount } from "@/shared/format"
import { type ToolId } from "@/components/catalog"
import {
  collections,
  groups,
  isSystem,
  pathOf,
  pieces,
  search,
  systemName,
  systems,
  type Section,
  type Piece,
} from "./library"
import { toggleStar, useSaved } from "./saved"
import { SystemIntro } from "./SystemIntro"
import { useForward } from "./Forward"

type Context = { section: Section; stars: Piece[] }
const subtitle: Record<ToolId, string> = {
  gridfinity: "Caixas, bases e acessórios para gavetas",
  opengrid: "Placas e conexões para a parede",
  skadis: "Ganchos, potes e prateleiras para o painel",
  moveis: "Peças para gavetas e portas",
  sofa: "Bandeja e aba articulada para o braço do sofá",
}
const description: Record<Section, string> = {
  ...subtitle,
  gridfinity: "Criado por Zack Freedman em 2022",
  "": "Busque por categoria ou peça.",
  opengrid: process.env.NEXT_PUBLIC_OPENGRID_AUTHOR
    ? `Criado por ${process.env.NEXT_PUBLIC_OPENGRID_AUTHOR}`
    : "Sistema modular de parede",
  skadis: "Aquele painel de rasgos ovais <wink>",
  sofa: "Uma bandeja e duas abas articuladas",
  favoritos: "Geradores que você marcou com a estrela",
  recentes: "Geradores abertos neste navegador",
}
const count = (n: number) => (n === 1 ? "1 gerador" : formatCount(n) + " geradores")

function Header({ section }: { section: Section }) {
  return (
    <header className="pb-header">
      <div className="pb-wrap">
        <Brand href={pathOf()} />
        <nav className="pb-links" aria-label="Biblioteca">
          <Link href={pathOf()} aria-current={!section ? "page" : isSystem(section) ? "location" : undefined}>
            <Icon icon={Home01Icon} />
            Início
          </Link>
          <Link href={pathOf("favoritos")} aria-current={section === "favoritos" ? "page" : undefined}>
            <Icon icon={StarIcon} />
            Favoritos
          </Link>
          <Link href={pathOf("recentes")} aria-current={section === "recentes" ? "page" : undefined}>
            <Icon icon={Clock01Icon} />
            Recentes
          </Link>
        </nav>
        <div className="pb-actions ml-auto flex items-center gap-1 md:gap-2">
          <ThemeSwitch />
          <Button asChild variant="ghost" className="px-0 md:px-2.5">
            <a
              href="https://github.com/brasillero-lab/printbench"
              target="_blank"
              rel="noopener noreferrer"
              title="Ver o printbench no GitHub"
            >
              <Icon icon={Github01Icon} className="size-5.5" fill="currentColor" strokeWidth={0.9} aria-hidden="true" />
              <span className="max-md:sr-only">GitHub</span>
              <span className="sr-only"> do printbench (abre em nova aba)</span>
            </a>
          </Button>
          <Button
            asChild
            className="border-black/10 bg-[#ffdd00] font-semibold text-black hover:bg-[#ffc400] max-md:gap-1 max-md:px-2 max-[23.4375rem]:px-1.5"
          >
            <a
              href="https://buymeacoffee.com/brasillero"
              target="_blank"
              rel="noopener noreferrer"
              title="Apoiar o projeto no Buy Me a Coffee"
            >
              <Icon icon={Coffee01Icon} className="size-4.5 max-[22.5rem]:hidden" strokeWidth={2} aria-hidden="true" />
              <span>Apoiar</span>
              <span className="sr-only"> o projeto no Buy Me a Coffee (abre em nova aba)</span>
            </a>
          </Button>
        </div>
      </div>
    </header>
  )
}

function Star({ piece, stars }: { piece: Piece; stars: Piece[] }) {
  const saved = stars.some((p) => p.id === piece.id)
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={saved}
      aria-label={`Favoritar ${piece.label}`}
      title={saved ? "Remover dos favoritos" : "Adicionar aos favoritos"}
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
            {piece.label}
            <Icon icon={ArrowUpRight01Icon} className="pb-go" />
          </h3>
          <p>{piece.description}</p>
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
  return (
    <>
      <div className="pb-posters">
        {systems.slice(0, 3).map((id) => (
          <Link key={id} href={pathOf(id)} className={"pb-poster pb-" + id}>
            <div className="pb-poster-name">
              <div className="pb-eyeline">
                <ToolIcon tool={id} />
                {count(pieces.filter((p) => p.tool === id).length)}
                {id === "skadis" && <Badge variant="outline">beta</Badge>}
              </div>
              <h2>{systemName(id)}</h2>
              <p>{subtitle[id]}</p>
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
        <h2>Projetos independentes</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <Link href={pathOf("moveis")} className="pb-solo">
            <img src="/generators/pull.webp" alt="" />
            <div>
              <strong>{systemName("moveis")}</strong>
              <p>{subtitle.moveis}</p>
            </div>
            <Icon icon={ArrowRight02Icon} />
          </Link>
          <Link href={pathOf("sofa")} className="pb-solo">
            <img src="/tools/sofa.webp" alt="" />
            <div>
              <strong>Suporte de braço de sofá</strong>
              <p>{subtitle.sofa}</p>
            </div>
            <Icon icon={ArrowRight02Icon} />
          </Link>
        </div>
      </section>
      {recent !== null && (
        <section className="pb-section">
          <h2>{recent.length ? "Abertos recentemente" : "Acesso direto"}</h2>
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
  const list = search(cards ?? [], query)
  const searching = Boolean(query.trim())
  const title = isSystem(section) ? systemName(section) : section ? collections[section] : "Geradores de peças 3D"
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
        aria-label="Buscar geradores"
        placeholder={tool ? "Buscar neste grupo" : section ? "Buscar nesta lista" : "Buscar peça ou categoria"}
      />
      {query ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Limpar busca"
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
        {searching
          ? "Nenhum gerador encontrado"
          : section === "favoritos"
            ? "Você ainda não tem favoritos"
            : "Nenhum gerador recente"}
      </h2>
      <p>
        {searching
          ? "Tente outro nome de peça."
          : section === "favoritos"
            ? "Marque a estrela de uma peça para encontrá-la aqui."
            : "Os geradores que você abrir vão aparecer aqui."}
      </p>
      {searching ? (
        <Button
          onClick={() => {
            setQuery("")
            field.current?.focus()
          }}
        >
          Limpar busca
        </Button>
      ) : (
        <Button asChild>
          <Link href={pathOf()}>Ver geradores</Link>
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
              {tool === "skadis" && <Badge variant="secondary">beta</Badge>}
            </h1>
            <p>{description[section]}</p>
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
                  <h2>{g}</h2>
                  <Shelf list={entries} ctx={ctx} />
                </section>
              ) : null
            })
          ) : (
            <section className="pb-section">
              <h2>{count(list.length)}</h2>
              <Shelf ctx={ctx} list={list} />
            </section>
          )}
        </div>
      </main>
    </div>
  )
}
