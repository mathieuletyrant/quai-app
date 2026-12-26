import {
  type JournalEntry,
  type JournalMetadatum,
  type JournalPage as Page,
  type JournalSource,
  journalSources,
  metadataBesideText
} from "@quai/api"
import { useEffect, useState } from "react"
import { call, useLink } from "../../client.ts"
import { useLoad } from "../../load.ts"
import { tell } from "../../text.ts"
import {
  Async,
  Button,
  Callout,
  cx,
  EmptyState,
  ErrorCallout,
  Icon,
  LogDay,
  LogLine,
  LogList,
  LogTag,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  PageBar,
  PageBody,
  Panel,
  Popover,
  SearchField,
  Segmented,
  SkeletonList,
  StatusDot
} from "../../ui"
import {
  byDay,
  heldLabel,
  historyQuery,
  type JournalFilters,
  levelTone,
  noFilters,
  sourceIcon,
  sourceName,
  sourcesLabel,
  timeLabel,
  visibleLines
} from "./feed.ts"

/** The live view asks for what's new this often. */
const pollMs = 2_000
/** Lines kept from the live view, newest last. */
const liveCap = 500
const pageSize = 100

const levels = [
  { value: "info", label: tell({ en: "All", fr: "Tout" }) },
  { value: "warn", label: tell({ en: "Warnings", fr: "Avertissements" }) },
  { value: "error", label: tell({ en: "Errors", fr: "Erreurs" }) }
] as const

const subtitle = (paused: boolean) =>
  paused
    ? tell({
      en: "Paused: new lines wait until you resume.",
      fr: "En pause\u00a0: les nouvelles lignes attendent que vous repreniez."
    })
    : tell({
      en: "What Quai did, live. Quai Home keeps 7 days of it.",
      fr: "Ce que Quai a fait, en direct. Quai Home en garde 7\u00a0jours."
    })

