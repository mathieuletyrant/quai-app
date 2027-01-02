import { Announcement, type Place } from "./Announcement.ts"
import type { AppStoreConnect, TestFlightBuild } from "./AppStoreConnect.ts"
import type { GitHubReleases, Mark } from "./GitHubReleases.ts"
import { readJson, type Run } from "./Run.ts"

export interface ReleaseServices {
  readonly run: Run
  readonly apple: AppStoreConnect
  readonly releases: GitHubReleases
  readonly discordWebhook: string
  /** The folder holding one folder of texts per version. */
  readonly texts: string
}

type Release = Awaited<ReturnType<GitHubReleases["latest"]>>

const refusedStates = ["PROCESSING_EXCEPTION", "MISSING_EXPORT_COMPLIANCE", "BETA_REJECTED", "EXPIRED"]

/** Brings the latest release to TestFlight's external testers, and announces what Apple let out. */
export const followRelease = async (services: ReleaseServices): Promise<void> => {
  const { apple, releases, run, texts } = services
  const latest = await releases.latest()
  const announcement = Announcement.of(latest.version, texts)
  if (announcement === undefined) run.say(`${latest.version} has no texts: it won't be announced.`)
  const build = await apple.newestBuild(latest.version)
  if (build === undefined || build.processing === "PROCESSING") {
    run.say(`${latest.version}: Apple has no build ready yet.`)
  } else if (build.processing !== "VALID" || refusedStates.includes(build.external)) {
    await tellRefusal(services, latest, build)
  } else {
    await bringToTesters(services, latest.version, build, announcement)
    if (build.external === "IN_BETA_TESTING" && announcement !== undefined) {
      await announce(services, latest, announcement, "TestFlight")
    }
  }

  const onTheAppStore = await apple.versionOnTheAppStore()
  const itsAnnouncement = onTheAppStore && Announcement.of(onTheAppStore, texts)
  if (onTheAppStore && itsAnnouncement) {
    const release = onTheAppStore === latest.version ? latest : await releases.of(onTheAppStore)
    await announce(services, release, itsAnnouncement, "the App Store")
  }
}

const bringToTesters = async (
  { apple, run }: ReleaseServices,
  version: string,
  build: TestFlightBuild,
  announcement: Announcement | undefined
): Promise<void> => {
  run.say(`${version} (${build.number}) is ${build.external} for the external testers.`)
  if (announcement !== undefined) {
    const notes = await apple.notes(build)
    if (notes?.text.trim() !== announcement.whatsNew) {
      await run.write(
        `write ${version}'s notes in TestFlight`,
        () => apple.writeNotes(build, notes?.id, announcement.whatsNew)
      )
    }
  }
  for (const groupId of await apple.externalGroupIds()) {
    if (build.groupIds.includes(groupId)) continue
    await run.write(`give ${version} to the external testers`, () => apple.addToGroup(groupId, build))
  }
  if (build.external !== "READY_FOR_BETA_SUBMISSION") return
  if (await apple.isReviewingABuild()) {
    run.say("Apple is reviewing another build: this one goes after it.")
    return
  }
  await run.write(`send ${version} to the beta review`, () => apple.submitToBetaReview(build))
}

/** Fails the run, so that GitHub tells the maintainer, once: the next runs only say it. */
const tellRefusal = async (
  { releases, run }: ReleaseServices,
  release: Release,
  build: TestFlightBuild
): Promise<void> => {
  const refusal = `${release.version} (${build.number}) can't be tested: ${build.processing}, ${build.external}.`
  run.say(refusal)
  if (run.preview || releases.has(release, "testflight-refusal-told")) return
  await releases.mark(release, "testflight-refusal-told")
  throw new Error(refusal)
}

const announce = async (
  { discordWebhook, releases, run }: ReleaseServices,
  release: Release,
  announcement: Announcement,
  place: Place
): Promise<void> => {
  const mark: Mark = place === "TestFlight" ? "announced-testflight" : "announced-app-store"
  if (releases.has(release, mark)) return
  await run.write(`announce ${release.version} on Discord, out on ${place}`, async () => {
    // Marked before it is posted: a run that stops in between leaves a message out rather than posts it twice.
    await releases.mark(release, mark)
    try {
      const response = await fetch(`${discordWebhook}?wait=true`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: announcement.discordMessage(place), allowed_mentions: { parse: [] } })
      })
      await readJson("Discord", response)
    } catch (error) {
      await releases.unmark(release, mark)
      throw error
    }
  })
}
