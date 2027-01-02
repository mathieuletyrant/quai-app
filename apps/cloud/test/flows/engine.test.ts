import { describe, expect, it } from "@effect/vitest"
import type { Flow } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { emptyState, movedOn, onDeleted, onEvent, onTick, type Push } from "@quai/domain/flows/Engine.ts"
import { type Subject, widenLookup } from "@quai/domain/flows/Events.ts"
import { Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { settle } from "../fakeHome.ts"
import { download, dune, engineWith, ev, playback, requestFlow } from "./helpers.ts"

const tags = (pushes: ReadonlyArray<Push>) => pushes.map((push) => `${push._tag}:${push.activity.stepIndex}`)

const run = <A, E>(effect: Effect.Effect<A, E, Activities>, flows?: ReadonlyArray<Flow>) =>
  effect.pipe(Effect.provide(engineWith(flows)))

describe("download flow", () => {
  it.effect("follows a movie from the add to available, then forgets it after the linger", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      expect(tags(yield* engine.handle(ev.added()))).toEqual(["Start:0"])
      yield* TestClock.adjust("1 minute")
      expect(tags(yield* engine.handle(ev.grabbed()))).toEqual(["Update:1"])
      yield* TestClock.adjust("30 seconds")
      const progress = yield* engine.handle(ev.progress(0.42))
      expect(tags(progress)).toEqual(["Update:1"])
      expect(progress[0]!.activity.values.progress).toBe(0.42)
      yield* TestClock.adjust("10 minutes")
      expect(tags(yield* engine.handle(ev.imported()))).toEqual(["Update:2"])
      const end = yield* engine.handle(ev.available())
      expect(tags(end)).toEqual(["End:3"])
      expect(end[0]!.activity.tone).toBe("done")
      yield* TestClock.adjust("15 minutes")
      yield* engine.tick()
      expect((yield* engine.snapshot).activities.size).toBe(0)
    })))

  it.effect("downloaded once its download client has all of it: Importing, at once and once, before the import is done", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      // Within the progress throttle: a step doesn't wait.
      yield* TestClock.adjust("5 seconds")
      expect(tags(yield* engine.handle(ev.progress(0.98)))).toEqual(["Update:1"])
      yield* TestClock.adjust("5 seconds")
      expect(tags(yield* engine.handle(ev.progress(0.99)))).toEqual([])
      const downloaded = yield* engine.handle(ev.progress(1))
      expect(tags(downloaded)).toEqual(["Update:2"])
      expect(downloaded[0]!.activity.values).toEqual({})
      // The client goes on saying 100 % while it seeds; the import done changes nothing on screen.
      expect(yield* engine.handle(ev.progress(1))).toEqual([])
      expect(yield* engine.handle(ev.imported())).toEqual([])
      expect(tags(yield* engine.handle(ev.available()))).toEqual(["End:3"])
    })))

  it.effect("imported before its client said 100 %, or with no client read (usenet): it was downloaded", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      yield* engine.handle(ev.progress(0.95))
      const lookup = { _tag: "Movie" as const, tmdbId: 1, title: "Dune" }
      expect(
        tags(
          yield* engine.handle(
            ev.imported({ kind: "media", key: dune.key, title: dune.title, mediaType: "movie", lookup })
          )
        )
      ).toEqual(["Update:2"])
      expect([...(yield* engine.snapshot).activities.values()][0]!.imported).toBe(true)
      // What the import says of the title is kept for the media server.
      expect([...(yield* engine.snapshot).activities.values()][0]!.lookup).toEqual(lookup)
      // The torrent taken out of its client after the import ends nothing.
      expect(yield* engine.handle({ type: "download.removed", downloadId: "abc" })).toEqual([])
      expect(yield* engine.handle(ev.progress(1))).toEqual([])
    })))

  it.effect("a flow with a step of its own on Imported goes through both; one that ends on Downloaded ends at 100 %", () =>
    Effect.gen(function*() {
      const step = (id: string, on: Flow["steps"][number]["on"]) => ({ id, label: id, icon: "circle", on, show: {} })
      const both: Flow = {
        ...download,
        steps: [download.steps[1]!, step("importing", "media.downloaded"), step("imported", "media.imported")]
      }
      yield* run(
        Effect.gen(function*() {
          const engine = yield* Activities
          yield* engine.handle(ev.grabbed())
          expect(tags(yield* engine.handle(ev.progress(1)))).toEqual(["Update:1"])
          const end = yield* engine.handle(ev.imported())
          expect(tags(end)).toEqual(["End:2"])
          expect(end[0]!.activity.tone).toBe("done")
        }),
        [both]
      )
      yield* run(
        Effect.gen(function*() {
          const engine = yield* Activities
          yield* engine.handle(ev.grabbed())
          const end = yield* engine.handle(ev.progress(1))
          expect(tags(end)).toEqual(["End:1"])
          expect(end[0]!.activity).toMatchObject({ tone: "done", values: {} })
        }),
        [{ ...both, steps: both.steps.slice(0, 2) }]
      )
      // No step on Downloaded: 100 % is a reading like another.
      yield* run(
        Effect.gen(function*() {
          const engine = yield* Activities
          yield* engine.handle(ev.grabbed())
          yield* TestClock.adjust("30 seconds")
          const full = yield* engine.handle(ev.progress(1))
          expect(tags(full)).toEqual(["Update:0"])
          expect(full[0]!.activity.values.progress).toBe(1)
          expect(tags(yield* engine.handle(ev.imported()))).toEqual(["End:1"])
        }),
        [{ ...both, steps: [both.steps[0]!, both.steps[2]!] }]
      )
    }))

  it.effect("a download's first progress goes within 5 s, then one every 2 min at most, the last one flushed on tick", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      const sent: Array<Push> = []
      for (let tick = 1; tick <= 50; tick++) {
        yield* TestClock.adjust("5 seconds")
        sent.push(...(yield* engine.handle(ev.progress(tick / 100))))
      }
      // The grab went at 0 s: then 5 s, 125 s, 245 s.
      expect(sent.map((push) => push.activity.values.progress)).toEqual([0.01, 0.25, 0.49])
      yield* TestClock.adjust("110 seconds")
      expect(yield* engine.tick()).toEqual([])
      yield* TestClock.adjust("5 seconds")
      const flushed = yield* engine.tick()
      expect(flushed.map((push) => push.activity.values.progress)).toEqual([0.5])
      expect(yield* engine.tick()).toEqual([])
    })))

  it.effect("says of each progress whether it reached another ten of percent; a step or a tone changed isn't one", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      const progressOf = (pushes: ReadonlyArray<Push>) => pushes.map((push) => push.progress)
      expect(progressOf(yield* engine.handle(ev.grabbed()))).toEqual([undefined])
      const said: Array<Push["progress"]> = []
      for (const progress of [0, 0.09, 0.1, 0.19, 0.35, 0.36]) {
        yield* TestClock.adjust("2 minutes")
        said.push(...progressOf(yield* engine.handle(ev.progress(progress))))
      }
      expect(said).toEqual(["ten", "between", "ten", "between", "ten", "between"])
      yield* TestClock.adjust("2 hours")
      const stalled = yield* engine.tick()
      expect(stalled.map((push) => [push.activity.tone, push.progress])).toEqual([["stalled", undefined]])
      // Moving again, then another download: its own first reading is a ten.
      expect(progressOf(yield* engine.handle(ev.progress(0.37)))).toEqual([undefined])
      yield* engine.handle(ev.grabbed("other"))
      yield* TestClock.adjust("5 seconds")
      expect(progressOf(yield* engine.handle(ev.progress(0.02, "other")))).toEqual(["ten"])
      expect(progressOf(yield* engine.handle(ev.progress(1, "other")))).toEqual([undefined])
    })))

  it.effect("an ETA that turns unknown clears the last one", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      yield* TestClock.adjust("30 seconds")
      expect((yield* engine.handle(ev.progress(0.3)))[0]!.activity.values.remainingSeconds).toBe(60)
      yield* TestClock.adjust("2 minutes")
      const paused = yield* engine.handle({
        type: "download.progress",
        downloadId: "abc",
        values: { progress: 0.31, bytesPerSecond: 0 }
      })
      expect(paused[0]!.activity.values.remainingSeconds).toBeUndefined()
    })))

  it.effect("one activity per title; never backwards; a missed webhook starts at its step", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      expect(tags(yield* engine.handle(ev.imported()))).toEqual(["Start:2"])
      expect(yield* engine.handle(ev.added())).toEqual([])
      expect(yield* engine.handle(ev.grabbed())).toEqual([])
      expect((yield* engine.snapshot).activities.size).toBe(1)
      expect([...(yield* engine.snapshot).activities.values()][0]!.imported).toBe(true)
      // Available alone, for an unknown title, starts nothing.
      expect(yield* engine.handle(ev.available({ ...dune, key: "movie:tmdb:2" }))).toEqual([])
    })))

  it("a flow going straight from grab to availability still records the import, until a new download", () => {
    const flows = [{ ...download, steps: [download.steps[1]!, download.steps[3]!] }]
    const grabbed = onEvent(emptyState, flows, ev.grabbed(), 0).state
    const lookup = { _tag: "Movie" as const, tmdbId: 1, title: dune.title }
    const imported = onEvent(
      grabbed,
      flows,
      ev.imported({ kind: "media", key: dune.key, title: dune.title, mediaType: "movie", lookup }),
      1000
    )
    expect(imported.pushes).toEqual([])
    expect([...imported.state.activities.values()][0]).toMatchObject({ stepIndex: 0, imported: true, lookup })
    const replay = onEvent(imported.state, flows, ev.grabbed(), 2000)
    expect(replay.pushes).toEqual([])
    expect([...replay.state.activities.values()][0]!.imported).toBe(true)
    const removed = onEvent(replay.state, flows, { type: "download.removed", downloadId: "abc" }, 62000)
    expect(removed.pushes).toEqual([])
    expect(tags(onEvent(removed.state, flows, ev.available(), 63000).pushes)).toEqual(["End:1"])
    const next = onEvent(replay.state, flows, ev.grabbed("other"), 3000)
    expect(next.pushes[0]!.activity).toMatchObject({ stepIndex: 0, imported: false, downloadId: "other" })
    expect(onEvent(emptyState, flows, ev.imported(), 4000).state.activities.size).toBe(0)
  })

  it.effect("a season pack imported one episode at a time keeps its title and waits for every episode", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      const episodes = (...numbers: ReadonlyArray<number>) => numbers.map((episode) => ({ season: 1, episode }))
      const pack = (title: string, ...numbers: ReadonlyArray<number>): Subject => ({
        kind: "media",
        key: "series:tvdb:407046:dl:abc",
        title,
        mediaType: "series",
        lookup: { _tag: "Episodes", tvdbId: 407046, title: "Our House (2022)", episodes: episodes(...numbers) }
      })
      expect(tags(yield* engine.handle(ev.grabbed("abc", pack("Our House (2022) · S01", 1, 2, 3, 4))))).toEqual([
        "Start:1"
      ])
      const imported = yield* engine.handle(ev.imported(pack("Our House (2022) · S01E03", 3)))
      expect(tags(imported)).toEqual(["Update:2"])
      expect(imported[0]!.activity.title).toBe("Our House (2022) · S01")
      yield* engine.handle(ev.imported(pack("Our House (2022) · S01E02", 2)))
      const [activity] = (yield* engine.snapshot).activities.values()
      expect(activity!.title).toBe("Our House (2022) · S01")
      expect(activity!.lookup).toMatchObject({ episodes: episodes(1, 2, 3, 4) })
    })))

  it("a lookup keeps the ids it had and takes the ones a later event brings", () => {
    const one = { _tag: "Episodes" as const, tvdbId: 1, title: "Show", episodes: [{ season: 1, episode: 1 }] }
    expect(widenLookup(one, { ...one, tmdbId: 2, imdbId: "tt3" })).toEqual({ ...one, tmdbId: 2, imdbId: "tt3" })
    expect(widenLookup({ ...one, tmdbId: 2 }, one)).toEqual({ ...one, tmdbId: 2 })
  })

  it.effect("a later event about more episodes widens what the activity follows", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      const one = (episode: number): Subject => ({
        kind: "media",
        key: "series:tvdb:1:dl:abc",
        title: `Show · S01E0${episode}`,
        mediaType: "series",
        lookup: { _tag: "Episodes", tvdbId: 1, title: "Show", episodes: [{ season: 1, episode }] }
      })
      yield* engine.handle(ev.imported(one(1)))
      yield* engine.handle(ev.imported(one(2)))
      const [activity] = (yield* engine.snapshot).activities.values()
      expect(activity!.lookup).toMatchObject({ episodes: [{ season: 1, episode: 1 }, { season: 1, episode: 2 }] })
    })))

  it.effect("a blocked import turns the activity grey at once with its reason, until it's imported", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      yield* engine.handle(ev.progress(1))
      yield* TestClock.adjust("1 second")
      const blocked = yield* engine.handle({
        type: "media.importBlocked",
        subject: dune,
        values: { detail: "Import blocked · see To fix" }
      })
      // Downloaded: it is on Importing when Radarr says it can't.
      expect(tags(blocked)).toEqual(["Update:2"])
      expect(blocked[0]!.activity.tone).toBe("stalled")
      expect(blocked[0]!.activity.values.detail).toBe("Import blocked · see To fix")
      // The finished torrent still reports: it stays grey.
      yield* TestClock.adjust("10 seconds")
      yield* engine.handle(ev.progress(1))
      const [held] = (yield* engine.snapshot).activities.values()
      expect(held!.tone).toBe("stalled")
      const imported = yield* engine.handle(ev.imported())
      expect(tags(imported)).toEqual(["Update:2"])
      expect(imported[0]!.activity.tone).toBe("active")
      expect(imported[0]!.activity.values.detail).toBeUndefined()
    })))

  it.effect("a download gone from the client ends its activity grey; the next grab starts its own", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed("first"))
      yield* TestClock.adjust("2 minutes")
      const removed = yield* engine.handle({
        type: "download.removed",
        downloadId: "first",
        values: { detail: "Removed from the download client" }
      })
      expect(tags(removed)).toEqual(["End:1"])
      expect(removed[0]!.activity.tone).toBe("stalled")
      expect(removed[0]!.activity.values.detail).toBe("Removed from the download client")
      // Another download's removal leaves it alone, and so does a second one.
      expect(yield* engine.handle({ type: "download.removed", downloadId: "first" })).toEqual([])
      const regrab = yield* engine.handle(ev.grabbed("second"))
      expect(regrab.map((push) => [push._tag, push.activity.downloadId])).toEqual([["Start", "second"]])
    })))

  it.effect("a download that trickles without gaining a percent turns grey after 2 h", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      yield* engine.handle(ev.progress(0.0001))
      // The Rings of Power without seeders: a few bytes now and then, 0 % on screen.
      for (let minute = 0; minute < 120; minute += 10) {
        yield* TestClock.adjust("10 minutes")
        yield* engine.handle(ev.progress(0.0001 + minute / 1_000_000))
      }
      expect((yield* engine.tick()).map((push) => push.activity.tone)).toEqual(["stalled"])
      yield* TestClock.adjust("5 seconds")
      expect((yield* engine.handle(ev.progress(0.01))).map((push) => push.activity.tone)).toEqual(["active"])
    })))

  it("moves on a new percent only", () => {
    expect(movedOn(undefined, 0)).toBe(true)
    expect(movedOn(0, 0.0099)).toBe(false)
    expect(movedOn(0.0099, 0.01)).toBe(true)
    expect(movedOn(0.5, 0.5)).toBe(false)
    expect(movedOn(0.5, undefined)).toBe(false)
  })

  it.effect("grey after 2 h without progress, back when it moves", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      yield* engine.handle(ev.grabbed())
      yield* TestClock.adjust("119 minutes")
      expect(yield* engine.tick()).toEqual([])
      yield* TestClock.adjust("1 minute")
      expect((yield* engine.tick()).map((push) => push.activity.tone)).toEqual(["stalled"])
      yield* TestClock.adjust("5 seconds")
      expect((yield* engine.handle(ev.progress(0.01))).map((push) => push.activity.tone)).toEqual(["active"])
    })))

  it.effect("a custom flow filtered to series ignores movies; both flows follow series", () => {
    const anime: Flow = { ...download, id: "anime", name: "Anime", builtIn: false, filter: { mediaType: "series" } }
    return run(
      Effect.gen(function*() {
        const engine = yield* Activities
        expect((yield* engine.handle(ev.added())).map((push) => push.activity.flowId)).toEqual(["download"])
        const show = {
          kind: "media" as const,
          key: "series:tvdb:9:dl:x",
          title: "Frieren · S01E01",
          mediaType: "series" as const
        }
        expect((yield* engine.handle(ev.grabbed("x", show))).map((push) => push.activity.flowId)).toEqual([
          "download",
          "anime"
        ])
      }),
      [download, anime]
    )
  })

  it.effect("pushes leave in the order the engine made them, even from two fibers (verify skill: live-activity-pushes)", () =>
    run(Effect.gen(function*() {
      const engine = yield* Activities
      const sent: Array<string> = []
      const apnsBusy = yield* Deferred.make<void>()
      const slowSend = (pushes: ReadonlyArray<Push>) =>
        Effect.andThen(Deferred.await(apnsBusy), Effect.sync(() => sent.push(...tags(pushes))))
      const send = (pushes: ReadonlyArray<Push>) => Effect.sync(() => sent.push(...tags(pushes)))
      const first = yield* Effect.forkChild(engine.handle(ev.added(), slowSend))
      yield* settle
      const second = yield* Effect.forkChild(engine.handle(ev.grabbed(), send))
      yield* settle
      // The second change waits for the first one's pushes to leave.
      expect(sent).toEqual([])
      yield* Deferred.succeed(apnsBusy, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      expect(sent).toEqual(["Start:0", "Update:1"])
    })))

  it.effect("a turned-off flow starts nothing", () =>
    run(
      Effect.gen(function*() {
        expect(yield* (yield* Activities).handle(ev.added())).toEqual([])
      }),
      [{ ...download, enabled: false }]
    ))
})

