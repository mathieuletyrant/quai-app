/**
 * Starts this process's clock at `QUAI_CLOCK_STARTS_AT_MS`: the recorder runs the preview server
 * three times, now, an hour later and a day later, to see which values of its answers are dates.
 * Imported before anything else, so every `Date.now()` and `new Date()` after it is moved.
 */
const RealDate = Date
const startsAt = Number(process.env.QUAI_CLOCK_STARTS_AT_MS ?? RealDate.now())
const movedMs = startsAt - RealDate.now()

class MovedDate extends RealDate {
  constructor(...given: ReadonlyArray<unknown>) {
    // `new Date()` is now; with arguments it is the date they say, which doesn't move.
    if (given.length === 0) super(RealDate.now() + movedMs)
    else super(...(given as [number]))
  }

  static override now(): number {
    return RealDate.now() + movedMs
  }
}

globalThis.Date = MovedDate as DateConstructor
