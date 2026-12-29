import {
  type DockerSetup,
  type HomeProtocol,
  journalSourceNames,
  type ServiceCheck,
  type ServiceSetup,
  takesLogin
} from "@quai/api"
import { tell, type TextKey } from "../text.ts"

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

/** Docker's line on the Services page: not set, why it doesn't answer, or the services whose container it found. */
export const dockerLine = (docker: DockerSetup) =>
  docker.state === "notSet"
    ? tell("services.docker.notSet")
    : docker.state === "notAnswering"
    ? tell("services.docker.notAnswering", { reason: docker.reason ?? "" })
    : docker.services.length === 0
    ? tell("services.docker.noContainer")
    : tell("services.docker.containers", {
      services: docker.services.map((service) => journalSourceNames[service]).join(", ")
    })
