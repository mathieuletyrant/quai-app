import {
  type JournalEntry,
  type JournalMetadatum,
  type JournalPage as Page,
  type JournalSource,
  journalSourceNames,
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
  { value: "info", label: tell("journal.level.all") },
  { value: "warn", label: tell("journal.level.warnings") },
  { value: "error", label: tell("journal.level.errors") }
] as const

const subtitle = (paused: boolean) =>
  paused
    ? tell("journal.subtitle.paused")
    : tell("journal.subtitle.live")

/** `value`, once it stopped changing for `ms`. */
function useSettled<A>(value: A, ms: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** The lines Quai Cloud took in since the page opened, polled every 2 s: oldest first, `freshLineIds` the last batch's. */
function useLiveLines() {
  const [live, setLive] = useState<
    { readonly lines: ReadonlyArray<JournalEntry>; readonly freshLineIds: ReadonlySet<string> }
  >({ lines: [], freshLineIds: new Set() })
  useEffect(() => {
    let cursor: string | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const poll = () => {
      call((api) => api.consoleJournal.since({ query: cursor === undefined ? {} : { cursor } })).then((tail) => {
        const isFirstPoll = cursor === undefined
        cursor = tail.cursor
        if (tail.entries.length === 0 || stopped) return
        setLive((currentLive) => ({
          lines: [...currentLive.lines, ...tail.entries].slice(-liveCap),
          freshLineIds: isFirstPoll ? new Set() : new Set(tail.entries.map((entry) => entry.id))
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
  const [isScrolledAway, setIsScrolledAway] = useState(false)
  useEffect(() => {
    const onScroll = () => setIsScrolledAway(window.scrollY > 400)
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])
  return isScrolledAway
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
      <PageBar title={tell("journal.title")} subtitle={subtitle(frozenAt !== null)}>
        <LiveState paused={frozenAt !== null} />
        <Button
          variant="secondary"
          icon={frozenAt === null ? "pause" : "play"}
          onClick={frozenAt === null ? pause : jumpToLatest}
        >
          {frozenAt === null ? tell("journal.pause") : tell("journal.resume")}
        </Button>
      </PageBar>
      {/* Room at the bottom for "Jump to latest", over the last lines. */}
      <PageBody className="pb-24 md:pb-24">
        <FilterBar filters={filters} search={search} onFilters={setFilters} onSearch={setSearch} />
        <ErrorCallout
          error={history.error}
          title={tell("journal.readFailed")}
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
              firstPage={page}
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
      {paused ? tell("journal.paused") : tell("journal.live")}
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
        label={tell("journal.level.label")}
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
        placeholder={tell("journal.search")}
        aria-label={tell("journal.search")}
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
          <MenuLabel>{tell("journal.sources.title")}</MenuLabel>
          {journalSources.map((source) => (
            <MenuItem
              key={source}
              icon={sourceIcon[source]}
              aria-pressed={sources.includes(source)}
              onClick={() => toggle(source)}
            >
              <span className="flex-1">{journalSourceNames[source]}</span>
              {sources.includes(source) && <Icon name="check" size={14} className="text-accent" />}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem icon="reset" disabled={sources.length === 0} onClick={() => onChange([])}>
            {tell("journal.sources.all")}
          </MenuItem>
        </>
      )}
    </Popover>
  )
}

/** The first page and the older ones asked for, with what came in live on top. */
function JournalHistory({ firstPage, filters, live, frozenAt, onSubject }: {
  firstPage: Page
  filters: JournalFilters
  live: { readonly lines: ReadonlyArray<JournalEntry>; readonly freshLineIds: ReadonlySet<string> }
  frozenAt: string | null
  onSubject: (line: JournalEntry) => void
}) {
  // Until an older page came, whether there is more is the first page's say.
  const [olderPages, setOlderPages] = useState<
    { readonly entries: ReadonlyArray<JournalEntry>; readonly more: boolean | null }
  >({
    entries: [],
    more: null
  })
  const hasMore = olderPages.more ?? firstPage.more
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const history = [...firstPage.entries, ...olderPages.entries]
  const { lines } = visibleLines(live.lines, history, filters, frozenAt)
  const [now] = useState(() => Date.now())

  const loadOlder = () => {
    setLoading(true)
    const oldestLineId = history.at(-1)?.id
    call((api) => api.consoleJournal.history({ query: { ...historyQuery(filters, oldestLineId), limit: pageSize } }))
      .then((page) => {
        setOlderPages((current) => ({ entries: [...current.entries, ...page.entries], more: page.more }))
        setError(null)
      }, setError)
      .finally(() => setLoading(false))
  }

  return (
    <>
      {firstPage.kept === "memory" && (
        <Callout
          tone="warn"
          icon="unlink"
          title={tell("journal.memory.title")}
        >
          {tell("journal.memory.body")}
        </Callout>
      )}
      {/* Clipped, not hidden: the day headings stay sticky. */}
      <Panel flush className="overflow-clip">
        <JournalLines lines={lines} now={now} freshLineIds={live.freshLineIds} onSubject={onSubject} />
      </Panel>
      <ErrorCallout
        error={error}
        title={tell("journal.olderFailed")}
      />
      {hasMore && (
        <div className="flex justify-center">
          <Button variant="secondary" icon="arrowDown" disabled={loading} onClick={loadOlder}>
            {loading
              ? tell("journal.loading")
              : tell("journal.loadOlder")}
          </Button>
        </div>
      )}
    </>
  )
}

function JournalLines({ lines, now, freshLineIds, onSubject }: {
  lines: ReadonlyArray<JournalEntry>
  now: number
  freshLineIds: ReadonlySet<string>
  onSubject: (line: JournalEntry) => void
}) {
  if (lines.length === 0) {
    return (
      <EmptyState icon="journal" title={tell("journal.empty.title")}>
        {tell("journal.empty.body")}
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
              isFresh={freshLineIds.has(line.id)}
              onSubject={() => onSubject(line)}
            />
          ))}
        </div>
      ))}
    </LogList>
  )
}

/** One line: time, level, source, what happened; its title (a click narrows to it) and its iPhone. */
function JournalRow({ line, isFresh, onSubject }: { line: JournalEntry; isFresh: boolean; onSubject: () => void }) {
  return (
    <LogLine
      time={timeLabel(line.at)}
      tone={levelTone[line.level]}
      source={journalSourceNames[line.source]}
      icon={sourceIcon[line.source]}
      fresh={isFresh}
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
          title={tell("journal.onlyTitle", { title: line.title })}
          onClick={onSubject}
        >
          {line.title}
        </LogTag>
      )}
    </>
  )
}

/** "Indexer: C411 (Prowlarr)", a metadata tag's hover. */
const metadatumLabel = (item: JournalMetadatum) => tell("journal.metadatum", { label: item.label, value: item.value })

const jumpToLatestLabel = tell("journal.jumpToLatest")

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
