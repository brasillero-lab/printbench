import { useTranslations } from "next-intl"
import Link from "next/link"
import { HugeiconsIcon as Icon } from "@hugeicons/react"
import {
  ArrowLeftRightIcon,
  BookOpen01Icon,
  GithubIcon,
  Globe02Icon,
  RulerIcon,
  TestTube01Icon,
  YoutubeIcon,
} from "@hugeicons/core-free-icons"
import type { ToolId } from "@/components/catalog"
import { Badge } from "@/components/ui/badge"
import { formatMm, formatNumber } from "@/shared/format"
import { PITCH as BIN_PITCH } from "@/tools/gridfinity/core/spec"
import { PITCH as BOARD_PITCH } from "@/tools/opengrid/core/dimensions"
import { ROW_OFFSET, ROW_STEP, SLOT_HEIGHT, SLOT_PITCH, SLOT_WIDTH } from "@/tools/skadis/core/conventions"
import { pathOf, pieces } from "./library"

const measure = (mm: number) => formatMm(mm).replace(" ", "\u00a0")

function GridExample() {
  return (
    <>
      <div className="pb-trays">
        {Array.from({ length: 4 }, (_, i) => (
          <span key={i}>1 × 1</span>
        ))}
      </div>
      <Icon icon={ArrowLeftRightIcon} className="size-5" />
      <div className="pb-trays">
        <span>2 × 2</span>
      </div>
    </>
  )
}

