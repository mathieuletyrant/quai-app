import type { Json } from "./movedDates.ts"

/**
 * Which reads of the contract the demo home in the app answers, and under which key it finds each.
 * A read without an id is found in the contract (`openapi.json`) itself: a new one is recorded
 * with nothing to write here. A read with an id says below where its ids come from.
 */

/** One read: its path as the app writes it, and its query. */
export interface Read {
  readonly path: string
  readonly query?: Readonly<Record<string, string>>
  /** Recorded once and answered whatever the query (the Search, whatever is typed). */
  readonly whateverTheQuery?: boolean
}

/** What was recorded so far: the body of each answer, by its key. */
export type Recorded = ReadonlyMap<string, Json>

const queryOf = (read: Read): string =>
  Object.entries(read.query ?? {})
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([name, value]) => `${name}=${value}`)
    .join("&")

/** How the app finds an answer: `GET /api/storage?marks=withFreeUpSpace&period=7d`, the query sorted by name. */
export const keyOf = (read: Read): string => {
  const query = read.whateverTheQuery === true ? "" : queryOf(read)
  return `GET ${read.path}${query === "" ? "" : `?${query}`}`
}

/** The address to ask the preview server, ids and values percent-encoded. */
export const urlOf = (read: Read): string => {
  const path = read.path.split("/").map(encodeURIComponent).join("/")
  const query = new URLSearchParams(read.query ?? {}).toString()
  return `${path}${query === "" ? "" : `?${query}`}`
}

// MARK: The contract

interface Schema {
  readonly $ref?: string
  readonly enum?: ReadonlyArray<string>
}

interface Parameter {
  readonly name: string
  readonly in: string
  readonly required?: boolean
  readonly schema: Schema
}

interface Body {
  readonly content?: { readonly "application/json"?: { readonly schema?: Schema } }
}

interface Operation {
  readonly operationId: string
  readonly parameters?: ReadonlyArray<Parameter>
  readonly requestBody?: Body
  readonly responses: Readonly<Record<string, Body>>
}

/** What this reads of `openapi.json`. */
export interface Contract {
  readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>
  readonly components: { readonly schemas: Readonly<Record<string, Schema>> }
}

/** The app's routes. The console's (`/console-api`) are never called by the app. */
const isAppPath = (path: string) => path.startsWith("/api/")

const hasId = (path: string) => path.includes("{")

/** The values a query parameter can take, when the contract lists them. */
const valuesOf = (contract: Contract, parameter: Parameter): ReadonlyArray<string> | undefined => {
  const named = parameter.schema.$ref?.split("/").at(-1)
  return named === undefined ? parameter.schema.enum : contract.components.schemas[named]?.enum
}

const queryParameters = (operation: Operation) =>
  (operation.parameters ?? []).filter(({ in: where }) => where === "query")

/** A query the contract can't list the values of, and can't do without: the Search's. */
const needsAQuery = (contract: Contract, operation: Operation) =>
  queryParameters(operation).some((parameter) =>
    parameter.required === true && valuesOf(contract, parameter) === undefined
  )

/** Every way to ask with the listed values: each parameter with one of its values, or left out. */
const queries = (contract: Contract, operation: Operation): ReadonlyArray<Record<string, string>> => {
  let all: ReadonlyArray<Record<string, string>> = [{}]
  for (const parameter of queryParameters(operation)) {
    const values = valuesOf(contract, parameter)
    if (values === undefined) continue
    const asked = (query: Record<string, string>) => values.map((value) => ({ ...query, [parameter.name]: value }))
    // A parameter the route can't do without is never left out.
    all = all.flatMap((query) => parameter.required === true ? asked(query) : [query, ...asked(query)])
  }
  return all
}

/** The reads found in the contract alone: every one `readsWithIds` doesn't ask its own way. */
export const plainReads = (contract: Contract): ReadonlyArray<Read> =>
  Object.entries(contract.paths).flatMap(([path, operations]) => {
    const read = operations["get"]
    if (read === undefined || !isAppPath(path) || path in readsWithIds) return []
    if (hasId(path) || needsAQuery(contract, read)) return []
    return queries(contract, read).map((query) => ({ path, query }))
  })

// MARK: The reads with an id

