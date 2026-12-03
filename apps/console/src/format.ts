/** Formatting the console shares across pages: plain text, out of the markup. */

/** "4 min", "3 h", "2 days": hours up to two days. */
export const duration = (minutes: number) =>
  minutes < 60
    ? `${minutes} min`
    : minutes < 2880
    ? `${Math.round(minutes / 60)} h`
    : `${Math.round(minutes / 1440)} days`
