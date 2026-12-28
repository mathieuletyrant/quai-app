import { DownloadClientService, type HomeProtocol, type ServiceCheck, type ServiceSetup } from "@quai/api"
import { tell, type TextKey } from "../text.ts"

/**
 * A download client takes a login (a user name and a password) where the other services take a key, but
 * SABnzbd, which takes a key; so does Maintainerr, whose API has no key (the login of a web server in front of it).
 */
export const takesLogin = (service: HomeProtocol.HomeService) =>
  service === "maintainerr" ||
  (service !== "sabnzbd" && DownloadClientService.literals.some((client) => client === service))

/** What each outcome reads as, in a pill. */
const checkLabels: Record<ServiceCheck["outcome"], TextKey> = {
  ok: "services.check.ok",
  refused: "services.check.refused",
  unreachable: "services.check.unreachable",
  failed: "services.check.failed"
}

/** "Connected · 6.0.4", or the outcome alone; a download client refuses a login, not a key. */
export const checkLabel = (check: ServiceCheck, service: HomeProtocol.HomeService) => {
  const label = check.outcome === "refused" && takesLogin(service)
    ? tell("services.check.loginRefused")
    : tell(checkLabels[check.outcome])
  return check.version === undefined ? label : `${label} · ${check.version}`
}

/** The Services page's groups, in its order: what fills the library, what downloads, what plays, the VPN. */
export const serviceGroups: ReadonlyArray<
  {
    readonly title: TextKey
    readonly services: ReadonlyArray<HomeProtocol.HomeService>
  }
> = [
  {
    title: "services.group.library",
    services: ["radarr", "sonarr", "prowlarr", "bazarr", "seerr", "reclaimerr", "maintainerr", "cleanuparr", "spotarr"]
  },
  {
    title: "services.group.downloads",
    services: ["qbittorrent", "transmission", "deluge", "rtorrent", "sabnzbd", "nzbget"]
  },
  { title: "services.group.mediaServers", services: ["jellyfin", "plex", "silo"] },
  { title: "services.group.vpn", services: ["gluetun"] }
]

/** The services by group, each group in its own order; a group none of them is in is left out. */
export const groupedServices = (list: ReadonlyArray<ServiceSetup>) =>
  serviceGroups
    .map((group) => ({
      title: tell(group.title),
      setups: group.services.flatMap((service) => list.filter((setup) => setup.service === service))
    }))
    .filter((group) => group.setups.length > 0)