const isRecord = (value: Json | undefined): value is { readonly [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Every object in the answers recorded so far, however deep. */
const everyObject = (recorded: Recorded): ReadonlyArray<{ readonly [key: string]: Json }> => {
  const found: Array<{ readonly [key: string]: Json }> = []
  const visit = (value: Json): void => {
    if (Array.isArray(value)) value.forEach(visit)
    if (!isRecord(value)) return
    found.push(value)
    Object.values(value).forEach(visit)
  }
  recorded.forEach(visit)
  return found
}

const unique = (values: ReadonlyArray<string>) => [...new Set(values)]

/** The ids of an answer's `items`: the library's titles, the fixes. */
const itemIds = (recorded: Recorded, key: string): ReadonlyArray<string> => {
  const answer = recorded.get(key)
  const items = isRecord(answer) && Array.isArray(answer["items"]) ? answer["items"] : []
  return items.flatMap((item: Json) => (isRecord(item) && typeof item["id"] === "string" ? [item["id"]] : []))
}

const libraryIds = (recorded: Recorded) => itemIds(recorded, "GET /api/library")
const fixIds = (recorded: Recorded) => itemIds(recorded, "GET /api/fixes")
const spottedIds = (recorded: Recorded) => itemIds(recorded, "GET /api/spotted")

interface NamedTitle {
  readonly kind: string
  readonly tmdbId: string
  /** A series' id at TheTVDB, when the answer says it: Sonarr adds by it. */
  readonly tvdbId?: string
}

/** Every title any answer names by its kind and TMDB id: found, suggested, recommended. */
const titles = (recorded: Recorded): ReadonlyArray<NamedTitle> => {
  const named = new Map<string, NamedTitle>()
  for (const value of everyObject(recorded)) {
    const { kind, tmdbId, tvdbId } = value
    if ((kind !== "movie" && kind !== "series") || typeof tmdbId !== "number") continue
    const title = { kind, tmdbId: `${tmdbId}`, ...(typeof tvdbId === "number" ? { tvdbId: `${tvdbId}` } : {}) }
    // The answer that says the most about a title wins: the Search names a series' TVDB id, a suggestion doesn't.
    if (!named.has(`${kind}/${tmdbId}`) || title.tvdbId !== undefined) named.set(`${kind}/${tmdbId}`, title)
  }
  return [...named.values()]
}

/** Every person any answer names: a title's cast and crew. */
const personIds = (recorded: Recorded): ReadonlyArray<string> =>
  unique(
    everyObject(recorded).flatMap((value) => typeof value["personId"] === "number" ? [`${value["personId"]}`] : [])
  )

/** A title the demo's Search finds: the Search is recorded once, with it. */
const searched = "sintel"

/**
 * The reads the contract alone doesn't say how to ask: where their ids come from, read from the
 * answers recorded before them. A read of the contract missing here fails `unrecordedReads`.
 */
export const readsWithIds: Readonly<Record<string, (recorded: Recorded) => ReadonlyArray<Read>>> = {
  "/api/search": () => [{ path: "/api/search", query: { query: searched }, whateverTheQuery: true }],
  "/api/search/series/{tmdbId}": (recorded) =>
    titles(recorded).filter(({ kind }) => kind === "series").map(({ tmdbId }) => ({
      path: `/api/search/series/${tmdbId}`
    })),
  "/api/titles/{kind}/{tmdbId}": (recorded) =>
    titles(recorded).map(({ kind, tmdbId }) => ({ path: `/api/titles/${kind}/${tmdbId}` })),
  "/api/people/{id}": (recorded) => personIds(recorded).map((id) => ({ path: `/api/people/${id}` })),
  "/api/library/add-choices": (recorded) =>
    titles(recorded).map((title) => ({ path: "/api/library/add-choices", query: { ...title } })),
  "/api/library/{id}": (recorded) => libraryIds(recorded).map((id) => ({ path: `/api/library/${id}` })),
  "/api/library/{id}/torrents": (recorded) =>
    libraryIds(recorded).map((id) => ({ path: `/api/library/${id}/torrents` })),
  "/api/library/{id}/subtitles": (recorded) =>
    libraryIds(recorded).map((id) => ({ path: `/api/library/${id}/subtitles` })),
  "/api/library/{id}/releases": (recorded) =>
    libraryIds(recorded).map((id) => ({ path: `/api/library/${id}/releases` })),
  "/api/library/{id}/deletion": (recorded) =>
    libraryIds(recorded).map((id) => ({ path: `/api/library/${id}/deletion` })),
  "/api/fixes/{id}/import": (recorded) => fixIds(recorded).map((id) => ({ path: `/api/fixes/${id}/import` })),
  "/api/fixes/{id}/releases": (recorded) => fixIds(recorded).map((id) => ({ path: `/api/fixes/${id}/releases` })),
  "/api/spotted/{id}": (recorded) => spottedIds(recorded).map((id) => ({ path: `/api/spotted/${id}` }))
}

/** The reads of the contract nothing here records: a new one with an id, until `readsWithIds` has it. */
export const unrecordedReads = (contract: Contract): ReadonlyArray<string> =>
  Object.entries(contract.paths).flatMap(([path, operations]) => {
    const read = operations["get"]
    if (read === undefined || !isAppPath(path) || path in readsWithIds) return []
    return hasId(path) || needsAQuery(contract, read) ? [path] : []
  })

// MARK: What the demo home does with a write

/**
 * The app's own housekeeping, which nobody taps: this iPhone's tokens, the activities it shows,
 * leaving. The demo home answers them "done" (204) and does nothing.
 */
const quietOperations = ["updateDevice", "reportActivityToken", "reportShownActivities", "leaveHome"]

const jsonSchema = (body: Body | undefined) => body?.content?.["application/json"]?.schema?.$ref

/** `PATCH /api/devices/me` and the other quiet writes, as the app's demo home finds them. */
export const quietWrites = (contract: Contract): ReadonlyArray<string> =>
  Object.entries(contract.paths).flatMap(([path, operations]) =>
    Object.entries(operations)
      .filter(([, operation]) => quietOperations.includes(operation.operationId))
      .map(([method]) => `${method.toUpperCase()} ${path}`)
  )

/**
 * The settings the demo home keeps: a path read with `GET` and saved with `PUT`, the same shape
 * both ways (this iPhone's preferences, the fixes' and the alerts' settings). What is saved there
 * is answered back, and read again after it, until the app restarts.
 */
export const keptSettings = (contract: Contract): ReadonlyArray<string> =>
  Object.entries(contract.paths).flatMap(([path, operations]) => {
    const read = jsonSchema(operations["get"]?.responses["200"])
    const saved = operations["put"]
    if (read === undefined || saved === undefined || !isAppPath(path) || hasId(path)) return []
    return jsonSchema(saved.requestBody) === read && jsonSchema(saved.responses["200"]) === read ? [path] : []
  })
