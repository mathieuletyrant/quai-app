import { HomeProtocol, type ServiceSetup } from "@quai/api"
import { takesLogin } from "@quai/api"
import { afterEach, describe, expect, it } from "vitest"
import { showIn } from "../text.ts"
import { checkLabel, dockerLine, groupedServices, serviceGroups } from "./services.ts"

afterEach(() => showIn("en"))

describe("a service's check, as the Services page says it", () => {
  it("connected, with its version when the service says one", () => {
    expect(checkLabel({ outcome: "ok", message: "Radarr 6.0.4", version: "6.0.4" }, "radarr")).toBe("Connected · 6.0.4")
    expect(checkLabel({ outcome: "ok", message: "Seerr reached" }, "seerr")).toBe("Connected")
  })

  it("refused: its key, or its login for a download client, which takes one", () => {
    expect(checkLabel({ outcome: "refused", message: "Radarr refused the key (HTTP 401)" }, "radarr")).toBe(
      "Key refused"
    )
    expect(checkLabel({ outcome: "refused", message: "Transmission refused the login (HTTP 401)" }, "transmission"))
      .toBe("Login refused")
    expect(checkLabel({ outcome: "refused", message: "" }, "qbittorrent")).toBe("Login refused")
    expect([takesLogin("qbittorrent"), takesLogin("transmission"), takesLogin("prowlarr")]).toEqual([true, true, false])
    // Maintainerr has no key: what it may take is the login of a web server in front of it.
    expect(takesLogin("maintainerr")).toBe(true)
    expect(checkLabel({ outcome: "refused", message: "" }, "maintainerr")).toBe("Login refused")
  })

  it("unreachable, or another failure", () => {
    expect(checkLabel({ outcome: "unreachable", message: "" }, "sonarr")).toBe("Unreachable")
    expect(checkLabel({ outcome: "failed", message: "" }, "transmission")).toBe("Error")
  })

  it("in French, the version kept as the service says it", () => {
    showIn("fr")
    expect(checkLabel({ outcome: "ok", message: "Radarr 6.0.4", version: "6.0.4" }, "radarr")).toBe("Connecté · 6.0.4")
    expect(checkLabel({ outcome: "refused", message: "" }, "radarr")).toBe("Clé refusée")
    expect(checkLabel({ outcome: "refused", message: "" }, "qbittorrent")).toBe("Identifiants refusés")
    expect(checkLabel({ outcome: "unreachable", message: "" }, "sonarr")).toBe("Injoignable")
    expect(checkLabel({ outcome: "failed", message: "" }, "transmission")).toBe("Erreur")
  })
})

describe("the Services page's groups", () => {
  const setup = (service: HomeProtocol.HomeService): ServiceSetup => ({
    service,
    source: "none",
    hasSecret: false,
    accessHeaderNames: [],
    accessHeadersFromEnvironment: false,
    web: {},
    webFromEnvironment: []
  })

  it("every service is in one group, and only one", () => {
    const grouped = serviceGroups.flatMap((group) => group.services)
    expect([...grouped].sort()).toEqual([...HomeProtocol.HomeService.literals].sort())
  })

  it("a group keeps its own order whatever the list's, and one with no service is left out", () => {
    expect(groupedServices([setup("plex"), setup("sonarr"), setup("jellyfin"), setup("radarr")])).toEqual([
      { title: "Library", setups: [setup("radarr"), setup("sonarr")] },
      { title: "Media servers", setups: [setup("jellyfin"), setup("plex")] }
    ])
    expect(groupedServices([])).toEqual([])
  })

  it("a group's title is in French once the console is", () => {
    showIn("fr")
    const titles = groupedServices(HomeProtocol.HomeService.literals.map(setup)).map((group) => group.title)
    expect(titles).toEqual(["Bibliothèque", "Téléchargements", "Serveurs multimédias", "VPN"])
  })
})

describe("Docker's line on the Services page", () => {
  it("not set, why it doesn't answer, or the services whose container it found", () => {
    expect(dockerLine({ state: "notSet", services: [] })).toBe("Not set: QUAI_DOCKER_URL")
    expect(dockerLine({ state: "notAnswering", reason: "Forbidden", services: [] })).toBe("No answer: Forbidden")
    expect(dockerLine({ state: "answering", services: [] })).toBe("Connected · no service's container found")
    expect(dockerLine({ state: "answering", services: ["radarr", "qbittorrent"] })).toBe(
      "Connected · containers found: Radarr, qBittorrent"
    )
  })

  it("in French once the console is", () => {
    showIn("fr")
    expect(dockerLine({ state: "answering", services: ["sonarr"] })).toBe("Connecté · conteneurs trouvés\u00a0: Sonarr")
  })
})
