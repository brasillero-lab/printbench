import { InfoPage, infoMetadata } from "../_site/InfoPage"

export const generateMetadata = () => infoMetadata("aviso-legal")

export default function Page() {
  return <InfoPage id="aviso-legal" />
}
