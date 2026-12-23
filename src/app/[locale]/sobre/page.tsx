import { InfoPage, infoMetadata } from "../_site/InfoPage"

export const generateMetadata = () => infoMetadata("sobre")

export default function Page() {
  return <InfoPage id="sobre" />
}