describe("playback flow", () => {
  const tv = { kind: "playback" as const, key: "playback:s1:i1", title: "Dune", player: "TV Salon" }
  const playing = (endsAt: number) => ({
    type: "playback.started" as const,
    subject: tv,
    values: { paused: false, startsAt: 0, endsAt }
  })
  const position = (values: object) => ({ type: "playback.progress" as const, subject: tv, values })

  it.effect("one step that stays while playing, and ends on stop", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        const start = yield* engine.handle(playing(999_000))
        expect(tags(start)).toEqual(["Start:0"])
        expect(start[0]!.activity.endedAt).toBeNull()
        // Kept, so the iPhone's list can say where it plays.
        expect(start[0]!.activity.playback).toEqual({ player: "TV Salon" })
        const stop = yield* engine.handle({ type: "playback.stopped", subject: tv })
        expect(tags(stop)).toEqual(["End:0"])
        expect(stop[0]!.activity.tone).toBe("done")
      }),
      [playback]
    ))

  it.effect("the end time drifting by milliseconds pushes nothing; a pause goes at once; a seek within 5 s", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        yield* engine.handle(playing(3_600_000))
        yield* TestClock.adjust("15 seconds")
        expect(yield* engine.handle(position({ paused: false, startsAt: 3, endsAt: 3_600_004 }))).toEqual([])
        yield* TestClock.adjust("1 second")
        const paused = yield* engine.handle(position({ paused: true, progress: 0.25 }))
        expect(paused.map((push) => push.activity.values.paused)).toEqual([true])
        yield* TestClock.adjust("1 second")
        expect((yield* engine.handle(position({ paused: false, startsAt: 0, endsAt: 3_000_000 }))).length).toBe(1)
      }),
      [playback]
    ))

  it.effect("a seek goes 5 s after the last push: only a download's progress waits 2 min", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        yield* engine.handle(playing(3_600_000))
        yield* TestClock.adjust("4 seconds")
        expect(yield* engine.handle(position({ paused: false, startsAt: 0, endsAt: 3_000_000 }))).toEqual([])
        yield* TestClock.adjust("1 second")
        expect(tags(yield* engine.tick())).toEqual(["Update:0"])
      }),
      [playback]
    ))

  it.effect("expires after 15 min without news", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        yield* engine.handle(playing(999_000))
        yield* TestClock.adjust("16 minutes")
        expect(tags(yield* engine.tick())).toEqual(["End:0"])
      }),
      [playback]
    ))

  it.effect("it follows some viewers: another's playback starts nothing, nor one of no named viewer", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        const by = (viewer?: string) => ({
          type: "playback.started" as const,
          subject: { ...tv, key: `playback:s:${viewer}`, ...(viewer === undefined ? {} : { viewer }) }
        })
        expect(yield* engine.handle(by("Guest"))).toEqual([])
        expect(yield* engine.handle(by())).toEqual([])
        expect(tags(yield* engine.handle(by("Admin")))).toEqual(["Start:0"])
      }),
      [{ ...playback, filter: { viewers: { names: ["Admin"], notNamed: false } } }]
    ))

  it.effect("it follows some players: a playback on another starts nothing; no player named is every player", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        const on = (player: string) => ({
          type: "playback.started" as const,
          subject: { ...tv, key: `playback:s:${player}`, player }
        })
        // The second flow names none: it follows both.
        expect(tags(yield* engine.handle(on("iPad")))).toEqual(["Start:0"])
        expect(tags(yield* engine.handle(on(tv.player)))).toEqual(["Start:0", "Start:0"])
      }),
      [{ ...playback, filter: { players: [tv.player] } }, { ...playback, id: "every", filter: { players: [] } }]
    ))

  it.effect("its player and its viewer both count: a followed player's playback of a viewer not followed starts nothing", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        const start = (viewer: string) => ({ type: "playback.started" as const, subject: { ...tv, viewer } })
        expect(yield* engine.handle(start("Guest"))).toEqual([])
        expect(tags(yield* engine.handle(start("Admin")))).toEqual(["Start:0"])
      }),
      [{ ...playback, filter: { players: [tv.player], viewers: { names: ["Admin"], notNamed: false } } }]
    ))
})