function BoardExample() {
  return (
    <svg viewBox="0 0 224 96" fill="var(--selection)" stroke="currentColor" strokeLinejoin="round">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${8 + i * 36} 3)`}>
          <rect width="36" height="36" rx="4" />
          <path d="M10 4H26L32 10V26L26 32H10L4 26V10Z" fill="var(--card)" />
          <path d="M5 12L11 6H25L31 12" fill="none" opacity=".5" />
        </g>
      ))}
      {[0, 1].map((i) => (
        <g key={i} transform={`translate(${9 + i * 54} 44)`}>
          <rect width="52" height="50" rx="7" />
          <rect x="3" y="3" width="46" height="44" rx="5" opacity=".5" />
        </g>
      ))}
      <path d="M123 3h4v36h-4m0 5h4v50h-4" fill="none" />
      <g fill="var(--foreground)" stroke="none" fontSize="13">
        <text x="139" y="26">
          3 × {measure(BOARD_PITCH)}
        </text>
        <text x="139" y="74">
          2 × {measure(BIN_PITCH)}
        </text>
      </g>
    </svg>
  )
}

function PanelExample() {
  return (
    <svg viewBox="0 0 224 96" stroke="currentColor" fill="var(--selection)">
      <rect x="4" y="23" width="216" height="71" rx="8" />
      <path d="M92 30V17H132V30" fill="none" />
      <text x="112" y="12" fontSize="12" textAnchor="middle" fill="var(--foreground)" stroke="none">
        {measure(SLOT_PITCH)}
      </text>
      {[0, 1, 2].map((row) =>
        Array.from({ length: row === 1 ? 5 : 6 }, (_, i) => (
          <rect
            key={`${row}-${i}`}
            x={12 + i * SLOT_PITCH + (row % 2) * ROW_OFFSET - SLOT_WIDTH / 2}
            y={39 + row * ROW_STEP - SLOT_HEIGHT / 2}
            width={SLOT_WIDTH}
            height={SLOT_HEIGHT}
            rx={SLOT_WIDTH / 2}
            fill={row === 0 && (i === 2 || i === 3) ? "currentColor" : "var(--card)"}
          />
        ))
      )}
    </svg>
  )
}

function CoffeeCup() {
  return (
    <>
      <path d="M125 21H130C142 21 139 35 124 34" fill="none" strokeWidth="3" />
      <path d="M91 17H127V26Q127 36 119 40H99Q91 36 91 26Z" />
      <path d="M96 22H122" strokeLinecap="round" />
      <g className="pb-steam" fill="none" strokeLinecap="round">
        {[102, 110, 118].map((x) => (
          <path key={x} transform={`translate(${x} 0)`} pathLength={1} d="M0 14C4 10 -4 7 0 3" />
        ))}
      </g>
    </>
  )
}

function SofaExample() {
  return (
    <svg viewBox="0 0 224 96" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" fill="var(--selection)">
      <g stroke="var(--muted-foreground)" strokeWidth="1">
        <path d="M34 94V80Q34 48 67 48H157Q190 48 190 80V94" fill="var(--card)" />
        <path d="M41 94V80Q41 55 67 55H157Q183 55 183 80V94" fill="none" strokeDasharray="3 4" />
      </g>
      <rect x="58" y="40" width="108" height="8" rx="2" />
      {[false, true].map((flip) => (
        <g key={String(flip)} transform={flip ? "translate(224 0) scale(-1 1)" : undefined}>
          <path d="M55 40L39 45L43 52L55 48Z" />
          <path d="M37 47L27 61L35 64L42 54Z" />
          <path d="M26 64L24 79H32L34 66Z" />
          <rect x="24" y="82" width="8" height="12" rx="2" />
          <g fill="var(--card)">
            <circle cx="57" cy="44" r="2" />
            <circle cx="40" cy="50" r="2" />
            <circle cx="31" cy="63" r="2" />
            <circle cx="28" cy="80.5" r="2" />
          </g>
        </g>
      ))}
      <CoffeeCup />
    </svg>
  )
}

const badgeClass = "h-8 gap-1.5 px-3 text-xs [&>svg]:size-4!"

function PieceLink({ id, label }: { id: "kit" | "test" | "tray" | "pull" | "sign" | "keychain"; label: string }) {
  const piece = pieces.find((p) => p.id === id)!
  return (
    <Badge asChild variant="outline" className={badgeClass}>
      <Link prefetch={false} href={pathOf(piece)}>
        <Icon icon={id === "tray" || id === "pull" || id === "sign" || id === "keychain" ? RulerIcon : TestTube01Icon} strokeWidth={1.8} aria-hidden="true" />
        {label}
      </Link>
    </Badge>
  )
}

function References({ tool }: { tool: ToolId }) {
  const t = useTranslations("app.intro.links")
  if (tool === "moveis") return <PieceLink id="pull" label={t("pull")} />
  if (tool === "letras") 
    return (
      <>
        <PieceLink id="sign" label={t("sign")} />
        <PieceLink id="keychain" label={t("keychain")} />
      </>
    )
  if (tool === "sofa") return <PieceLink id="tray" label={t("tray")} />
  if (tool === "skadis") return <PieceLink id="test" label={t("test")} />
  const links =
    tool === "gridfinity"
      ? [
          {
            label: t("video"),
            icon: YoutubeIcon,
            href: "https://www.youtube.com/watch?v=ra_9zU-mnl8",
          },
          {
            label: t.rich("wiki", { more: (chunks) => <span className="max-sm:sr-only">{chunks}</span> }),
            icon: BookOpen01Icon,
            href: "https://gridfinity.xyz/",
          },
        ]
      : [
          {
            label: t("site"),
            icon: Globe02Icon,
            href: process.env.NEXT_PUBLIC_OPENGRID_SITE,
          },
          {
            label: t("github"),
            icon: GithubIcon,
            href: process.env.NEXT_PUBLIC_OPENGRID_GITHUB,
          },
        ]
  if (!links.some((link) => link.href)) return <PieceLink id="kit" label={t("kit")} />
  return links.map(
    ({ label, href, icon }) =>
      href && (
        <Badge asChild key={href} variant="outline" className={badgeClass}>
          <a href={href} target="_blank" rel="noopener noreferrer">
            <Icon icon={icon} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
            <span className="sr-only">{t("newTab")}</span>
          </a>
        </Badge>
      )
  )
}

function DrawerExample() {
  return (
    <svg viewBox="0 0 224 96" stroke="currentColor" strokeWidth="1.5" fill="var(--selection)">
      <rect x="6" y="28" width="212" height="64" rx="4" fill="var(--card)" stroke="var(--muted-foreground)" />
      <path d="M41 60V9M183 60V9M41 15H183M48 11L41 15L48 19M176 11L183 15L176 19" fill="none" />
      {[41, 183].map(x => <circle key={x} cx={x} cy="60" r="6" />)}
      <path d="M46 60H36L42 70Q44 74 50 74H174Q180 74 182 70L188 60H178L174 65H50Z" />
    </svg>
  )
}

function LettersExample() {
  return (
    <svg viewBox="0 0 224 96" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" fill="var(--selection)">
      <rect x="22" y="74" width="180" height="16" rx="4" fill="var(--card)" stroke="var(--muted-foreground)" />
      <path d="M44 76L62 24H76L94 76H80L77 66H61L58 76ZM65 54H73L69 41Z" fillRule="evenodd" />
      <path d="M104 24H124Q140 24 140 37Q140 45 133 48Q143 51 143 61Q143 76 126 76H104ZM117 34V45H123Q128 45 128 39.5Q128 34 123 34ZM117 55V66H124Q130 66 130 60.5Q130 55 124 55Z" fillRule="evenodd" />
      <path d="M190 43H176Q174 35 167 35Q157 35 157 50Q157 65 167 65Q174 65 176 57H190Q187 77 167 77Q143 77 143 50Q143 23 167 23Q187 23 190 43Z" transform="translate(6 0)" />
    </svg>
  )
}

const illustrations = {
  letras: LettersExample,
  moveis: DrawerExample,
  gridfinity: GridExample,
  opengrid: BoardExample,
  skadis: PanelExample,
  sofa: SofaExample,
}
/** The system's introduction with its measures, from an `app.intro` translator (hook or server). */
export function introText(t: ReturnType<typeof useTranslations<"app.intro">>, tool: ToolId) {
  if (tool === "gridfinity") return t("gridfinity", { pitch: measure(BIN_PITCH) })
  if (tool === "opengrid") return t("opengrid", { pitch: measure(BOARD_PITCH) })
  if (tool === "skadis") return t("skadis", { width: formatNumber(SLOT_WIDTH), height: measure(SLOT_HEIGHT), pitch: measure(SLOT_PITCH) })
  return t(tool)
}

export function SystemIntro({ tool }: { tool: ToolId }) {
  const t = useTranslations("app.intro")
  const Illustration = illustrations[tool]
  return (
    <div className="pb-explainer">
      <div className="pb-grid-example" aria-hidden="true">
        <Illustration />
      </div>
      <div>
        <p>{introText(t, tool)}</p>
        <div className="pb-reference-badges">
          <References tool={tool} />
        </div>
      </div>
    </div>
  )
}
