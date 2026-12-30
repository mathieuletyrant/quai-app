import {
  type DockerSetup,
  DownloadClientService,
  type EnvironmentSetting,
  type HomeProtocol,
  instanceIdsOf,
  instanceName,
  type ServiceCheck,
  type ServiceSetup,
  takesLogin,
  variableOf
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

/** An instance's name (GLOSSARY): the user's, else its service's with its number. */
export const setupName = (setup: Pick<ServiceSetup, "id" | "instance">) => instanceName(setup.id, setup.instance?.name)

/**
 * Another instance (GLOSSARY) of each download client of `setups` that is set, ready to be set up:
 * under its first free number, so the others keep theirs. None once a client has all it can.
 */
export const nextInstances = (setups: ReadonlyArray<ServiceSetup>): ReadonlyArray<ServiceSetup> =>
  DownloadClientService.literals.flatMap((service): ReadonlyArray<ServiceSetup> => {
    const instances = setups.filter((setup) => setup.service === service)
    if (instances.length === 0 || instances.some((setup) => setup.source === "none")) return []
    const id = instanceIdsOf(service).find((free) => !instances.some((setup) => setup.id === free))
    return id === undefined ? [] : [{
      service,
      id,
      source: "none",
      hasSecret: false,
      instance: { filesOnAnotherServer: false },
      instanceFromEnvironment: [],
      accessHeaderNames: [],
      accessHeadersFromEnvironment: false,
      web: {},
      webFromEnvironment: []
    }]
  })

/** What a setting Quai Home's environment holds says under it: the variable to change. None for one this page sets. */
export const setByVariableHint = (setup: ServiceSetup, setting: EnvironmentSetting) => {
  const environmentSettings: ReadonlyArray<EnvironmentSetting> = [
    ...setup.instanceFromEnvironment,
    ...setup.webFromEnvironment,
    ...(setup.accessHeadersFromEnvironment ? ["accessHeaders"] as const : [])
  ]
  return environmentSettings.includes(setting)
    ? tell("services.setByVariable", { variable: variableOf(setup.id, setting) })
    : undefined
}

/** Docker's line on the Services page: not set, why it doesn't answer, or the services whose container it found. */
export const dockerLine = (docker: DockerSetup, list: ReadonlyArray<ServiceSetup> = []) =>
  docker.state === "notSet"
    ? tell("services.docker.notSet")
    : docker.state === "notAnswering"
    ? tell("services.docker.notAnswering", { reason: docker.reason ?? "" })
    : docker.services.length === 0
    ? tell("services.docker.noContainer")
    : tell("services.docker.containers", {
      services: docker.services.map((id) => setupName(list.find((setup) => setup.id === id) ?? { id })).join(", ")
    })
