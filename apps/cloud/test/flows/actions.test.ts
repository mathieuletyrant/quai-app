import { describe, expect, it } from "@effect/vitest"
import { type DeviceId, inLanguage } from "@quai/api"
import { ActionRunner } from "@quai/domain/flows/ActionRunner.ts"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { TestRunner } from "@quai/domain/flows/TestRunner.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { type Integration, Integrations } from "@quai/domain/integrations/Integration.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Layer, Option } from "effect"
import { testLink } from "../fakeHome.ts"
import { download, engineWith, ev, fixedFlows, playback } from "./helpers.ts"

/** An iPhone: the flows here are no iPhone's, which any iPhone may act on. */
const anyIphone = "iphone-1" as DeviceId

describe("Live Activity buttons", () => {
  const ran: Array<string> = []
  const refreshed: Array<string> = []
  const jellyfin: Integration = {
    service: "jellyfin",
    actions: {
      "playback.playPause": (activity) => Effect.sync(() => void ran.push(`playPause ${activity.subjectKey}`))
    }
  }
  const plex: Integration = {
    service: "plex",
    actions: {
      "playback.playPause": (activity) => Effect.sync(() => void ran.push(`plex playPause ${activity.subjectKey}`))
    }
  }
  /** Whether the press is a flow's test's; off, every press is a real activity's. */
  let testPlaying = false
  const noTest = Layer.succeed(TestRunner, {
    play: () => Effect.succeed(Option.none()),
    press: () => Effect.sync(() => testPlaying)
  })
  const layer = ActionRunner.layer.pipe(
    Layer.provideMerge(engineWith([download, playback])),
    // The journal is the tests' too: what a press wrote in it is read there.
    Layer.provideMerge(Journal.layer.pipe(Layer.provide(testLink))),
    Layer.provide([
      fixedFlows([download, playback]),
      Layer.succeed(Integrations, [jellyfin, plex]),
      noTest,
      Layer.succeed(Hub, {
        apply: () => Effect.void,
        beat: Effect.void,
        sync: Effect.void,
        handle: () => Effect.void,
        refresh: (service) => Effect.sync(() => void refreshed.push(service))
      })
    ])
  )
  const tv = { kind: "playback" as const, key: "playback:s1:i1", title: "Dune", player: "TV Salon" }

  it.effect("goes to the integration of the action's service, then refreshes that service", () =>
    Effect.gen(function*() {
      yield* (yield* Activities).handle({ type: "playback.started", subject: tv })
      yield* (yield* ActionRunner).run(anyIphone, "playback|playback:s1:i1", "playback.playPause")
      expect(ran).toEqual(["playPause playback:s1:i1"])
      expect(refreshed).toEqual(["jellyfin"])
      // The journal's line names the button, in each language.
      const [pressed] = (yield* (yield* Journal).since(undefined)).entries
      expect(pressed).toMatchObject({ kind: "action.playback.playPause", text: "Play / Pause pressed on Dune" })
      expect(inLanguage(pressed!.text, "fr")).toBe("Bouton Lecture / Pause pressé sur Dune")
    }).pipe(Effect.provide(layer)))

  it.effect("a playback's button goes to the media server it plays on: Plex's to Plex, whatever the catalog names", () =>
    Effect.gen(function*() {
      ran.length = 0
      refreshed.length = 0
      const onPlex = { ...tv, key: "playback:plex:s9:101" }
      yield* (yield* Activities).handle({ type: "playback.started", subject: onPlex })
      yield* (yield* ActionRunner).run(anyIphone, "playback|playback:plex:s9:101", "playback.playPause")
      expect(ran).toEqual(["plex playPause playback:plex:s9:101"])
      expect(refreshed).toEqual(["plex"])
    }).pipe(Effect.provide(layer)))

  it.effect("refuses a button the step doesn't offer, one no integration runs, and unknown activities", () =>
    Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.added())
      yield* engine.handle({ type: "playback.started", subject: tv })
      const runner = yield* ActionRunner
      const notOffered = yield* Effect.flip(runner.run(anyIphone, "download|movie:tmdb:1", "playback.stop"))
      expect(notOffered).toMatchObject({
        _tag: "InvalidAction",
        message: "This activity doesn't offer that button now."
      })
      expect(inLanguage(notOffered.message, "fr")).toBe("Cette activité ne propose pas ce bouton pour le moment.")
      const notRun = yield* Effect.flip(runner.run(anyIphone, "playback|playback:s1:i1", "playback.stop"))
      expect(notRun).toMatchObject({ _tag: "InvalidAction", message: "jellyfin can't do that." })
      expect(inLanguage(notRun.message, "fr")).toBe("jellyfin ne peut pas faire ça.")
      expect((yield* Effect.flip(runner.run(anyIphone, "nope", "playback.stop")))._tag).toBe("NotFound")
    }).pipe(Effect.provide(layer)))

  it.effect("a playback's button its player doesn't take is refused, though its step has it: nothing is asked", () =>
    Effect.gen(function*() {
      ran.length = 0
      yield* (yield* Activities).handle({ type: "playback.started", subject: { ...tv, controls: ["playback.stop"] } })
      const refused = yield* Effect.flip(
        (yield* ActionRunner).run(anyIphone, "playback|playback:s1:i1", "playback.playPause")
      )
      expect(refused).toMatchObject({ _tag: "InvalidAction", message: "This activity doesn't offer that button now." })
      expect(ran).toEqual([])
    }).pipe(Effect.provide(layer)))

  it.effect("a button of a flow's test playing is the test's: no service is asked, none read again", () =>
    Effect.gen(function*() {
      ran.length = 0
      refreshed.length = 0
      testPlaying = true
      yield* (yield* Activities).handle({ type: "playback.started", subject: tv })
      // Even on a real activity's key: the test answered it.
      yield* (yield* ActionRunner).run(anyIphone, "playback|playback:s1:i1", "playback.playPause")
      testPlaying = false
      expect(ran).toEqual([])
      expect(refreshed).toEqual([])
    }).pipe(Effect.provide(layer)))

  describe("an iPhone's own activities", () => {
    const mine = { ...playback, id: "iphone-a:playback" }
    const ownedLayer = ActionRunner.layer.pipe(
      Layer.provideMerge(engineWith([mine])),
      Layer.provide([
        fixedFlows([mine]),
        Layer.succeed(Integrations, [jellyfin]),
        Journal.layer.pipe(Layer.provide(testLink)),
        noTest,
        Layer.succeed(Hub, {
          apply: () => Effect.void,
          beat: Effect.void,
          sync: Effect.void,
          handle: () => Effect.void,
          refresh: () => Effect.void
        })
      ])
    )

    it.effect("its buttons run for it; another iPhone's press finds nothing", () =>
      Effect.gen(function*() {
        ran.length = 0
        yield* (yield* Activities).handle({ type: "playback.started", subject: tv })
        const runner = yield* ActionRunner
        const key = "iphone-a:playback|playback:s1:i1"
        const other = yield* Effect.flip(runner.run("iphone-b" as DeviceId, key, "playback.playPause"))
        expect(other._tag).toBe("NotFound")
        expect(ran).toEqual([])
        yield* runner.run("iphone-a" as DeviceId, key, "playback.playPause")
        expect(ran).toEqual(["playPause playback:s1:i1"])
      }).pipe(Effect.provide(ownedLayer)))
  })
})
