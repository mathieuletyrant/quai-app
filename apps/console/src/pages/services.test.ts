// @vitest-environment happy-dom
import {
  HomeProtocol,
  type InstanceId,
  instanceIdsOf,
  type ServiceCheck,
  serviceOf,
  type ServiceSetup,
  takesLogin
} from "@quai/api"
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { showIn } from "../text.ts"
import {
  checkLabel,
  dockerLine,
  groupedServices,
  nextInstances,
  serviceGroups,
  setByVariableHint,
  setupName
} from "./services.ts"
import { ServiceGroup } from "./Services.tsx"

vi.mock("../client.ts", async (original) => ({
  ...(await original<typeof import("../client.ts")>()),
  callHome: () => Promise.resolve({ outcome: "ok", message: "" } satisfies ServiceCheck)
}))

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true))
afterEach(() => vi.unstubAllGlobals())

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
    id: service,
    instanceFromEnvironment: [],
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

describe("a download client's instances", () => {
  const setup = (id: InstanceId, changed: Partial<ServiceSetup> = {}): ServiceSetup => ({
    service: serviceOf(id) as HomeProtocol.HomeService,
    id,
    source: "saved",
    hasSecret: false,
    instanceFromEnvironment: [],
    accessHeaderNames: [],
    accessHeadersFromEnvironment: false,
    web: {},
    webFromEnvironment: [],
    ...changed
  })
  const next = (...setups: ReadonlyArray<ServiceSetup>) => nextInstances(setups).map((one) => one.id)

  it("another one is offered for each client that is set, under its first free number", () => {
    expect(next(setup("radarr"), setup("qbittorrent"), setup("deluge", { source: "environment" }))).toEqual([
      "qbittorrent-2",
      "deluge-2"
    ])
    expect(next(setup("qbittorrent"), setup("qbittorrent-3"))).toEqual(["qbittorrent-2"])
    expect(next(setup("qbittorrent", { source: "none" }))).toEqual([])
    expect(next(...instanceIdsOf("qbittorrent").map((id) => setup(id)))).toEqual([])
    expect(next()).toEqual([])
  })

  /** The group on a page: its lines (a named instance with its client), and what `onChanged` was called for. */
  const renderGroup = () => {
    const element = document.createElement("div")
    const root = createRoot(element)
    const onChanged = vi.fn()
    const buttons = () => [...element.querySelectorAll("button")]
    return {
      onChanged,
      show: (...setups: ReadonlyArray<ServiceSetup>) =>
        act(async () => root.render(createElement(ServiceGroup, { title: "Downloads", setups, onChanged }))),
      lines: () =>
        [...element.querySelectorAll("section > div > ul > li")].map((line) =>
          (line.querySelector("p.font-semibold") ?? line).textContent
        ),
      press: (text: string) => act(async () => buttons().find((button) => button.textContent === text)!.click()),
      nameField: () => element.querySelector<HTMLInputElement>("input"),
      send: () => act(async () => element.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }))),
      unmount: () => act(() => root.unmount())
    }
  }

  it("a named one says its client too, and another is added right under those of its client", async () => {
    const group = renderGroup()
    await group.show(
      setup("qbittorrent"),
      setup("qbittorrent-2", { instance: seedbox }),
      setup("transmission", { source: "none" }),
      setup("deluge")
    )
    const closed = [
      "qBittorrent",
      "Seedbox qBittorrent",
      "Add another qBittorrent",
      "Transmission",
      "Deluge",
      "Add another Deluge"
    ]
    expect(group.lines()).toEqual(closed)
    await group.press("Add another qBittorrent")
    expect(group.lines()).toEqual(closed.with(2, "qBittorrent 3"))
    await group.press("Close")
    expect(group.lines()).toEqual(closed)
    expect(group.onChanged).not.toHaveBeenCalled()
    await group.press("Add another qBittorrent")
    await group.send()
    expect(group.lines()).toEqual(closed)
    expect(group.onChanged).toHaveBeenCalledOnce()
    group.unmount()
  })

  it("the form of one being added stays open when the instance above it is removed", async () => {
    const group = renderGroup()
    await group.show(setup("qbittorrent"), setup("qbittorrent-3", { instance: seedbox }))
    await group.press("Add another qBittorrent")
    const field = group.nameField()
    expect(field).not.toBeNull()
    await group.show(setup("qbittorrent"))
    expect(group.lines()).toEqual(["qBittorrent", "qBittorrent 2"])
    expect(group.nameField()).toBe(field)
    group.unmount()
  })

  it("is listed after the first, under its name, else its number", () => {
    const [group] = groupedServices([
      setup("qbittorrent"),
      setup("qbittorrent-2", { instance: seedbox }),
      setup("deluge-2")
    ])
    expect(group?.setups.map(setupName)).toEqual(["qBittorrent", "Seedbox", "Deluge 2"])
    const docker = { state: "answering", services: ["radarr", "qbittorrent-2"] } as const
    expect(dockerLine(docker, group!.setups)).toContain("Radarr, Seedbox")
    expect(dockerLine(docker)).toContain("Radarr, qBittorrent 2")
  })

  it("a setting the environment holds names the variable to change, under its number; one this page sets, none", () => {
    const allFromEnvironment = {
      instanceFromEnvironment: ["name", "filesOnAnotherServer"],
      webFromEnvironment: ["webUrl", "publicUrl"],
      accessHeadersFromEnvironment: true
    } as const
    const variablesNamed = (serviceSetup: ServiceSetup) =>
      (["name", "filesOnAnotherServer", "webUrl", "publicUrl", "accessHeaders"] as const)
        .map((setting) => setByVariableHint(serviceSetup, setting)?.match(/QUAI_\w+/)?.[0])
    expect(variablesNamed(setup("qbittorrent", allFromEnvironment))).toEqual([
      "QUAI_QBITTORRENT_NAME",
      "QUAI_QBITTORRENT_FILES_ON_ANOTHER_SERVER",
      "QUAI_QBITTORRENT_WEB_URL",
      "QUAI_QBITTORRENT_PUBLIC_URL",
      "QUAI_QBITTORRENT_HEADERS"
    ])
    expect(variablesNamed(setup("qbittorrent-2", { webFromEnvironment: ["publicUrl"] }))).toEqual([
      undefined,
      undefined,
      undefined,
      "QUAI_QBITTORRENT_2_PUBLIC_URL",
      undefined
    ])
    expect(setByVariableHint(setup("radarr", { accessHeadersFromEnvironment: true }), "accessHeaders")).toBe(
      "Set by QUAI_RADARR_HEADERS on Quai Home: change it there."
    )
  })
})

const seedbox = { name: "Seedbox", filesOnAnotherServer: true }