describe("request flow", () => {
  const dune = {
    kind: "request" as const,
    key: "request:1",
    title: "Dune",
    mediaType: "movie" as const,
    requester: "Julie"
  }

  it.effect("pending then approved; approved alone starts nothing", () =>
    run(
      Effect.gen(function*() {
        const engine = yield* Activities
        expect(yield* engine.handle({ type: "request.approved", subject: dune })).toEqual([])
        expect(tags(yield* engine.handle({ type: "request.pending", subject: dune }))).toEqual(["Start:0"])
        expect(tags(yield* engine.handle({ type: "request.approved", subject: dune }))).toEqual(["End:1"])
      }),
      [requestFlow]
    ))
})

describe("a flow edited under a running activity", () => {
  // The download flow with only its first two steps: an activity on "imported" (2) lost its step.
  const shortened: Flow = { ...download, steps: download.steps.slice(0, 2) }
  const onImported = onEvent(emptyState, [download], ev.imported(), 0).state

  it("removing Ready to watch ends a download already at Imported exactly once", () => {
    const imported = { ...download.steps[2]!, id: "imported", on: "media.imported" as const }
    const five = { ...download, steps: [...download.steps.slice(0, 3), imported, download.steps[3]!] }
    const four = { ...five, steps: five.steps.slice(0, 4) }
    const waiting = onEvent(emptyState, [five], ev.imported(), 0).state
    expect(onTick(waiting, [five], 1000).pushes).toEqual([])
    const ended = onTick(waiting, [four], 2000)
    expect(tags(ended.pushes)).toEqual(["End:3"])
    expect(ended.pushes[0]?.activity).toMatchObject({ endedAt: 2000, tone: "active" })
    expect(onTick(ended.state, [four], 3000).pushes).toEqual([])
    expect(ended.state.activities.size).toBe(0)
  })

  it("an import after the client reached 100 percent is still recorded for the media server", () => {
    const grabbed = onEvent(emptyState, [download], ev.grabbed(), 0).state
    const full = onEvent(grabbed, [download], ev.progress(1), 1000).state
    expect([...full.activities.values()][0]!.imported).toBe(false)
    const imported = onEvent(full, [download], ev.imported(), 2000)
    expect(imported.pushes).toEqual([])
    expect([...imported.state.activities.values()][0]!.imported).toBe(true)
  })

  it("a tick ends it and forgets it, like a deleted flow", () => {
    const { pushes, state } = onTick(onImported, [shortened], 1_000)
    expect(tags(pushes)).toEqual(["End:2"])
    expect(state.activities.size).toBe(0)
  })

  it("a data event ends it and forgets it", () => {
    const { pushes, state } = onEvent(onImported, [shortened], ev.progress(0.5), 1_000)
    expect(tags(pushes)).toEqual(["End:2"])
    expect(state.activities.size).toBe(0)
  })
})

