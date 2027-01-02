import { readJson } from "./Run.ts"

const api = "https://api.github.com/repos/mathieuletyrant/quai-app/releases"

/** What was done once for a release and isn't done again. */
export type Mark = "announced-testflight" | "announced-app-store" | "testflight-refusal-told"

/** A release as GitHub's API answers it. */
interface GitHubRelease {
  readonly id: number
  readonly tag_name: string
  readonly body: string | null
}

interface Release {
  readonly id: number
  readonly version: string
  body: string
}

/** The repository's releases. A mark is a comment in the release's text, which GitHub doesn't show. */
export class GitHubReleases {
  readonly #token: string

  constructor(token: string) {
    this.#token = token
  }

  async #request(path: string, method = "GET", data?: unknown): Promise<GitHubRelease> {
    const response = await fetch(`${api}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.#token}`, Accept: "application/vnd.github+json" },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    })
    return readJson("GitHub", response)
  }

  async #read(path: string): Promise<Release> {
    const release = await this.#request(path)
    return { id: release.id, version: release.tag_name.replace(/^v/, ""), body: release.body ?? "" }
  }

  latest(): Promise<Release> {
    return this.#read("latest")
  }

  of(version: string): Promise<Release> {
    return this.#read(`tags/v${version}`)
  }

  has(release: Release, mark: Mark): boolean {
    return release.body.includes(`<!-- quai:${mark} -->`)
  }

  async mark(release: Release, mark: Mark): Promise<void> {
    await this.#rewrite(release, `${release.body}\n<!-- quai:${mark} -->`)
  }

  async unmark(release: Release, mark: Mark): Promise<void> {
    await this.#rewrite(release, release.body.replace(`\n<!-- quai:${mark} -->`, ""))
  }

  async #rewrite(release: Release, body: string): Promise<void> {
    await this.#request(String(release.id), "PATCH", { body })
    release.body = body
  }
}
