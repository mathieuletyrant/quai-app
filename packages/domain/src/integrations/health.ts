import { type HomeProtocol, type InstanceId, say, serviceOf } from "@quai/api"
import { Clock, Effect } from "effect"
import { aboutInstance, type AlertState, alertState } from "../alerts/Alerts.ts"
import { type HomeInstances, nameIn, toldApart } from "../home/Instances.ts"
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
  { readonly path: string; readonly body?: unknown }
> = {
  radarr: { path: "/api/v3/system/status" },
  sonarr: { path: "/api/v3/system/status" },
  prowlarr: { path: "/api/v1/system/status" },
  qbittorrent: { path: "/api/v2/app/version" },
  // Its RPC reads by POST: its version, which needs its login.
  transmission: {
    path: "/transmission/rpc",
    body: { method: "session-get", arguments: { fields: ["version"] } }
  },
  // Its Web UI's JSON-RPC: the daemon's version, which needs its password.
  deluge: { path: delugeRpcPath, body: jsonRpcBody("daemon.get_version") },
  // Its XML-RPC, by POST.
  rtorrent: { path: rtorrentRpcPath, body: xmlRpcCall("system.client_version", []) },
  // Its JSON-RPC, by POST: its version, which needs its login.
  nzbget: { path: nzbgetRpcPath, body: jsonRpcBody("version") },
  // Public: answers without the key.
  sabnzbd: { path: "/api?mode=version&output=json" },
  // Public: answers without the key.
  jellyfin: { path: "/System/Info/Public" },
  // Public: answers without the token.
  plex: { path: "/identity" },
  // Public: answers without the key.
  silo: { path: "/api/v2/system/info" },
  // Needs the `system:read` scope; without it Reclaimerr answers 403, which still says it's up.
  reclaimerr: { path: "/api/v1/system" },
  // Its API takes no key.
  maintainerr: { path: "/api/app/status" },
  // Public: answers without the key.
  seerr: { path: "/api/v1/status" },
  // Public: answers without the key.
  cleanuparr: { path: "/health" },
  // Its VPN's status: a 401 (a key its role refuses) still says it's up.
  gluetun: { path: "/v1/vpn/status" },
  // Needs the key; a 401 still says it's up.
  bazarr: { path: "/api/system/status" },
  // Its RPC reads by POST. Needs the token; a 401 still says it's up.
  spotarr: { path: spotarrStatusRead.path, body: spotarrStatusRead.body }
}

export const healthWatchId = (service: InstanceId) => `health:${service}`

/** A service failing since `since`: an alert for each iPhone once it fails for that iPhone's minutes. */
const down = (id: InstanceId, since: number, home: Pick<HomeInstances, "instances">): AlertState => {
  const title = nameIn(home, id)
  return alertState("serviceDown", id, [{
    what: "down",
    title: say("health.notAnswering", { title }),
    over: say("health.answersAgain", { title }),
    ...aboutInstance(id, toldApart(home, id)),
    measure: { _tag: "FailingSince", since }
  }])
}

const up = (id: InstanceId): AlertState => alertState("serviceDown", id, [])

/**
 * Turns answers into conditions: a service failing since its first failure of the streak (said at
 * each failure, and at each tick, so an iPhone's minutes are reached as time passes), and up on
 * the first answer after a streak, and on the first answer at all, which ends one left from
 * before a restart. Each instance (GLOSSARY) of a service is its own; one the home no longer
 * reaches is forgotten.
 */
export const makeHealthState = () => {
  const failingSince = new Map<InstanceId, number>()
  const seen = new Set<InstanceId>()
  return {
    observe: (
      id: InstanceId,
      isUp: boolean,
      now: number,
      home: Pick<HomeInstances, "instances"> = {}
    ): ReadonlyArray<AlertState> => {
      const first = !seen.has(id)
      seen.add(id)
      if (isUp) return failingSince.delete(id) || first ? [up(id)] : []
      if (!failingSince.has(id)) failingSince.set(id, now)
      return [down(id, failingSince.get(id) ?? now, home)]
    },
    failing: (home: HomeInstances): ReadonlyArray<AlertState> => {
      for (const id of failingSince.keys()) if (!home.services.includes(id)) failingSince.delete(id)
      return [...failingSince].map(([id, since]) => down(id, since, home))
    }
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
          ? context.services.map((id) => {
            const { body, path } = probes[serviceOf(id)]
            return {
              id: healthWatchId(id),
              service: id,
              path,
              ...(body === undefined ? {} : { body }),
              everySeconds: 60
            }
          })
          : [],
      // Answers 403 without a session (qBittorrent) still prove it's up.
      read: ({ watch, status }, context) =>
        Effect.map(Clock.currentTimeMillis, (now) => state.observe(watch.service, status < 500, now, context)),
      failed: (watch, _reason, context) =>
        Effect.map(Clock.currentTimeMillis, (now) => state.observe(watch.service, false, now, context)),
      tick: (context) => Effect.sync(() => state.failing(context))
    },
    actions: {}
  }
})
