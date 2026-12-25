import type { ToolId } from "@/components/catalog"

export function ToolIcon({ tool, className = "size-4.5" }: { tool: ToolId; className?: string }) {
  switch (tool) {
    case "gridfinity":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={className}>
          <rect x="2.5" y="3" width="15" height="14" rx="2" />
          <path d="M9.5 3v14M9.5 10h8" />
        </svg>
      )
    case "moveis":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={className}>
          <rect x="2" y="3" width="16" height="14" rx="2" />
          <path d="M2 10h16M8 6h4M8 13h4" strokeLinecap="round" />
        </svg>
      )
    case "letras":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={className}>
          <path d="M5.5 13.5L10 3.5l4.5 10M7 10.5h6M3 17h14" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case "sofa":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={className}>
          <path d="M3 10.5V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3.5" />
          <path d="M2 10.5h16v4a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14.5v-4Z" />
          <path d="M4.5 16v1.5M15.5 16v1.5" strokeLinecap="round" />
        </svg>
      )
    case "opengrid":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={className}>
          <polygon points="6.5,2.5 13.5,2.5 17.5,6.5 17.5,13.5 13.5,17.5 6.5,17.5 2.5,13.5 2.5,6.5" />
          <rect x="7" y="7" width="6" height="6" rx="1" />
        </svg>
      )
    case "skadis":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={className}>
          <rect x="2.5" y="2.5" width="15" height="15" rx="2" />
          <path d="M7 6v3M13 6v3M10 11v3M7 13v1.5M13 13v1.5" strokeLinecap="round" />
        </svg>
      )
  }
}
