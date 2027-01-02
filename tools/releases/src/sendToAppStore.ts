import { Announcement } from "./Announcement.ts"
import { type AppStoreConnect, compareVersions } from "./AppStoreConnect.ts"
import type { ReleaseServices } from "./followRelease.ts"
import type { Run } from "./Run.ts"

const settledStates = ["READY_FOR_DISTRIBUTION", "REPLACED_WITH_NEW_VERSION"]
/** Not sent yet, or withdrawn by the maintainer. */
const preparedStates = ["PREPARE_FOR_SUBMISSION", "READY_FOR_REVIEW", "DEVELOPER_REJECTED"]

/** Sends a version, the latest release when none is asked, to the App Store review. Apple lets it out once approved. */
export const sendToAppStore = async (
  { apple, releases, run, texts }: Omit<ReleaseServices, "discordWebhook">,
  asked?: string
): Promise<void> => {
  const release = asked ? await releases.of(asked) : (await releases.recent())[0]
  if (release === undefined) throw new Error("There is no release to send.")
  const { version } = release
  const announcement = Announcement.of(version, texts)
  if (announcement === undefined) throw new Error(`${version} has no texts in tools/releases/texts.`)
  const number = releases.buildNumber(release)
  const build = number && await apple.build(version, number)
  if (!build || build.processing !== "VALID") throw new Error(`Apple has no build of the release ${version} ready.`)

  const versions = await apple.appStoreVersions()
  // One in review stays there, and what Apple rejected is answered in App Store Connect.
  const underway = versions.find(({ state }) => !settledStates.includes(state) && !preparedStates.includes(state))
  if (underway !== undefined) throw new Error(`${underway.version} is ${underway.state}: nothing was sent.`)
  const passed = versions.find((other) =>
    settledStates.includes(other.state) && compareVersions(other.version, version) >= 0
  )
  if (passed !== undefined) throw new Error(`${passed.version} was already on the App Store: nothing was sent.`)

  run.say(`What's New:\n${announcement.whatsNew}\n\nPromotional text:\n${announcement.promotional}\n`)
  await run.write(`send ${version} (${build.number}) to the App Store review`, async () => {
    const prepared = versions.find(({ state }) => preparedStates.includes(state))
    const versionId = await apple.prepareVersion(version, prepared)
    await apple.writeAppStoreTexts(versionId, {
      whatsNew: announcement.whatsNew,
      promotionalText: announcement.promotional
    })
    await apple.attachBuild(versionId, build)
    const submissionId = await apple.prepareSubmission(versionId)
    await readyForReview(apple, run, versionId)
    await apple.submitToReview(submissionId)
  })
}

/** Apple takes the version into the submission with a delay, and refuses to have it submitted before. */
const readyForReview = async (apple: AppStoreConnect, run: Run, versionId: string): Promise<void> => {
  for (let attempt = 0; attempt < 12; attempt++) {
    const version = (await apple.appStoreVersions()).find(({ id }) => id === versionId)
    if (version?.state === "READY_FOR_REVIEW") return
    await run.wait(15)
  }
  throw new Error("Apple is still taking the version in: run this again in a few minutes, it picks up from here.")
}
