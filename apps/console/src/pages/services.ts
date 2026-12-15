import { DownloadClientService, type HomeProtocol, type ServiceCheck } from "@quai/api"

/** A download client takes a login (a user name and a password) where the other services take a key. */
export const takesLogin = (service: HomeProtocol.HomeService) =>
  DownloadClientService.literals.some((client) => client === service)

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
