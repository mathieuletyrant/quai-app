import { Announcement, type Place } from "./Announcement.ts"
import type { AppStoreConnect, TestFlightBuild } from "./AppStoreConnect.ts"
import type { GitHubReleases, QuaiRelease } from "./GitHubReleases.ts"
import { readJson, type Run, ServiceRefusal } from "./Run.ts"

export interface ReleaseServices {
  readonly run: Run
  readonly apple: AppStoreConnect
  readonly releases: GitHubReleases
  readonly discordWebhook: string
  /** The folder holding one folder of texts per version. */
  readonly texts: string
}

const refusedStates = ["PROCESSING_EXCEPTION", "MISSING_EXPORT_COMPLIANCE", "BETA_REJECTED"]

/** Brings the releases to TestFlight's external testers, and announces what Apple let out. */
export const followRelease = async (services: ReleaseServices): Promise<void> => {
  // Each on its own: what Apple refuses for the testers doesn't keep the App Store's version from being announced.
  const failures: Array<Error> = []
  for (const follow of [followTestFlight, followAppStore]) {
    await follow(services).catch((error: Error) => failures.push(error))
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, failures.map(({ message }) => message).join("\n"))
}

/**
 * From the newest release down to the one the testers have. Quai releases faster than Apple reviews: a release often
 * comes out while the one before it still waits.
 */
const followTestFlight = async (services: ReleaseServices): Promise<void> => {
  const { apple, releases, run, texts } = services
  for (const release of await releases.recent()) {
    const number = releases.buildNumber(release)
    const build = number && await apple.build(release.version, number)
    if (!build || build.processing === "PROCESSING") {
      run.say(`${release.version}: Apple has no build ready yet.`)
      continue
    }
    run.say(`${release.version} (${build.number}) is ${build.processing}, ${build.external} for the external testers.`)
    if (build.external === "EXPIRED") continue
    const announcement = Announcement.of(release.version, texts)
    if (announcement === undefined) run.say(`${release.version} has no texts: it won't be announced.`)
    await bringToTesters(services, release, build, announcement)
    if (build.external !== "IN_BETA_TESTING") continue
    if (announcement !== undefined) await announce(services, release, announcement, "TestFlight")
    return
  }
}

const followAppStore = async (services: ReleaseServices): Promise<void> => {
  const version = await services.apple.versionOnTheAppStore()
  const announcement = version && Announcement.of(version, services.texts)
  if (version && announcement) {
    await announce(services, await services.releases.of(version), announcement, "the App Store")
  }
}

/** What Apple refuses fails the run, so that GitHub tells the maintainer, once per build: the next runs only say it. */
const bringToTesters = async (
  services: ReleaseServices,
  release: QuaiRelease,
  build: TestFlightBuild,
  announcement: Announcement | undefined
): Promise<void> => {
  const { releases, run } = services
  try {
    if (build.processing !== "VALID" || refusedStates.includes(build.external)) {
      throw new ServiceRefusal(`Apple refused it: ${build.processing}, ${build.external}`, 422)
    }
    await openToTesters(services, release.version, build, announcement)
  } catch (error) {
    // Apple being down isn't a refusal.
    if (!(error instanceof ServiceRefusal) || error.status >= 500) throw error
    const refusal = `${release.version} (${build.number}): ${error.message}`
    const mark = `refusal-told-${build.number}` as const
    run.say(refusal)
    if (run.preview || releases.has(release, mark)) return
    await releases.mark(release, mark)
    throw new Error(refusal, { cause: error })
  }
}

const openToTesters = async (
  { apple, run }: ReleaseServices,
  version: string,
  build: TestFlightBuild,
  announcement: Announcement | undefined
): Promise<void> => {
  if (announcement !== undefined) {
    const notes = await apple.notes(build)
    if (notes?.text.trim() !== announcement.whatsNew) {
      await run.write(
        `write ${version}'s notes in TestFlight`,
        () => apple.writeNotes(build, notes?.id, announcement.whatsNew)
      )
    }
  }
  if (build.external === "READY_FOR_BETA_SUBMISSION") {
    if (await apple.isReviewing(version)) {
      run.say(`Apple is reviewing another build of ${version}: this one goes after it.`)
      return
    }
    await run.write(`send ${version} to the beta review`, () => apple.submitToBetaReview(build))
  }
  for (const groupId of await apple.externalGroupIds()) {
    if (await apple.isInGroup(groupId, build)) continue
    await run.write(`give ${version} to the external testers`, () => apple.addToGroup(groupId, build))
  }
}

const announce = async (
  { discordWebhook, releases, run }: ReleaseServices,
  release: QuaiRelease,
  announcement: Announcement,
  place: Place
): Promise<void> => {
  const mark = place === "TestFlight" ? "announced-testflight" : "announced-app-store"
  if (releases.has(release, mark)) return
  const content = place === "the App Store" && releases.has(release, "announced-testflight")
    ? announcement.shortAppStoreMessage()
    : announcement.discordMessage(place)
  await run.write(`announce ${release.version} on Discord, out on ${place}`, async () => {
    // Marked before it is posted: a connection lost in between leaves a message out rather than posts it twice.
    await releases.mark(release, mark)
    try {
      const response = await fetch(`${discordWebhook}?wait=true`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
      })
      await readJson("Discord", response)
    } catch (error) {
      if (error instanceof ServiceRefusal) await releases.unmark(release, mark)
      throw error
    }
  })
}
