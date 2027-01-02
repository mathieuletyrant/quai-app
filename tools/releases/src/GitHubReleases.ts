import { readJson } from "./Run.ts"

const api = "https://api.github.com/repos/mathieuletyrant/quai-app/releases"

/** What was done once for a release and isn't done again. */
export type Mark = "announced-testflight" | "announced-app-store" | `refusal-told-${string}`

/** A release as GitHub's API answers it. */
interface GitHubRelease {
  readonly id: number
  readonly tag_name: string
  readonly body: string | null
  readonly draft: boolean
}

/** A version of Quai, released. */
export interface QuaiRelease {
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

  async #request<Answer>(path: string, method = "GET", data?: unknown): Promise<Answer> {
    const response = await fetch(`${api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.#token}`, Accept: "application/vnd.github+json" },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    })
    return readJson("GitHub", response)
  }

  #released(release: GitHubRelease): QuaiRelease {
    return { id: release.id, version: release.tag_name.replace(/^v/, ""), body: release.body ?? "" }
  }

  /** The last ones, the newest first. */
  async recent(): Promise<ReadonlyArray<QuaiRelease>> {
    const releases = await this.#request<ReadonlyArray<GitHubRelease>>("?per_page=10")
    return releases.filter(({ draft }) => !draft).map(this.#released)
  }

  async of(version: string): Promise<QuaiRelease> {
    return this.#released(await this.#request<GitHubRelease>(`/tags/v${version}`))
  }

  /** The build `testflight.yml` made of it from main. One made from a branch has its version too, and isn't the release. */
  buildNumber(release: QuaiRelease): string | undefined {
    return [...release.body.matchAll(/<!-- quai:build-(\d+) -->/g)].at(-1)?.[1]
  }

  has(release: QuaiRelease, mark: Mark): boolean {
    return release.body.includes(`<!-- quai:${mark} -->`)
  }

  async mark(release: QuaiRelease, mark: Mark): Promise<void> {
    await this.#rewrite(release, `${release.body}\n<!-- quai:${mark} -->`)
  }

  async unmark(release: QuaiRelease, mark: Mark): Promise<void> {
    await this.#rewrite(release, release.body.replace(`\n<!-- quai:${mark} -->`, ""))
  }

  async #rewrite(release: QuaiRelease, body: string): Promise<void> {
    // "legacy" keeps the newest version as GitHub's latest: by default, the release edited becomes it.
    await this.#request(`/${release.id}`, "PATCH", { body, make_latest: "legacy" })
    release.body = body
  }
}
