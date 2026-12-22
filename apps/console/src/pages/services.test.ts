import { describe, expect, it } from "vitest"
import { checkLabel, takesLogin, takesWebLogin } from "./services.ts"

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
    // Radarr or Sonarr behind a web server: the check says which of the two was refused.
    expect(checkLabel({ outcome: "refused", refused: "login", message: "" }, "radarr")).toBe("Login refused")
    expect([takesWebLogin("radarr"), takesWebLogin("sonarr"), takesWebLogin("prowlarr"), takesWebLogin("rtorrent")])
      .toEqual([true, true, false, false])
    expect([takesLogin("qbittorrent"), takesLogin("transmission"), takesLogin("prowlarr")]).toEqual([true, true, false])
  })

  it("unreachable, or another failure", () => {
    expect(checkLabel({ outcome: "unreachable", message: "" }, "sonarr")).toBe("Unreachable")
    expect(checkLabel({ outcome: "failed", message: "" }, "transmission")).toBe("Error")
  })
})
