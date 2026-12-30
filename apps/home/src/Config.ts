import {
  DownloadClientService,
  type HomeProtocol,
  type InstanceId,
  instanceIds,
  instanceIdsOf,
  instanceName,
  isLaterInstance,
  serviceOf,
  takesLogin,
  variableOf,
  variablePrefix,
  type WebAddresses
} from "@quai/api"
import { type InstanceInfo, plainAddress } from "@quai/domain/home/Instances.ts"
import { type AccessHeader, parseAccessHeaders } from "@quai/domain/PublicAccess.ts"
import { Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { InvalidInstance } from "./Errors.ts"

export interface ServiceEndpoint {
  readonly url: string
  readonly apiKey: Redacted.Redacted<string>
}

/** A download client's: it takes a login, which it may do without, rather than a key. */
export interface LoginEndpoint {
  readonly url: string
  readonly username: string | null
  readonly password: Redacted.Redacted<string> | null
}

/** What the environment says of an instance: its name, whether its files are on another server. */
export type EnvironmentInstance = Pick<InstanceInfo, "name" | "filesOnAnotherServer">

/** Every instance (GLOSSARY) of the download clients: those with a name of their own, or files on another server. */
const downloadInstances = DownloadClientService.literals.flatMap(instanceIdsOf)

/** "true" or "false" as a variable says it; undefined when it isn't set, or set empty. */
const yesOrNo = (variable: string) =>
  Effect.gen(function*() {
    const text = Option.getOrElse(yield* Config.option(Config.String(variable)), () => "").trim().toLowerCase()
    if (text === "") return undefined
    if (["true", "1", "yes", "on"].includes(text)) return true
    if (["false", "0", "no", "off"].includes(text)) return false
    return yield* new InvalidInstance({ message: `${variable} is true or false, not "${text}"` })
  })

/**
 * What the environment says of each download client's instances: `QUAI_QBITTORRENT_2_NAME` and
 * `QUAI_QBITTORRENT_2_FILES_ON_ANOTHER_SERVER`.
 */
const instancesFromEnvironment = Effect.gen(function*() {
  const instances: Partial<Record<InstanceId, EnvironmentInstance>> = {}
  for (const id of downloadInstances) {
    const name = Option.getOrElse(yield* Config.option(Config.String(variableOf(id, "name"))), () => "").trim()
    const filesOnAnotherServer = yield* yesOrNo(variableOf(id, "filesOnAnotherServer"))
    if (name === "" && filesOnAnotherServer === undefined) continue
    instances[id] = {
      ...(name === "" ? {} : { name }),
      ...(filesOnAnotherServer === undefined ? {} : { filesOnAnotherServer })
    }
  }
  return instances
})

/**
 * The instance among `otherInstances` that has this one's address, of the same service, or its name: no two do. Every
 * torrent would be there twice, or no one could tell which is which.
 */
export const clashOf = (
  id: InstanceId,
  instance: InstanceInfo,
  otherInstances: Partial<Record<InstanceId, InstanceInfo>>
) => {
  const otherIds = (Object.keys(otherInstances) as Array<InstanceId>).filter((otherId) => otherId !== id)
  const idWithAddress = instance.address === undefined
    ? undefined
    : otherIds.find((otherId) =>
      serviceOf(otherId) === serviceOf(id) && otherInstances[otherId]?.address === instance.address
    )
  if (idWithAddress !== undefined) return { same: "address", as: idWithAddress } as const
  const lowerCaseName = instanceName(id, instance.name).toLowerCase()
  const idWithName = otherIds.find((otherId) =>
    instanceName(otherId, otherInstances[otherId]?.name).toLowerCase() === lowerCaseName
  )
  return idWithName === undefined ? undefined : { same: "name", as: idWithName } as const
}

/**
 * Two instances the environment sets with one address or one name stop Quai Home at startup, as malformed
 * access headers do.
 */
const checkInstances = (endpoints: Endpoints, instances: Partial<Record<InstanceId, EnvironmentInstance>>) => {
  const checkedInstances: Partial<Record<InstanceId, InstanceInfo>> = {}
  for (const id of downloadInstances) {
    const endpoint = endpointAt(endpoints, id)
    if (endpoint === null) continue
    const instance = { ...instances[id], address: plainAddress(endpoint.url) ?? endpoint.url }
    const clash = clashOf(id, instance, checkedInstances)
    if (clash !== undefined) {
      const [variables, clashingVariables] = [variablePrefix(id), variablePrefix(clash.as)]
      return Effect.fail(
        new InvalidInstance({
          message: `QUAI_${variables}_* has the same ${clash.same} as QUAI_${clashingVariables}_*`
        })
      )
    }
    checkedInstances[id] = instance
  }
  return Effect.void
}

/**
 * Each service's access headers, from its `QUAI_<SERVICE>_HEADERS`. Malformed ones stop Quai Home at
 * startup: a service called without them would only say "Error".
 */
const accessHeadersFromEnvironment = Effect.gen(function*() {
  const accessHeaders: Partial<Record<InstanceId, ReadonlyArray<AccessHeader>>> = {}
  for (const id of instanceIds) {
    const variable = variableOf(id, "accessHeaders")
    const headersText = yield* Config.option(Config.String(variable))
    const headers = Option.isSome(headersText) ? yield* parseAccessHeaders(headersText.value, variable) : []
    if (headers.length > 0) accessHeaders[id] = headers
  }
  return accessHeaders
})

/** Each instance's web addresses, from its `QUAI_<SERVICE>_WEB_URL` and `_PUBLIC_URL`. */
const webAddressesFromEnvironment = Effect.gen(function*() {
  const webAddresses: Partial<Record<InstanceId, WebAddresses>> = {}
  for (const id of instanceIds) {
    const webUrl = webAddressOf(yield* Config.option(Config.String(variableOf(id, "webUrl"))))
    const publicUrl = webAddressOf(yield* Config.option(Config.String(variableOf(id, "publicUrl"))))
    if (webUrl !== undefined || publicUrl !== undefined) {
      webAddresses[id] = {
        ...(webUrl === undefined ? {} : { webUrl }),
        ...(publicUrl === undefined ? {} : { publicUrl })
      }
    }
  }
  return webAddresses
})

/**
 * Everything Quai Home reads from `QUAI_*` environment variables. A service set here (URL, and key
 * where it needs one) wins over the console's Services page (`ServiceSettings`); one left unset can
 * be set there.
 */
export class HomeConfig extends Context.Service<HomeConfig, {
  /** The cloud's endpoint for homes, `ws://` or `wss://`. Unset, Quai Home runs without a Cloud. */
  readonly cloudUrl: string | null
  /**
   * Where the iPhone app reaches the Cloud at home, for the pairing QR code, when `cloudUrl` is an
   * address only Quai Home reaches (a container name). Unset, `cloudUrl` in http(s).
   */
  readonly cloudAppUrl: string | null
  /** Where the console is reached from outside the home (`QUAI_CONSOLE_PUBLIC_URL`), for the app's "Open the console". */
  readonly consolePublicUrl: string | null
  /** The console's password. Unset, the console stays locked and says to set it. */
  readonly password: Redacted.Redacted<string> | null
  /** The built console Quai Home serves (set in the image). */
  readonly consoleDir: string | null
  /** Port of the local webhook receiver and `/health`. */
  readonly port: number
  /** Where the home key and the home's documents live. */
  readonly dataDir: string
  /**
   * Where the downloads are mounted, read-only, at the path the download client has them: the only folder
   * Free up space looks at (`QUAI_DOWNLOADS_DIR`, default `/downloads`).
   */
  readonly downloadsDir: string
  /**
   * Where the machine's `/proc/1/net` is mounted, read-only, for the Machine tile's network
   * (`QUAI_MACHINE_NET_DIR`, default `/machine/net`).
   */
  readonly machineNetDir: string
  /**
   * Where Quai Home asks Docker for the containers and a restart (`QUAI_DOCKER_URL`): a socket
   * proxy that lets only those two through, never Docker's socket. Not set: no Restart.
   */
  readonly dockerUrl: string | null
  /** How Radarr and Sonarr reach Quai Home, for the webhooks it sets up in them. */
  readonly internalUrl: string | null
  readonly radarr: ServiceEndpoint | null
  readonly sonarr: ServiceEndpoint | null
  readonly qbittorrent: LoginEndpoint | null
  /** Transmission: its RPC's user name and password, when it asks for them. */
  readonly transmission: LoginEndpoint | null
  /** Deluge's Web UI: its password alone. */
  readonly deluge: LoginEndpoint | null
  /** rTorrent's XML-RPC: the login of the web server in front of it, when it asks for one. */
  readonly rtorrent: LoginEndpoint | null
  /** SABnzbd: its API key, from Config > General > Security. */
  readonly sabnzbd: ServiceEndpoint | null
  /** NZBGet: its control login (`ControlUsername`, `ControlPassword`), when it asks for one. */
  readonly nzbget: LoginEndpoint | null
  readonly jellyfin: ServiceEndpoint | null
  /** Plex: its key is the owner's token (`X-Plex-Token`). */
  readonly plex: ServiceEndpoint | null
  /** Silo: an administrator's API key (`sa_…`), from its Admin → Sign-in & Security → API Keys. */
  readonly silo: ServiceEndpoint | null
  /** Reclaimerr's external API: a token from its Settings > Integrations, with `candidates:manage`. */
  readonly reclaimerr: ServiceEndpoint | null
  /**
   * Maintainerr: its API takes no key, its address is enough. A login is the one of the web server in
   * front of it, when it asks for one.
   */
  readonly maintainerr: LoginEndpoint | null
  /** Seerr (Jellyseerr, Overseerr): its API key, from Settings > General. */
  readonly seerr: ServiceEndpoint | null
  /** Cleanuparr: its API key, from Settings > Account. */
  readonly cleanuparr: ServiceEndpoint | null
  /** Prowlarr: read for the alerts only (is it up, what its System > Status reports). */
  readonly prowlarr: ServiceEndpoint | null
  /** Gluetun's control server: the key of the role its `config.toml` gives Quai (`X-API-Key`). */
  readonly gluetun: ServiceEndpoint | null
  /** Bazarr: its API key, from Settings > General > Security. */
  readonly bazarr: ServiceEndpoint | null
  /** Spotarr: its API token, from its Settings > Access. */
  readonly spotarr: ServiceEndpoint | null
  /** The download clients' instances after the first: `QUAI_QBITTORRENT_2_URL`, its login or its key. */
  readonly laterInstances: Partial<Record<InstanceId, ServiceEndpoint | LoginEndpoint>>
  /** What the environment says of each instance: each setting set here wins over the Services page. */
  readonly instances: Partial<Record<InstanceId, EnvironmentInstance>>
  /**
   * The web addresses the environment gives (`QUAI_RADARR_WEB_URL`, `QUAI_RADARR_PUBLIC_URL`…):
   * where an iPhone opens each service's site. Each one set here wins over the Services page, which
   * can still set the other.
   */
  readonly webAddresses: Partial<Record<InstanceId, WebAddresses>>
  /**
   * A service's address set without its key (`QUAI_RADARR_URL` alone): not configured, but what the
   * console's Services page fills in, so only the key is pasted.
   */
  readonly suggestedUrls: Partial<Record<InstanceId, string>>
  /**
   * The access headers of a service behind a reverse proxy (`QUAI_RADARR_HEADERS`…): sent with every call
   * Quai Home makes to it, wherever its address and key are set. They never leave Quai Home.
   */
  readonly accessHeaders: Partial<Record<InstanceId, ReadonlyArray<AccessHeader>>>
}>()("quai-home/HomeConfig") {
  static readonly layer = Layer.effect(
    HomeConfig,
    Effect.gen(function*() {
      const opt = (name: string) => Config.option(Config.String(name))
      const secret = (name: string) => Config.option(Config.Redacted(name))
      const nonEmpty = (value: Option.Option<string>) =>
        Option.filter(Option.map(value, (text) => text.trim()), (text) => text !== "")
      const endpoint = (prefix: string) =>
        Effect.gen(function*() {
          const url = nonEmpty(yield* opt(`QUAI_${prefix}_URL`))
          const apiKey = yield* secret(`QUAI_${prefix}_API_KEY`)
          return Option.isSome(url) && Option.isSome(apiKey)
            ? { url: trimSlash(url.value), apiKey: apiKey.value }
            : null
        })
      const suggestedUrls: Partial<Record<InstanceId, string>> = {}
      for (const id of instanceIds.filter((id) => !takesLogin(serviceOf(id)))) {
        const prefix = variablePrefix(id)
        const url = yield* opt(`QUAI_${prefix}_URL`)
        const apiKey = yield* opt(`QUAI_${prefix}_API_KEY`)
        if (Option.isSome(url) && url.value.trim() !== "" && Option.isNone(apiKey)) {
          suggestedUrls[id] = trimSlash(url.value.trim())
        }
      }
      const login = (prefix: string) =>
        Effect.gen(function*() {
          const url = nonEmpty(yield* opt(`QUAI_${prefix}_URL`))
          const username = yield* opt(`QUAI_${prefix}_USERNAME`)
          const password = yield* secret(`QUAI_${prefix}_PASSWORD`)
          return Option.isSome(url)
            ? { url: trimSlash(url.value), username: Option.getOrNull(username), password: Option.getOrNull(password) }
            : null
        })
      const laterInstances: Partial<Record<InstanceId, ServiceEndpoint | LoginEndpoint>> = {}
      for (const id of downloadInstances.filter(isLaterInstance)) {
        const laterEndpoint = yield* takesLogin(serviceOf(id))
          ? login(variablePrefix(id))
          : endpoint(variablePrefix(id))
        if (laterEndpoint !== null) laterInstances[id] = laterEndpoint
      }
      const instances = yield* instancesFromEnvironment
      const internalUrl = yield* opt("QUAI_INTERNAL_URL")
      const webAddresses = yield* webAddressesFromEnvironment
      const accessHeaders = yield* accessHeadersFromEnvironment
      const password = yield* secret("QUAI_HOME_PASSWORD")
      const config = {
        cloudUrl: Option.getOrNull(
          nonEmpty(
            yield* Config.option(
              Config.schema(Schema.String.check(Schema.isPattern(/^\s*(wss?:\/\/.*)?$/)), "QUAI_CLOUD_URL")
            )
          )
        ),
        cloudAppUrl: Option.getOrNull(Option.map(nonEmpty(yield* opt("QUAI_CLOUD_APP_URL")), trimSlash)),
        consolePublicUrl: Option.getOrNull(Option.map(nonEmpty(yield* opt("QUAI_CONSOLE_PUBLIC_URL")), trimSlash)),
        password: Option.getOrNull(Option.filter(password, (redacted) => Redacted.value(redacted) !== "")),
        consoleDir: Option.getOrNull(nonEmpty(yield* opt("QUAI_CONSOLE_DIR"))),
        port: yield* Config.Port("QUAI_HOME_PORT").pipe(Config.withDefault(8788)),
        dataDir: yield* Config.String("QUAI_DATA_DIR").pipe(Config.withDefault("./data")),
        downloadsDir: yield* Config.String("QUAI_DOWNLOADS_DIR").pipe(Config.withDefault("/downloads")),
        machineNetDir: yield* Config.String("QUAI_MACHINE_NET_DIR").pipe(Config.withDefault("/machine/net")),
        dockerUrl: Option.getOrNull(Option.map(nonEmpty(yield* opt("QUAI_DOCKER_URL")), trimSlash)),
        internalUrl: Option.match(internalUrl, { onNone: () => null, onSome: trimSlash }),
        radarr: yield* endpoint("RADARR"),
        sonarr: yield* endpoint("SONARR"),
        jellyfin: yield* endpoint("JELLYFIN"),
        plex: yield* endpoint("PLEX"),
        silo: yield* endpoint("SILO"),
        reclaimerr: yield* endpoint("RECLAIMERR"),
        seerr: yield* endpoint("SEERR"),
        cleanuparr: yield* endpoint("CLEANUPARR"),
        prowlarr: yield* endpoint("PROWLARR"),
        gluetun: yield* endpoint("GLUETUN"),
        bazarr: yield* endpoint("BAZARR"),
        spotarr: yield* endpoint("SPOTARR"),
        sabnzbd: yield* endpoint("SABNZBD"),
        qbittorrent: yield* login("QBITTORRENT"),
        transmission: yield* login("TRANSMISSION"),
        deluge: yield* login("DELUGE"),
        rtorrent: yield* login("RTORRENT"),
        nzbget: yield* login("NZBGET"),
        maintainerr: yield* login("MAINTAINERR"),
        laterInstances,
        instances,
        suggestedUrls,
        accessHeaders,
        webAddresses
      }
      yield* checkInstances(config, instances)
      return config
    })
  )
}

/** The services set by the environment or the Services page, as `ServiceSettings` holds them. */
export type Endpoints = Pick<HomeConfig["Service"], HomeProtocol.HomeService | "laterInstances">

/** Where an instance (GLOSSARY) is reached, and with what; null for one that isn't set. */
export const endpointAt = (endpoints: Endpoints, id: InstanceId): ServiceEndpoint | LoginEndpoint | null =>
  isLaterInstance(id) ? endpoints.laterInstances[id] ?? null : endpoints[serviceOf(id)]

/** The instances this home can reach, in the order the protocol lists the services. */
export const configuredServices = (endpoints: Endpoints): ReadonlyArray<InstanceId> =>
  instanceIds.filter((id) => endpointAt(endpoints, id) !== null)

/** The Cloud's own address from its link address: `QUAI_CLOUD_URL` in http(s), without `/home`. */
export const cloudHttpUrl = (cloudUrl: string) =>
  cloudUrl.trim().replace(/^ws/, "http").replace(/\/home\/?$/, "").replace(/\/+$/, "")

const trimSlash = (url: string) => url.replace(/\/+$/, "")

/** A web address from the environment: set empty (a settings form saved blank) is none. */
const webAddressOf = (value: Option.Option<string>) =>
  Option.isSome(value) && value.value.trim() !== "" ? trimSlash(value.value.trim()) : undefined

/** Where the iPhone app reaches the Cloud at home: `QUAI_CLOUD_APP_URL`, else the link's address in http(s). */
export const cloudAppUrl = (config: Pick<HomeConfig["Service"], "cloudUrl" | "cloudAppUrl">): string | null =>
  config.cloudAppUrl ?? (config.cloudUrl === null ? null : cloudHttpUrl(config.cloudUrl))
