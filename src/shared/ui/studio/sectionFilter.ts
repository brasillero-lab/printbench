export type Section = {
  key: string
  name: string
  text: string
  modified: boolean
  invalid: boolean
}

export function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
}

export function filterSections(
  sections: readonly Section[],
  query: string,
  changed: boolean
) {
  const words = normalize(query.trim()).split(/\s+/)
  return sections.filter(
    (s) =>
      (!changed || s.modified) && words.every((word) => s.text.includes(word))
  )
}

export function emptyFilterMessage(query: string, changed: boolean) {
  if (!query.trim()) return "Nenhuma seção alterada."
  return changed
    ? "Nenhuma seção alterada corresponde à busca."
    : "Nenhuma seção encontrada."
}
