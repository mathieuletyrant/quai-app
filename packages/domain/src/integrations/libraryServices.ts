import type { TitleKind } from "@quai/api"
import type { LibraryServiceApi } from "./libraryService.ts"
import { radarrLibrary } from "./radarr.ts"
import { sonarrLibrary } from "./sonarr.ts"

/**
 * Every library service Quai reads, by the kind of title it holds. Adding one is writing
 * `LibraryServiceApi` for it and listing it here: a kind left out doesn't compile.
 */
export const libraryServices = {
  movie: radarrLibrary,
  series: sonarrLibrary
} as const satisfies Record<TitleKind, LibraryServiceApi>

/** The library service that holds the titles of a kind. */
export const libraryServiceOf = (kind: TitleKind): LibraryServiceApi => libraryServices[kind]
