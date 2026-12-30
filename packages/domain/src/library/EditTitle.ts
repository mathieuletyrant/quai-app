import { type EditChoices, type EditTitle, type JournalMetadatum, say, SeriesType } from "@quai/api"
import { Schema } from "effect"
import type { QualityProfiles, Tags } from "../integrations/arr.ts"
import { amongListed, byLabel, distinctInOrder, sameFolder, unlistedTag } from "./AddTitle.ts"

/**
 * Edit (GLOSSARY): a title's quality profile, its root folder, its tags and a series' type, changed in Radarr
 * or Sonarr from its page. Only what differs from what the title has is written, in one call; a new
 * root folder moves its files. Nothing is searched.
 */

/** What Radarr or Sonarr says of a title that Edit can change. */
export interface Edited {
  readonly title: string
  readonly qualityProfileId?: number | undefined
  readonly rootFolderPath?: string | undefined
  readonly tags?: ReadonlyArray<number> | undefined
  /** A series'; a movie has none. */
  readonly seriesType?: string | undefined
}

const isSeriesType = Schema.is(SeriesType)

/** Sonarr's type when it is one of its three. */
export const seriesTypeOf = (type: string | undefined): SeriesType | undefined => isSeriesType(type) ? type : undefined

/** What Radarr or Sonarr offers a title of its own: its quality profiles, its root folders and its tags. */
export interface Offered {
  readonly profiles: typeof QualityProfiles.Type
  readonly folders: ReadonlyArray<string>
  /** Absent when the service didn't list them. */
  readonly tags?: typeof Tags.Type
}

/** What Edit offers for a title: the service's profiles, folders and tags, and the title's own among them. */
export const editChoices = (title: Edited, { folders, profiles, tags = [] }: Offered): EditChoices => {
  const profile = profiles.find((listedProfile) => listedProfile.id === title.qualityProfileId)
  const folder = folders.find((listedFolder) => sameFolder(listedFolder, title.rootFolderPath))
  const seriesType = seriesTypeOf(title.seriesType)
  return {
    profiles,
    folders,
    ...(profile === undefined ? {} : { qualityProfileId: profile.id }),
    ...(folder === undefined ? {} : { rootFolderPath: folder }),
    ...(seriesType === undefined ? {} : { seriesType }),
    tags: byLabel(tags),
    tagIds: amongListed(title.tags ?? [], tags)
  }
}

/** What an edit changes: only what differs, a folder as its service lists it, and the journal's words for it. */
export interface EditPlan {
  readonly changes: EditTitle
  /** "quality profile 2160p", "moved to /movies-4k", "series type anime", "tags fr, kids", "no tags". */
  readonly said: ReadonlyArray<string>
  /** The same, for the journal: `Profile` · `2160p`, `Folder` · `/movies-4k`. */
  readonly metadata: ReadonlyArray<JournalMetadatum>
}

/** The profile asked, when the title doesn't have it already; refused when its service lists none such. */
const profileChange = (askedProfileId: number | undefined, choices: EditChoices, service: string) => {
  if (askedProfileId === undefined || askedProfileId === choices.qualityProfileId) return undefined
  const profile = choices.profiles.find((listedProfile) => listedProfile.id === askedProfileId)
  return profile === undefined
    ? say("editTitle.profileGone", { service })
    : {
      changes: { qualityProfileId: profile.id },
      said: say("editTitle.profileSaid", { name: profile.name }),
      label: say("editTitle.profile"),
      value: profile.name
    }
}

/** The folder asked, when the title isn't in it already; refused when its service lists none such. */
const folderChange = (askedFolder: string | undefined, choices: EditChoices, service: string) => {
  if (askedFolder === undefined || sameFolder(askedFolder, choices.rootFolderPath)) return undefined
  const folder = choices.folders.find((listedFolder) => sameFolder(listedFolder, askedFolder))
  return folder === undefined
    ? say("editTitle.folderGone", { service })
    : {
      changes: { rootFolderPath: folder },
      said: say("editTitle.movedTo", { folder }),
      label: say("editTitle.folder"),
      value: folder
    }
}

/** The type asked, when the series doesn't have it already; refused for a movie. */
const typeChange = (askedType: SeriesType | undefined, choices: EditChoices, kind: "movie" | "series") => {
  if (askedType === undefined) return undefined
  if (kind === "movie") return say("editTitle.movieNoSeriesType")
  return askedType === choices.seriesType
    ? undefined
    : {
      changes: { seriesType: askedType },
      // The type as Sonarr names it: standard, daily, anime.
      said: say("editTitle.seriesTypeSaid", { type: askedType }),
      label: "Type",
      value: askedType
    }
}

/** The tags asked, when they aren't the title's already; refused when its service lists one of them no more. */
const tagsChange = (askedTags: ReadonlyArray<number> | undefined, choices: EditChoices, service: string) => {
  if (askedTags === undefined) return undefined
  if (unlistedTag(askedTags, choices.tags)) {
    return say("editTitle.tagGone", { service })
  }
  const tags = distinctInOrder(askedTags)
  if (tags.join() === choices.tagIds.join()) return undefined
  const labels = choices.tags.filter((tag) => tags.includes(tag.id)).map((tag) => tag.label)
  return labels.length === 0
    ? {
      changes: { tags },
      said: say("editTitle.noTagsSaid"),
      label: "Tags",
      value: say("editTitle.noTags")
    }
    : { changes: { tags }, said: `tags ${labels.join(", ")}`, label: "Tags", value: labels.join(", ") }
}

/**
 * What an edit takes, from what was asked and what the title has: nothing to change when all of it
 * is already so. Refused, in words, for a profile, a folder or a tag its service doesn't list, or a movie's
 * series type.
 */
export const editPlan = (
  askedEdit: EditTitle,
  choices: EditChoices,
  kind: "movie" | "series",
  service: string
): EditPlan | string => {
  const everyChange = [
    profileChange(askedEdit.qualityProfileId, choices, service),
    folderChange(askedEdit.rootFolderPath, choices, service),
    typeChange(askedEdit.seriesType, choices, kind),
    tagsChange(askedEdit.tags, choices, service)
  ].filter((change) => change !== undefined)
  const refused = everyChange.find((change) => typeof change === "string")
  if (refused !== undefined) return refused
  const changed = everyChange.filter((change) => typeof change !== "string")
  return {
    changes: Object.assign({}, ...changed.map((change) => change.changes)),
    said: changed.map((change) => change.said),
    metadata: changed.map(({ label, value }) => ({ label, value }))
  }
}

/** The journal's line: "Edited Dune: quality profile 2160p, moved to /movies-4k". */
export const editedText = (title: string, plan: EditPlan) => {
  const changes = plan.said.join(", ")
  return say("editTitle.edited", { title, changes })
}
