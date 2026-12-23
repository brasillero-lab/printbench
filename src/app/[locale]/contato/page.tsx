import { InfoPage, infoMetadata } from "../_site/InfoPage"

export const generateMetadata = () => infoMetadata("contato")

export default function Page() {
  return <InfoPage id="contato" />
}
