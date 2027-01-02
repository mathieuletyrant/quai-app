import type { CloudStatus } from "./CloudStatus.ts"

/** A time Discord shows in the reader's own timezone: `R` as "5 minutes ago", `f` as a date and time. */
const discordTime = (at: number, style: "R" | "f") => `<t:${Math.floor(at / 1000)}:${style}>`

const title = "## ☁️ Quai Cloud"

/** The message kept up to date while the Cloud is up. */
export const upMessage = (
  status: CloudStatus,
  { lastOutageAt, minimumHomes, now }: {
    readonly lastOutageAt: number | undefined
    readonly minimumHomes: number
    readonly now: number
  }
): string => {
  const homes = status.homeIds.length
  const lines = [title, `🟢 Online · version ${status.version}`]
  if (!status.homesStillLinking) {
    lines.push(`🏠 **${homes}** ${homes === 1 ? "home" : "homes"} linked`)
    if (homes >= minimumHomes) {
      lines.push(
        `📲 **${status.liveActivities}** Live ${status.liveActivities === 1 ? "Activity" : "Activities"} running`,
        `✨ **${status.upToDatePercent}%** of homes on the latest version`
      )
    }
  }
  if (lastOutageAt !== undefined) lines.push(`🛟 Last outage ${discordTime(lastOutageAt, "R")}`)
  return [...lines, `-# Updated ${discordTime(now, "R")}`].join("\n")
}

/** The same message while the Cloud is down. */
export const downMessage = (downSince: number, now: number): string =>
  [title, `🔴 Down since ${discordTime(downSince, "f")}`, `-# Updated ${discordTime(now, "R")}`].join("\n")

export const newHomesPost = (newHomes: number, homes: number): string => {
  const joined = newHomes === 1 ? "A new home" : `${newHomes} new homes`
  return `🏠 **${joined} just joined Quai Cloud!** We're now ${homes} ${homes === 1 ? "home" : "homes"}.`
}

export const outagePost =
  "🔴 **Quai Cloud is down.** The app can't reach your home and Live Activities are paused until it's back."

export const backPost = (downSince: number): string =>
  `🟢 **Quai Cloud is back.** It was down since ${discordTime(downSince, "f")}.`
