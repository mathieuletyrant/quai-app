import type { CloudStatus } from "./CloudStatus.ts"

const homesCount = (homes: number) => `${homes} ${homes === 1 ? "home" : "homes"}`

/** The message kept up to date. Discord shows its time as "5 minutes ago". */
export const statusMessage = ({ linked, version }: CloudStatus, now: number): string => {
  const upToDate = linked.filter(({ homeVersion }) => homeVersion === version).length
  return [
    "## ☁️ Quai Cloud",
    `🚢 Version **${version}**`,
    `🏠 **${homesCount(linked.length)}** linked`,
    ...(linked.length === 0 ? [] : [`✨ **${Math.round(100 * upToDate / linked.length)}%** on the latest version`]),
    `-# Updated <t:${Math.floor(now / 1000)}:R>`
  ].join("\n")
}

export const newHomePost = (homes: number): string =>
  `🏠 **A new home just joined Quai Cloud!** We're now ${homesCount(homes)}.`
