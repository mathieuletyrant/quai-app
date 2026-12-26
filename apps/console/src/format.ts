import { tell } from "./text.ts"

/** Formatting the console shares across pages: plain text, out of the markup. */

/** "4 min", "3 h", "2 days" ("2 jours" in French): hours up to two days. */
export const duration = (minutes: number) =>
  minutes < 60
    ? tell("format.minutes", { minutes })
    : minutes < 2880
    ? tell("format.hours", { hours: Math.round(minutes / 60) })
    : tell("format.days", { days: Math.round(minutes / 1440) })
