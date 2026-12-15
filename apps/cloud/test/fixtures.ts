import { readFileSync } from "node:fs"

export const fixture = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${path}`, import.meta.url), "utf8"))

/** A recorded answer that isn't JSON (rTorrent's XML), as it was sent. */
export const fixtureText = (path: string): string =>
  readFileSync(new URL(`./fixtures/${path}`, import.meta.url), "utf8")
