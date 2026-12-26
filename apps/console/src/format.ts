import { tell } from "./text.ts"

/** Formatting the console shares across pages: plain text, out of the markup. */

/** "4 min", "3 h", "2 days" ("2 jours" in French): hours up to two days. */
export const duration = (minutes: number) =>
  minutes < 60
    ? tell({ en: `${minutes} min`, fr: `${minutes}\u00a0min` })
    : minutes < 2880
    ? tell({ en: `${Math.round(minutes / 60)} h`, fr: `${Math.round(minutes / 60)}\u00a0h` })
    : tell({ en: `${Math.round(minutes / 1440)} days`, fr: `${Math.round(minutes / 1440)}\u00a0jours` })
