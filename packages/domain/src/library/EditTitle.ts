import { type EditChoices, type EditTitle, type JournalMetadatum, say, SeriesType } from "@quai/api"
import { Schema } from "effect"
import type { QualityProfiles, Tags } from "../integrations/arr.ts"
import { amongListed, byLabel, sameFolder, tagSet, unlistedTag } from "./AddTitle.ts"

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
  const profile = profiles.find((listed) => listed.id === title.qualityProfileId)
  const folder = folders.find((listed) => sameFolder(listed, title.rootFolderPath))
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
const profileChange = (asked: number | undefined, has: EditChoices, service: string) => {
  if (asked === undefined || asked === has.qualityProfileId) return undefined
  const profile = has.profiles.find((listed) => listed.id === asked)
  return profile === undefined
    ? say({ en: `${service} no longer has that quality profile`, fr: `${service} n'a plus ce profil de qualité` })
    : {
      changes: { qualityProfileId: profile.id },
      said: say({ en: `quality profile ${profile.name}`, fr: `profil de qualité ${profile.name}` }),
      label: say({ en: "Profile", fr: "Profil" }),
      value: profile.name
    }
}

/** The folder asked, when the title isn't in it already; refused when its service lists none such. */
const folderChange = (asked: string | undefined, has: EditChoices, service: string) => {
  if (asked === undefined || sameFolder(asked, has.rootFolderPath)) return undefined
  const folder = has.folders.find((listed) => sameFolder(listed, asked))
  return folder === undefined
    ? say({ en: `${service} no longer has that folder`, fr: `${service} n'a plus ce dossier` })
    : {
      changes: { rootFolderPath: folder },
      said: say({ en: `moved to ${folder}`, fr: `déplacé vers ${folder}` }),
      label: say({ en: "Folder", fr: "Dossier" }),
      value: folder
    }
}

/** The type asked, when the series doesn't have it already; refused for a movie. */
const typeChange = (asked: SeriesType | undefined, has: EditChoices, kind: "movie" | "series") => {
  if (asked === undefined) return undefined
  if (kind === "movie") return say({ en: "A movie has no series type", fr: "Un film n'a pas de type de série" })
  return asked === has.seriesType
    ? undefined
    : {
      changes: { seriesType: asked },
      // The type as Sonarr names it: standard, daily, anime.
      said: say({ en: `series type ${asked}`, fr: `type de série ${asked}` }),
      label: "Type",
      value: asked
    }
}

/** The tags asked, when they aren't the title's already; refused when its service lists one of them no more. */
const tagsChange = (asked: ReadonlyArray<number> | undefined, has: EditChoices, service: string) => {
  if (asked === undefined) return undefined
  if (unlistedTag(asked, has.tags)) {
    return say({ en: `${service} no longer has that tag`, fr: `${service} n'a plus ce tag` })
  }
  const tags = tagSet(asked)
  if (tags.join() === has.tagIds.join()) return undefined
  const labels = has.tags.filter((tag) => tags.includes(tag.id)).map((tag) => tag.label)
  return labels.length === 0
    ? {
      changes: { tags },
      said: say({ en: "no tags", fr: "aucun tag" }),
      label: "Tags",
      value: say({ en: "No tags", fr: "Aucun tag" })
    }
    : { changes: { tags }, said: `tags ${labels.join(", ")}`, label: "Tags", value: labels.join(", ") }
}

/**
 * What an edit takes, from what was asked and what the title has: nothing to change when all of it
 * is already so. Refused, in words, for a profile, a folder or a tag its service doesn't list, or a movie's
 * series type.
 */
export const editPlan = (
  asked: EditTitle,
  has: EditChoices,
  kind: "movie" | "series",
  service: string
): EditPlan | string => {
  const each = [
    profileChange(asked.qualityProfileId, has, service),
    folderChange(asked.rootFolderPath, has, service),
    typeChange(asked.seriesType, has, kind),
    tagsChange(asked.tags, has, service)
  ].filter((change) => change !== undefined)
  const refused = each.find((change) => typeof change === "string")
  if (refused !== undefined) return refused
  const changed = each.filter((change) => typeof change !== "string")
  return {
    changes: Object.assign({}, ...changed.map((change) => change.changes)),
    said: changed.map((change) => change.said),
    metadata: changed.map(({ label, value }) => ({ label, value }))
  }
}

/** The journal's line: "Edited Dune: quality profile 2160p, moved to /movies-4k". */
export const editedText = (title: string, plan: EditPlan) => {
  const changes = plan.said.join(", ")
  return say({ en: `Edited ${title}: ${changes}`, fr: `Modifié\u00a0: ${title} (${changes})` })
}
