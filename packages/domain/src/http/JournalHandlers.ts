import { appJournalKinds, defaultJournalPage, JournalSource, QuaiApi } from "@quai/api"
import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Journal } from "../journal/Journal.ts"
import { AppReads } from "./AppReads.ts"

const isSource = Schema.is(JournalSource)

/** `radarr,sonarr` → the sources it names; unknown names are left out. */
export const sourcesOf = (list: string | undefined) =>
  (list ?? "").split(",").map((source) => source.trim()).filter(isSource)

/** The console's Journal: `/console-api/journal`, history from Quai Home, and the live tail. */
export const JournalHandlers = HttpApiBuilder.group(QuaiApi, "consoleJournal", (handlers) =>
  Effect.gen(function*() {
    const journal = yield* Journal
    return handlers
      .handle("history", ({ query }) => {
        const sources = sourcesOf(query.source)
        return journal.history({
          limit: query.limit ?? defaultJournalPage,
          ...(query.before === undefined ? {} : { before: query.before }),
          ...(sources.length === 0 ? {} : { sources }),
          ...(query.level === undefined ? {} : { level: query.level }),
          ...(query.subject === undefined ? {} : { subject: query.subject }),
          ...(query.search === undefined || query.search.trim() === "" ? {} : { search: query.search })
        })
      })
      .handle("since", ({ query }) => journal.since(query.cursor))
  }))

/**
 * The app's journal, `/api/journal`: only `appJournalKinds`, filtered again here so that no
 * other kind ever reaches the app, whatever the page holds.
 */
export const AppJournalHandlers = HttpApiBuilder.group(QuaiApi, "journal", (handlers) =>
  Effect.gen(function*() {
    const journal = yield* Journal
    return handlers.handle("recent", ({ query }) =>
      Effect.gen(function*() {
        const appReads = yield* AppReads.ofRequest
        const page = yield* journal.history({
          limit: query.limit ?? defaultJournalPage,
          ...(query.before === undefined ? {} : { before: query.before }),
          kinds: appJournalKinds
        })
        const shownEntries = page.entries.filter((entry) =>
          appJournalKinds.includes(entry.kind) && appReads.readsService(entry.source)
        )
        return { ...page, entries: shownEntries }
      }))
  }))
