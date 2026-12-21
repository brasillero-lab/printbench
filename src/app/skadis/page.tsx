import { Forward } from "../_library/Forward"

// Saved /skadis/ and /skadis/?part= links; the panel lives at /painel/.
export const metadata = { robots: { index: false } }

export default function Page() {
  return <Forward />
}
