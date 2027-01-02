import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export type Place = "TestFlight" | "the App Store"

/** Each message links to where the version just came out, and there only. In `<…>`, Discord shows no preview. */
const links: Record<Place, string> = {
  TestFlight: "🧪 TestFlight: <https://testflight.apple.com/join/RpYX68mQ>",
  "the App Store": "📱 App Store: <https://apps.apple.com/app/id6836390669>"
}

/** The texts of a version, written with the announce-release skill in `texts/<version>/`. */
export class Announcement {
  readonly #discord: string
  /** What's New on the App Store, and the build's notes in TestFlight. */
  readonly whatsNew: string
  /** The App Store's promotional text. */
  readonly promotional: string

  constructor(folder: string) {
    const read = (file: string) => readFileSync(join(folder, file), "utf8").trim()
    this.#discord = read("discord.md")
    this.whatsNew = read("whats-new.txt")
    this.promotional = read("promotional.txt")
  }

  /** None for a version nobody wrote texts for: it is released, not announced. */
  static of(version: string, texts: string): Announcement | undefined {
    const folder = join(texts, version)
    return existsSync(folder) ? new Announcement(folder) : undefined
  }

  /** The Discord message: its title, where the version is out, what is new and the link. */
  discordMessage(place: Place): string {
    const [title, ...rest] = this.#discord.split("\n")
    return [title, `Out now on ${place}.`, ...rest, "", links[place]].join("\n")
  }

  /** For a version whose whole message went out with TestFlight: the same list isn't posted twice. */
  shortAppStoreMessage(): string {
    const title = this.#discord.split("\n")[0]
    return [title, "Out now on the App Store.", "", links["the App Store"]].join("\n")
  }
}
