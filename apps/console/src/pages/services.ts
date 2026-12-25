import { DownloadClientService, type HomeProtocol, type ServiceCheck, type ServiceSetup } from "@quai/api"

/**
 * A download client takes a login (a user name and a password) where the other services take a key; so
 * does Maintainerr, whose API has no key (the login of a web server in front of it).
 */
export const takesLogin = (service: HomeProtocol.HomeService) =>
  service === "maintainerr" || DownloadClientService.literals.some((client) => client === service)

/** What each outcome reads as, in a pill. */
const checkLabels: Record<ServiceCheck["outcome"], string> = {
  ok: "Connected",
  refused: "Key refused",
  unreachable: "Unreachable",
  failed: "Error"
}

/** "Connected · 6.0.4", or the outcome alone; a download client refuses a login, not a key. */
export const checkLabel = (check: ServiceCheck, service: HomeProtocol.HomeService) => {
  const label = check.outcome === "refused" && takesLogin(service) ? "Login refused" : checkLabels[check.outcome]
  return check.version === undefined ? label : `${label} · ${check.version}`
}

/** The Services page's groups, in its order: what fills the library, what downloads, what plays, the VPN. */
export const serviceGroups: ReadonlyArray<
  { readonly title: string; readonly services: ReadonlyArray<HomeProtocol.HomeService> }
> = [
  {
    title: "Library",
    services: ["radarr", "sonarr", "prowlarr", "bazarr", "seerr", "reclaimerr", "maintainerr", "cleanuparr", "spotarr"]
  },
  { title: "Downloads", services: ["qbittorrent", "transmission", "deluge", "rtorrent"] },
  { title: "Media servers", services: ["jellyfin", "plex", "silo"] },
  { title: "VPN", services: ["gluetun"] }
]

/** The services by group, each group in its own order; a group none of them is in is left out. */
export const groupedServices = (list: ReadonlyArray<ServiceSetup>) =>
  serviceGroups
    .map((group) => ({
      title: group.title,
      setups: group.services.flatMap((service) => list.filter((setup) => setup.service === service))
    }))
    .filter((group) => group.setups.length > 0)
