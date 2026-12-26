import { say } from "@quai/api"
import type { TrackerAdapter } from "./TrackerAdapter.ts"
import { unit3d } from "./unit3d.ts"

/** A tracker of the demo home: a made-up name, answered by the fake Quai Home, never by a site. */
const demoTracker = (id: string, name: string): TrackerAdapter =>
  unit3d({
    id,
    name,
    // No key is ever sent: the demo home has none. Were one sent, it would go to Quai's own demo.
    origin: "https://demo.quai.stream",
    definitions: [`quai-${id}`],
    keyHint: say({
      en: "A tracker of the demo home: there is no site behind it.",
      fr: "Un tracker de la maison de démo\u00a0: il n'y a aucun site derrière."
    })
  })

/**
 * The trackers the demo home follows (GLOSSARY: Demo home), so that its Trackers tile names no real
 * site. Prowlarr has no such definition: no other home ever lists them.
 */
export const demoTrackers: ReadonlyArray<TrackerAdapter> = [
  demoTracker("demo-aurora", "Aurora"),
  demoTracker("demo-lantern", "Lantern"),
  demoTracker("demo-oldreel", "Old Reel")
]
