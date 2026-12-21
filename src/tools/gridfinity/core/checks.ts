/** Rules switch on the stable id, never on the translated text. */
export interface Check<F extends string = string> {
  id: string
  fields: readonly F[]
  text: string
}

export const texts = (checks: readonly Check[]): string[] => checks.map((c) => c.text)

export const check = <F extends string>(id: string, fields: readonly F[], text: string): Check<F> => ({ id, fields, text })
