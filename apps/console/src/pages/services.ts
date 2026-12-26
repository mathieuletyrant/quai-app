import { DownloadClientService, type HomeProtocol, type ServiceCheck, type ServiceSetup } from "@quai/api"
import { tell } from "../text.ts"

/**
 * A download client takes a login (a user name and a password) where the other services take a key; so
 * does Maintainerr, whose API has no key (the login of a web server in front of it).
 */
export const takesLogin = (service: HomeProtocol.HomeService) =>
  service === "maintainerr" || DownloadClientService.literals.some((client) => client === service)

/** What each outcome reads as, in a pill. */
const checkLabels: Record<ServiceCheck["outcome"], { readonly en: string; readonly fr: string }> = {
  ok: { en: "Connected", fr: "Connecté" },
  refused: { en: "Key refused", fr: "Clé refusée" },
  unreachable: { en: "Unreachable", fr: "Injoignable" },
  failed: { en: "Error", fr: "Erreur" }
}

/** "Connected · 6.0.4", or the outcome alone; a download client refuses a login, not a key. */
export const checkLabel = (check: ServiceCheck, service: HomeProtocol.HomeService) => {
  const label = check.outcome === "refused" && takesLogin(service)
    ? tell({ en: "Login refused", fr: "Identifiants refusés" })
    : tell(checkLabels[check.outcome])
  return check.version === undefined ? label : `${label} · ${check.version}`
}

/** The Services page's groups, in its order: what fills the library, what downloads, what plays, the VPN. */
export const serviceGroups: ReadonlyArray<
  {
    readonly title: { readonly en: string; readonly fr: string }
    readonly services: ReadonlyArray<HomeProtocol.HomeService>
  }
> = [
  {
    title: { en: "Library", fr: "Bibliothèque" },
    services: ["radarr", "sonarr", "prowlarr", "bazarr", "seerr", "reclaimerr", "maintainerr", "cleanuparr", "spotarr"]
  },
  {
    title: { en: "Downloads", fr: "Téléchargements" },
    services: ["qbittorrent", "transmission", "deluge", "rtorrent"]
  },
  { title: { en: "Media servers", fr: "Serveurs multimédias" }, services: ["jellyfin", "plex", "silo"] },
  { title: { en: "VPN", fr: "VPN" }, services: ["gluetun"] }
]

/** The services by group, each group in its own order; a group none of them is in is left out. */
export const groupedServices = (list: ReadonlyArray<ServiceSetup>) =>
  serviceGroups
    .map((group) => ({
      title: tell(group.title),
      setups: group.services.flatMap((service) => list.filter((setup) => setup.service === service))
    }))
    .filter((group) => group.setups.length > 0)
