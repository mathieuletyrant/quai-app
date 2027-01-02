import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export type Place = "TestFlight" | "the App Store"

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

  /** The Discord message, its title followed by where the version is out. */
  discordMessage(place: Place): string {
    const [title, ...rest] = this.#discord.split("\n")
    return [title, `Out now on ${place}.`, ...rest].join("\n")
  }

  /** For a version whose whole message went out with TestFlight: the same list isn't posted twice. */
  shortAppStoreMessage(): string {
    const title = this.#discord.split("\n")[0]
    return `${title}\nOut now on the App Store.\n\n📱 <https://apps.apple.com/app/id6836390669>`
  }
}
