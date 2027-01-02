import { Announcement } from "./Announcement.ts"
import { compareVersions } from "./AppStoreConnect.ts"
import type { ReleaseServices } from "./followRelease.ts"

const settledStates = ["READY_FOR_DISTRIBUTION", "REPLACED_WITH_NEW_VERSION"]
/** Not sent yet, or withdrawn by the maintainer. */
const preparedStates = ["PREPARE_FOR_SUBMISSION", "READY_FOR_REVIEW", "DEVELOPER_REJECTED"]

/** Sends a version, the latest release when none is asked, to the App Store review. Apple lets it out once approved. */
export const sendToAppStore = async (
  { apple, releases, run, texts }: Omit<ReleaseServices, "discordWebhook">,
  asked?: string
): Promise<void> => {
  const version = asked || (await releases.recent())[0]?.version
  if (version === undefined) throw new Error("There is no release to send.")
  const announcement = Announcement.of(version, texts)
  if (announcement === undefined) throw new Error(`${version} has no texts in tools/releases/texts.`)
  const build = await apple.newestBuild(version)
  if (build?.processing !== "VALID") throw new Error(`Apple has no build of ${version} ready.`)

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
    await apple.submitToReview(versionId)
  })
}
