import { type HomeProtocol, say } from "@quai/api"
import { Clock, Effect } from "effect"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import { rpcPath as delugeRpcPath } from "./deluge.ts"
import type { Integration } from "./Integration.ts"
import { jsonRpcBody } from "./jsonRpc.ts"
import { rpcPath as nzbgetRpcPath } from "./nzbget.ts"
import { rpcPath as rtorrentRpcPath } from "./rtorrent.ts"
import { spotarrStatusRead } from "./spotarr.ts"
import { xmlRpcCall } from "./xmlRpc.ts"

/** How to ask each service whether it's up: a status endpoint that needs its key, every minute. */
export const probes: Record<
  HomeProtocol.HomeService,
  { readonly title: string; readonly path: string; readonly body?: unknown }
> = {
  radarr: { title: "Radarr", path: "/api/v3/system/status" },
  sonarr: { title: "Sonarr", path: "/api/v3/system/status" },
  prowlarr: { title: "Prowlarr", path: "/api/v1/system/status" },
  qbittorrent: { title: "qBittorrent", path: "/api/v2/app/version" },
  // Its RPC reads by POST: its version, which needs its login.
  transmission: {
    title: "Transmission",
    path: "/transmission/rpc",
    body: { method: "session-get", arguments: { fields: ["version"] } }
  },
  // Its Web UI's JSON-RPC: the daemon's version, which needs its password.
  deluge: { title: "Deluge", path: delugeRpcPath, body: jsonRpcBody("daemon.get_version") },
  // Its XML-RPC, by POST.
  rtorrent: { title: "rTorrent", path: rtorrentRpcPath, body: xmlRpcCall("system.client_version", []) },
  // Its JSON-RPC, by POST: its version, which needs its login.
  nzbget: { title: "NZBGet", path: nzbgetRpcPath, body: jsonRpcBody("version") },
  // Public: answers without the key.
  sabnzbd: { title: "SABnzbd", path: "/api?mode=version&output=json" },
  // Public: answers without the key.
  jellyfin: { title: "Jellyfin", path: "/System/Info/Public" },
  // Public: answers without the token.
  plex: { title: "Plex", path: "/identity" },
  // Public: answers without the key.
  silo: { title: "Silo", path: "/api/v2/system/info" },
  // Needs the `system:read` scope; without it Reclaimerr answers 403, which still says it's up.
  reclaimerr: { title: "Reclaimerr", path: "/api/v1/system" },
  // Its API takes no key.
  maintainerr: { title: "Maintainerr", path: "/api/app/status" },
  // Public: answers without the key.
  seerr: { title: "Seerr", path: "/api/v1/status" },
  // Public: answers without the key.
  cleanuparr: { title: "Cleanuparr", path: "/health" },
  // Its VPN's status: a 401 (a key its role refuses) still says it's up.
  gluetun: { title: "Gluetun", path: "/v1/vpn/status" },
  // Needs the key; a 401 still says it's up.
  bazarr: { title: "Bazarr", path: "/api/system/status" },
  // Its RPC reads by POST. Needs the token; a 401 still says it's up.
  spotarr: { title: "Spotarr", path: spotarrStatusRead.path, body: spotarrStatusRead.body }
}

export const healthWatchId = (service: HomeProtocol.HomeService) => `health:${service}`

/** A service failing since `since`: an alert for each iPhone once it fails for that iPhone's minutes. */
const down = (service: HomeProtocol.HomeService, since: number): AlertState =>
  alertState("serviceDown", service, [{
    what: "down",
    title: say("health.notAnswering", { title: probes[service].title }),
    over: say("health.answersAgain", { title: probes[service].title }),
    measure: { _tag: "FailingSince", since }
  }])

const up = (service: HomeProtocol.HomeService): AlertState => alertState("serviceDown", service, [])

/**
 * Turns answers into conditions: a service failing since its first failure of the streak (said at
 * each failure, and at each tick, so an iPhone's minutes are reached as time passes), and up on
 * the first answer after a streak, and on the first answer at all, which ends one left from
 * before a restart.
 */
export const makeHealthState = () => {
  const failingSince = new Map<HomeProtocol.HomeService, number>()
  const seen = new Set<HomeProtocol.HomeService>()
  const failing = (): ReadonlyArray<AlertState> => [...failingSince].map(([service, since]) => down(service, since))
  return {
    observe: (service: HomeProtocol.HomeService, isUp: boolean, now: number): ReadonlyArray<AlertState> => {
      const first = !seen.has(service)
      seen.add(service)
      if (isUp) return failingSince.delete(service) || first ? [up(service)] : []
      if (!failingSince.has(service)) failingSince.set(service, now)
      return [down(service, failingSince.get(service) ?? now)]
    },
    failing
  }
}

/**
 * Quai's own checks of the services Quai Home reaches, every minute while an iPhone has the Service
 * down alert on. A 5xx or a failed read counts as down. While no home is connected, nothing is checked.
 */
export const health = Effect.sync((): Integration => {
  const state = makeHealthState()
  return {
    service: "quai",
    alertWatcher: {
      watches: (context) =>
        context.alerts.serviceDown.enabled
          ? context.services.map((service) => {
            const { body, path } = probes[service]
            return {
              id: healthWatchId(service),
              service,
              path,
              ...(body === undefined ? {} : { body }),
              everySeconds: 60
            }
          })
          : [],
      // Answers 403 without a session (qBittorrent) still prove it's up.
      read: ({ watch, status }) =>
        Effect.map(Clock.currentTimeMillis, (now) => state.observe(watch.service, status < 500, now)),
      failed: (watch) => Effect.map(Clock.currentTimeMillis, (now) => state.observe(watch.service, false, now)),
      tick: () => Effect.sync(state.failing)
    },
    actions: {}
  }
})
