import { join } from "node:path"
import { AppStoreConnect } from "./AppStoreConnect.ts"
import { followRelease } from "./followRelease.ts"
import { GitHubReleases } from "./GitHubReleases.ts"
import { Run } from "./Run.ts"

const variable = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

await followRelease({
  run: new Run(process.env["PREVIEW"] === "true"),
  apple: new AppStoreConnect({
    id: variable("ASC_KEY_ID"),
    issuer: variable("ASC_ISSUER_ID"),
    p8: variable("ASC_KEY_P8")
  }),
  releases: new GitHubReleases(variable("GITHUB_TOKEN")),
  discordWebhook: variable("QUAI_DISCORD_ANNOUNCE_WEBHOOK"),
  texts: join(import.meta.dirname, "../texts")
})