/** `value`, once it stopped changing for `ms`. */
function useSettled<A>(value: A, ms: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** The lines Quai Cloud took in since the page opened, polled every 2 s: oldest first, `fresh` the last batch. */
function useLiveLines() {
  const [live, setLive] = useState<
    { readonly lines: ReadonlyArray<JournalEntry>; readonly fresh: ReadonlySet<string> }
  >({ lines: [], fresh: new Set() })
  useEffect(() => {
    let cursor: string | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const poll = () => {
      call((api) => api.consoleJournal.since({ query: cursor === undefined ? {} : { cursor } })).then((tail) => {
        const first = cursor === undefined
        cursor = tail.cursor
        if (tail.entries.length === 0 || stopped) return
        setLive((current) => ({
          lines: [...current.lines, ...tail.entries].slice(-liveCap),
          fresh: first ? new Set() : new Set(tail.entries.map((entry) => entry.id))
        }))
      }, () => undefined).finally(() => {
        if (!stopped) timer = setTimeout(poll, pollMs)
      })
    }
    poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
  return live
}

/** Whether the page is scrolled away from its newest lines. */
function useScrolledAway() {
  const [away, setAway] = useState(false)
  useEffect(() => {
    const onScroll = () => setAway(window.scrollY > 400)
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])
  return away
}

/** The journal: what Quai did, newest on top, live, filtered by source, level, title and words. */
export function JournalPage() {
  const { epoch } = useLink()
  const [filters, setFilters] = useState<JournalFilters>(noFilters)
  const [search, setSearch] = useState("")
  const settledSearch = useSettled(search, 300)
  const applied = { ...filters, search: settledSearch }
  const key = JSON.stringify(historyQuery(applied))
  const history = useLoad(
    () => call((api) => api.consoleJournal.history({ query: { ...historyQuery(applied), limit: pageSize } })),
    [key, epoch]
  )
  const live = useLiveLines()
  const [frozenAt, setFrozenAt] = useState<string | null>(null)
  const away = useScrolledAway()

  const pause = () => setFrozenAt(live.lines.at(-1)?.id ?? "")
  const jumpToLatest = () => {
    setFrozenAt(null)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }
  const bySubject = (line: JournalEntry) =>
    line.subject !== undefined &&
    setFilters((current) => ({ ...current, subject: { key: line.subject!, title: line.title ?? line.subject! } }))

  return (
    <>
      <PageBar title={tell({ en: "Journal", fr: "Journal" })} subtitle={subtitle(frozenAt !== null)}>
        <LiveState paused={frozenAt !== null} />
        <Button
          variant="secondary"
          icon={frozenAt === null ? "pause" : "play"}
          onClick={frozenAt === null ? pause : jumpToLatest}
        >
          {frozenAt === null ? tell({ en: "Pause", fr: "Pause" }) : tell({ en: "Resume", fr: "Reprendre" })}
        </Button>
      </PageBar>
      {/* Room at the bottom for "Jump to latest", over the last lines. */}
      <PageBody className="pb-24 md:pb-24">
        <FilterBar filters={filters} search={search} onFilters={setFilters} onSearch={setSearch} />
        <ErrorCallout
          error={history.error}
          title={tell({ en: "Couldn't read the journal", fr: "Impossible de lire le journal" })}
        />
        <Async
          state={history}
          loading={
            <Panel flush>
              <SkeletonList count={6} />
            </Panel>
          }
        >
          {(page) => (
            <JournalHistory
              key={key}
              first={page}
              filters={applied}
              live={live}
              frozenAt={frozenAt}
              onSubject={bySubject}
            />
          )}
        </Async>
      </PageBody>
      <JumpToLatest
        held={visibleLines(live.lines, history.data?.entries ?? [], applied, frozenAt).held}
        away={away}
        onJump={jumpToLatest}
      />
    </>
  )
}

/** "● Live" while the page follows what comes in. */
function LiveState({ paused }: { paused: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-2 px-1 text-caption font-semibold",
        paused ? "text-muted" : "text-accent"
      )}
    >
      <StatusDot tone={paused ? "neutral" : "accent"} pulse={!paused} />
      {paused ? tell({ en: "Paused", fr: "En pause" }) : tell({ en: "Live", fr: "En direct" })}
    </span>
  )
}

/** Sources, level, words, and the title the page is narrowed to. */
function FilterBar({ filters, search, onFilters, onSearch }: {
  filters: JournalFilters
  search: string
  onFilters: (change: (filters: JournalFilters) => JournalFilters) => void
  onSearch: (search: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SourcePicker
        sources={filters.sources}
        onChange={(sources) => onFilters((current) => ({ ...current, sources }))}
      />
      <Segmented
        label={tell({ en: "Level", fr: "Niveau" })}
        value={filters.level}
        options={levels}
        onChange={(level) => onFilters((current) => ({ ...current, level }))}
      />
      {filters.subject !== null && (
        <Button
          variant="secondary"
          size="sm"
          icon="x"
          onClick={() => onFilters((current) => ({ ...current, subject: null }))}
        >
          {filters.subject.title}
        </Button>
      )}
      <SearchField
        className="w-full sm:ml-auto sm:w-64"
        placeholder={tell({ en: "Search the journal", fr: "Rechercher dans le journal" })}
        aria-label={tell({ en: "Search the journal", fr: "Rechercher dans le journal" })}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
    </div>
  )
}

/** Which sources to show: every one when none is picked. */
function SourcePicker(
  { sources, onChange }: {
    sources: ReadonlyArray<JournalSource>
    onChange: (sources: ReadonlyArray<JournalSource>) => void
  }
) {
  const toggle = (source: JournalSource) =>
    onChange(sources.includes(source) ? sources.filter((picked) => picked !== source) : [...sources, source])
  return (
    <Popover
      trigger={({ toggle: open }) => (
        <Button variant="secondary" size="sm" icon="server" onClick={open}>
          {sourcesLabel(sources)}
          <Icon name="chevronDown" size={13} className="text-muted" />
        </Button>
      )}
    >
      {() => (
        <>
          <MenuLabel>{tell({ en: "Sources", fr: "Sources" })}</MenuLabel>
          {journalSources.map((source) => (
            <MenuItem
              key={source}
              icon={sourceIcon[source]}
              aria-pressed={sources.includes(source)}
              onClick={() => toggle(source)}
            >
              <span className="flex-1">{sourceName(source)}</span>
              {sources.includes(source) && <Icon name="check" size={14} className="text-accent" />}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem icon="reset" disabled={sources.length === 0} onClick={() => onChange([])}>
            {tell({ en: "All sources", fr: "Toutes les sources" })}
          </MenuItem>
        </>
      )}
    </Popover>
  )
}

/** The first page and the older ones asked for, with what came in live on top. */
function JournalHistory({ first, filters, live, frozenAt, onSubject }: {
  first: Page
  filters: JournalFilters
  live: { readonly lines: ReadonlyArray<JournalEntry>; readonly fresh: ReadonlySet<string> }
  frozenAt: string | null
  onSubject: (line: JournalEntry) => void
}) {
  // Until an older page came, whether there is more is the first page's say.
  const [older, setOlder] = useState<{ readonly entries: ReadonlyArray<JournalEntry>; readonly more: boolean | null }>({
    entries: [],
    more: null
  })
  const more = older.more ?? first.more
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const history = [...first.entries, ...older.entries]
  const { lines } = visibleLines(live.lines, history, filters, frozenAt)
  const [now] = useState(() => Date.now())

  const loadOlder = () => {
    setLoading(true)
    const before = history.at(-1)?.id
    call((api) => api.consoleJournal.history({ query: { ...historyQuery(filters, before), limit: pageSize } }))
      .then((page) => {
        setOlder((current) => ({ entries: [...current.entries, ...page.entries], more: page.more }))
        setError(null)
      }, setError)
      .finally(() => setLoading(false))
  }

  return (
    <>
      {first.kept === "memory" && (
        <Callout
          tone="warn"
          icon="unlink"
          title={tell({ en: "Only the last lines", fr: "Seulement les dernières lignes" })}
        >
          {tell({
            en:
              "Quai Home is offline, or too old to keep a journal: this is what Quai Cloud holds in memory. The 7-day history comes back with it.",
            fr:
              "Quai Home est hors ligne, ou trop ancien pour tenir un journal\u00a0: voici ce que Quai Cloud garde en mémoire. L'historique de 7\u00a0jours revient avec lui."
          })}
        </Callout>
      )}
      {/* Clipped, not hidden: the day headings stay sticky. */}
      <Panel flush className="overflow-clip">
        <JournalLines lines={lines} now={now} fresh={live.fresh} onSubject={onSubject} />
      </Panel>
      <ErrorCallout
        error={error}
        title={tell({ en: "Couldn't read older lines", fr: "Impossible de lire les lignes plus anciennes" })}
      />
      {more && (
        <div className="flex justify-center">
          <Button variant="secondary" icon="arrowDown" disabled={loading} onClick={loadOlder}>
            {loading
              ? tell({ en: "Loading…", fr: "Chargement…" })
              : tell({ en: "Load older", fr: "Charger les plus anciennes" })}
          </Button>
        </div>
      )}
    </>
  )
}

function JournalLines({ lines, now, fresh, onSubject }: {
  lines: ReadonlyArray<JournalEntry>
  now: number
  fresh: ReadonlySet<string>
  onSubject: (line: JournalEntry) => void
}) {
  if (lines.length === 0) {
    return (
      <EmptyState icon="journal" title={tell({ en: "Nothing here yet", fr: "Rien ici pour l'instant" })}>
        {tell({
          en: "What Quai does shows here as it happens: webhooks, Live Activities, pushes, buttons pressed.",
          fr:
            "Ce que Quai fait s'affiche ici au fur et à mesure\u00a0: webhooks, Activités en direct, push, boutons pressés."
        })}
      </EmptyState>
    )
  }
  return (
    <LogList>
      {byDay(lines, now).map((day) => (
        <div key={day.label}>
          <LogDay>{day.label}</LogDay>
          {day.lines.map((line) => (
            <JournalRow
              key={line.id}
              line={line}
              fresh={fresh.has(line.id)}
              onSubject={() => onSubject(line)}
            />
          ))}
        </div>
      ))}
    </LogList>
  )
}

/** One line: time, level, source, what happened; its title (a click narrows to it) and its iPhone. */
function JournalRow({ line, fresh, onSubject }: { line: JournalEntry; fresh: boolean; onSubject: () => void }) {
  return (
    <LogLine
      time={timeLabel(line.at)}
      tone={levelTone[line.level]}
      source={sourceName(line.source)}
      icon={sourceIcon[line.source]}
      fresh={fresh}
      aside={<RowTags line={line} onSubject={onSubject} />}
    >
      {line.text}
    </LogLine>
  )
}

function RowTags({ line, onSubject }: { line: JournalEntry; onSubject: () => void }) {
  const metadata = metadataBesideText(line)
  if (line.title === undefined && line.deviceName === undefined && metadata.length === 0) return null
  return (
    <>
      {metadata.map((item) => <LogTag key={item.label} icon="info" title={metadatumLabel(item)}>{item.value}</LogTag>)}
      {line.deviceName !== undefined && <LogTag icon="phone">{line.deviceName}</LogTag>}
      {line.title !== undefined && line.subject !== undefined && (
        <LogTag
          icon="filter"
          title={tell({ en: `Only ${line.title}`, fr: `Seulement ${line.title}` })}
          onClick={onSubject}
        >
          {line.title}
        </LogTag>
      )}
    </>
  )
}

/** "Indexer: C411 (Prowlarr)", a metadata tag's hover. */
const metadatumLabel = (item: JournalMetadatum) =>
  tell({ en: `${item.label}: ${item.value}`, fr: `${item.label}\u00a0: ${item.value}` })

const jumpToLatestLabel = tell({ en: "Jump to latest", fr: "Revenir aux dernières lignes" })

/** Back to the newest lines: shown while paused with lines waiting, or scrolled away. */
function JumpToLatest({ held, away, onJump }: { held: number; away: boolean; onJump: () => void }) {
  if (held === 0 && !away) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      <Button className="pointer-events-auto shadow-pop" icon="arrowUp" onClick={onJump}>
        {held > 0 ? `${jumpToLatestLabel} · ${heldLabel(held)}` : jumpToLatestLabel}
      </Button>
    </div>
  )
}
