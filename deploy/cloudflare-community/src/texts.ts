import type { CloudStatus } from "./CloudStatus.ts"

const homesCount = (homes: number) => `${homes} ${homes === 1 ? "home" : "homes"}`

/** The versions named in the message, the newest first: the homes on any other are counted together. */
const versionsNamed = 5

/** How many homes are on each version or protocol, the newest first: "`3.64.0` **7** · `3.63.0` **4** · others **1**". */
const homesOnEach = (values: ReadonlyArray<string>, named = Infinity): string => {
  const homes = new Map<string, number>()
  for (const value of values) homes.set(value, (homes.get(value) ?? 0) + 1)
  // A home says its version itself: what isn't a release's (`dev`, or any text) is never posted.
  const newest = [...homes]
    .filter(([value]) => /^\d{1,4}(\.\d{1,4}){0,2}$/.test(value))
    .sort(([one], [other]) => other.localeCompare(one, "en", { numeric: true }))
    .slice(0, named)
  const others = values.length - newest.reduce((total, [, count]) => total + count, 0)
  const counts = newest.map(([value, count]) => `\`${value}\` **${count}**`)
  return [...counts, ...(others === 0 ? [] : [`others **${others}**`])].join(" · ")
}

/** The message kept up to date. Discord shows its time as "5 minutes ago". */
export const statusMessage = ({ linked, version }: CloudStatus, now: number): string => {
  const upToDate = linked.filter(({ homeVersion }) => homeVersion === version).length
  const shareUpToDate = `✨ **${Math.round(100 * upToDate / linked.length)}%** on the latest version`
  return [
    "## ☁️ Quai Cloud",
    `🚢 Version **${version}**`,
    `🏠 **${homesCount(linked.length)}** linked`,
    ...(linked.length === 0 ? [] : [
      shareUpToDate,
      `📦 Versions: ${homesOnEach(linked.map(({ homeVersion }) => homeVersion), versionsNamed)}`,
      // Every one, the oldest too: it tells which protocol no home needs any more.
      `🔌 Protocols: ${homesOnEach(linked.map(({ protocol }) => String(protocol)))}`
    ]),
    `-# Updated <t:${Math.floor(now / 1000)}:R>`
  ].join("\n")
}

export const newHomePost = (homes: number): string =>
  `🏠 **A new home just joined Quai Cloud!** We're now ${homesCount(homes)}.`