describe("a flow disabled under a running activity", () => {
  const disabled: Flow = { ...download, enabled: false }
  const onGrabbed = onEvent(emptyState, [download], ev.grabbed(), 0).state

  it("a tick ends it and forgets it", () => {
    const { pushes, state } = onTick(onGrabbed, [disabled], 1_000)
    expect(tags(pushes)).toEqual(["End:1"])
    expect(state.activities.size).toBe(0)
  })

  it("a data event ends it instead of updating it", () => {
    const { pushes, state } = onEvent(onGrabbed, [disabled], ev.progress(0.5), 1_000)
    expect(tags(pushes)).toEqual(["End:1"])
    expect(state.activities.size).toBe(0)
  })
})

describe("a title deleted", () => {
  const severance: Subject = { kind: "media", key: "series:tvdb:7:dl:abc", title: "Severance", mediaType: "series" }
  const other: Subject = { kind: "media", key: "series:tvdb:70:dl:def", title: "Other", mediaType: "series" }

  it("its search ends off the screen at once and is forgotten; another title's stays", () => {
    const searching = onEvent(emptyState, [download], ev.added(), 0).state
    const both = onEvent(searching, [download], ev.added({ ...dune, key: "movie:tmdb:2" }), 0).state
    const { pushes, state } = onDeleted(both, "movie:tmdb:1", 1_000)
    expect(pushes.map((push) => [push._tag, push.activity.subjectKey, push.deleted])).toEqual([
      ["End", "movie:tmdb:1", true]
    ])
    expect(pushes[0]!.activity.endedAt).toBe(1_000)
    expect([...state.activities.values()].map((activity) => activity.subjectKey)).toEqual(["movie:tmdb:2"])
  })

  it("a series: every torrent's activity, not another series' whose id starts the same", () => {
    const grabbed = onEvent(emptyState, [download], ev.grabbed("abc", severance), 0).state
    const both = onEvent(grabbed, [download], ev.grabbed("def", other), 0).state
    const { pushes, state } = onDeleted(both, "series:tvdb:7", 1_000)
    expect(tags(pushes)).toEqual(["End:1"])
    expect([...state.activities.keys()]).toEqual(["download|series:tvdb:70:dl:def"])
  })

  it("one ended already is forgotten without a push; none of it: nothing changes", () => {
    const ended = onEvent(onEvent(emptyState, [download], ev.added(), 0).state, [download], ev.available(), 0).state
    const { pushes, state } = onDeleted(ended, "movie:tmdb:1", 1_000)
    expect(pushes).toEqual([])
    expect(state.activities.size).toBe(0)
    expect(onDeleted(ended, "movie:tmdb:9", 1_000).state).toBe(ended)
  })
})
