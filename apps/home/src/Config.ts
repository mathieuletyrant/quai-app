import { HomeProtocol, type WebAddresses } from "@quai/api"
import { type AccessHeader, parseAccessHeaders } from "@quai/domain/PublicAccess.ts"
import { Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"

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

/**
 * Each service's access headers, from its `QUAI_<SERVICE>_HEADERS`. Malformed ones stop Quai Home at
 * startup: a service called without them would only say "Error".
 */
const accessHeadersFromEnvironment = Effect.gen(function*() {
  const accessHeaders: Partial<Record<HomeProtocol.HomeService, ReadonlyArray<AccessHeader>>> = {}
  for (const service of HomeProtocol.HomeService.literals) {
    const variable = `QUAI_${service.toUpperCase()}_HEADERS`
    const text = yield* Config.option(Config.String(variable))
    const headers = Option.isSome(text) ? yield* parseAccessHeaders(text.value, variable) : []
    if (headers.length > 0) accessHeaders[service] = headers
  }
  return accessHeaders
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
  /**
   * The web addresses the environment gives (`QUAI_RADARR_WEB_URL`, `QUAI_RADARR_PUBLIC_URL`…):
   * where an iPhone opens each service's site. Each one set here wins over the Services page, which
   * can still set the other.
   */
  readonly webAddresses: Partial<Record<HomeProtocol.HomeService, WebAddresses>>
  /**
   * A service's address set without its key (`QUAI_RADARR_URL` alone): not configured, but what the
   * console's Services page fills in, so only the key is pasted.
   */
  readonly suggestedUrls: Partial<Record<HomeProtocol.HomeService, string>>
  /**
   * The access headers of a service behind a reverse proxy (`QUAI_RADARR_HEADERS`…): sent with every call
   * Quai Home makes to it, wherever its address and key are set. They never leave Quai Home.
   */
  readonly accessHeaders: Partial<Record<HomeProtocol.HomeService, ReadonlyArray<AccessHeader>>>
}>()("quai-home/HomeConfig") {
  static readonly layer = Layer.effect(
    HomeConfig,
    Effect.gen(function*() {
      const opt = (name: string) => Config.option(Config.String(name))
      const secret = (name: string) => Config.option(Config.Redacted(name))
      const endpoint = (prefix: string) =>
        Effect.gen(function*() {
          const url = yield* opt(`QUAI_${prefix}_URL`)
          const apiKey = yield* secret(`QUAI_${prefix}_API_KEY`)
          return Option.isSome(url) && Option.isSome(apiKey)
            ? { url: trimSlash(url.value), apiKey: apiKey.value }
            : null
        })
      const keyed = [
        "radarr",
        "sonarr",
        "jellyfin",
        "plex",
        "silo",
        "reclaimerr",
        "seerr",
        "cleanuparr",
        "prowlarr",
        "gluetun",
        "bazarr",
        "spotarr",
        "sabnzbd"
      ] as const
      const suggestedUrls: Partial<Record<HomeProtocol.HomeService, string>> = {}
      for (const service of keyed) {
        const prefix = service.toUpperCase()
        const url = yield* opt(`QUAI_${prefix}_URL`)
        const apiKey = yield* opt(`QUAI_${prefix}_API_KEY`)
        if (Option.isSome(url) && url.value.trim() !== "" && Option.isNone(apiKey)) {
          suggestedUrls[service] = trimSlash(url.value.trim())
        }
      }
      const login = (prefix: string) =>
        Effect.gen(function*() {
          const url = yield* opt(`QUAI_${prefix}_URL`)
          const username = yield* opt(`QUAI_${prefix}_USERNAME`)
          const password = yield* secret(`QUAI_${prefix}_PASSWORD`)
          return Option.isSome(url)
            ? { url: trimSlash(url.value), username: Option.getOrNull(username), password: Option.getOrNull(password) }
            : null
        })
      const internalUrl = yield* opt("QUAI_INTERNAL_URL")
      const webAddresses: Partial<Record<HomeProtocol.HomeService, WebAddresses>> = {}
      for (const service of allServices) {
        const prefix = service.toUpperCase()
        const webUrl = webAddressOf(yield* opt(`QUAI_${prefix}_WEB_URL`))
        const publicUrl = webAddressOf(yield* opt(`QUAI_${prefix}_PUBLIC_URL`))
        if (webUrl !== undefined || publicUrl !== undefined) {
          webAddresses[service] = {
            ...(webUrl === undefined ? {} : { webUrl }),
            ...(publicUrl === undefined ? {} : { publicUrl })
          }
        }
      }
      const accessHeaders = yield* accessHeadersFromEnvironment
      const nonEmpty = (value: Option.Option<string>) =>
        Option.filter(Option.map(value, (text) => text.trim()), (text) => text !== "")
      const password = yield* secret("QUAI_HOME_PASSWORD")
      return {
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
        suggestedUrls,
        accessHeaders,
        webAddresses
      }
    })
  )
}

/** Every service, in the order the protocol lists them. */
export const allServices = HomeProtocol.HomeService.literals

/** The services set by the environment or the Services page, as `ServiceSettings` holds them. */
export type Endpoints = Pick<HomeConfig["Service"], HomeProtocol.HomeService>

/** The services this home can reach, in the order the protocol lists them. */
export const configuredServices = (endpoints: Endpoints): ReadonlyArray<HomeProtocol.HomeService> =>
  allServices.filter((service) => endpoints[service] !== null)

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
