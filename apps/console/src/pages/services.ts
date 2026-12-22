import { DownloadClientService, type HomeProtocol, LibraryService, type ServiceCheck } from "@quai/api"

/** A download client takes a login (a user name and a password) where the other services take a key. */
export const takesLogin = (service: HomeProtocol.HomeService) =>
  DownloadClientService.literals.some((client) => client === service)

/** Radarr and Sonarr take, with their key, the login of a web server in front of them (a seedbox's). */
export const takesWebLogin = (service: HomeProtocol.HomeService) =>
  LibraryService.literals.some((library) => library === service)

/** What each outcome reads as, in a pill. */
const checkLabels: Record<ServiceCheck["outcome"], string> = {
  ok: "Connected",
  refused: "Key refused",
  unreachable: "Unreachable",
  failed: "Error"
}

/**
 * "Connected · 6.0.4", or the outcome alone; a download client refuses a login, not a key, and so
 * does a web server in front of Radarr or Sonarr.
 */
export const checkLabel = (check: ServiceCheck, service: HomeProtocol.HomeService) => {
  const login = check.refused === "login" || takesLogin(service)
  const label = check.outcome === "refused" && login ? "Login refused" : checkLabels[check.outcome]
  return check.version === undefined ? label : `${label} · ${check.version}`
}
