import { isHostedCloud } from "@quai/api"
import { tellCount } from "../text.ts"

/** "3 paired · 2 allow Live Activities": how many iPhones are paired, and how many of them allow Live Activities. */
export const pairedText = (paired: number, allowing: number): string => {
  const pairedPart = tellCount(paired, {
    en: [`${paired} paired`, `${paired} paired`],
    fr: [`${paired} associé`, `${paired} associés`]
  })
  const allowingPart = tellCount(allowing, {
    en: [`${allowing} allow Live Activities`, `${allowing} allow Live Activities`],
    fr: [`${allowing} autorise les Activités en direct`, `${allowing} autorisent les Activités en direct`]
  })
  return `${pairedPart} · ${allowingPart}`
}

/**
 * The Quai Cloud address to type in the app with the code, when it isn't the hosted one, which the app fills in.
 * The last of the link's, the one from outside, works at home and away; behind a proxy that wants access headers,
 * which only the QR code carries, the first, the one at home.
 */
export const cloudAddressToType = (link: string, needsHeaders: boolean): string | undefined => {
  const addresses = new URL(link).searchParams.getAll("url")
  const address = needsHeaders ? addresses[0] : addresses.at(-1)
  return address === undefined || isHostedCloud({ url: address }) ? undefined : address
}

/**
 * The pairing link with the console's addresses (`console=…`), for the app's "Open the console":
 * the link comes from Quai Cloud, which serves no console. First the address the console was
 * opened at, then Quai Home's public one (`QUAI_CONSOLE_PUBLIC_URL`) when it's another: the app
 * opens the first that answers, so the local one at home and the public one when out.
 */
export const withConsoleAddresses = (link: string, origin: string, publicUrl: string | undefined): string => {
  const addresses = [origin, ...(publicUrl === undefined ? [] : [publicUrl])]
    .map((url) => url.replace(/\/+$/, ""))
    .filter((url, index, all) => all.indexOf(url) === index)
  const params = addresses.map((url) => `console=${encodeURIComponent(url)}`).join("&")
  return `${link}${link.includes("?") ? "&" : "?"}${params}`
}
