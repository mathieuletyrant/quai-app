import { join } from "node:path"
import { AppStoreConnect } from "./AppStoreConnect.ts"
import { followRelease } from "./followRelease.ts"
import { GitHubReleases } from "./GitHubReleases.ts"
import { Run } from "./Run.ts"
import { sendToAppStore } from "./sendToAppStore.ts"

const variable = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

const services = {
  run: new Run(process.env["PREVIEW"] === "true"),
  apple: new AppStoreConnect({
    id: variable("ASC_KEY_ID"),
    issuer: variable("ASC_ISSUER_ID"),
    p8: variable("ASC_KEY_P8")
  }),
  releases: new GitHubReleases(variable("GITHUB_TOKEN")),
  texts: join(import.meta.dirname, "../texts")
}

const command = process.argv[2]
if (command === "follow") {
  await followRelease({ ...services, discordWebhook: variable("QUAI_DISCORD_ANNOUNCE_WEBHOOK") })
} else if (command === "send-to-app-store") {
  await sendToAppStore(services, process.env["VERSION"])
} else {
  throw new Error(`Unknown command: ${command}`)
}
