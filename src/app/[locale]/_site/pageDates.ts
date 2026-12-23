import pageDates from "./pageDates.json"

/** The day a public page last changed for its readers, as YYYY-MM-DD. */
export const pageDate = (path: string) => (pageDates as Record<string, { date: string } | undefined>)[path]?.date
