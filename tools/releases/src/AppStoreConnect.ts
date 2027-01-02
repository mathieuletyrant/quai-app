import { createSign } from "node:crypto"
import { readJson } from "./Run.ts"

const api = "https://api.appstoreconnect.apple.com/v1"
const quaiAppId = "6836390669"

export interface AppStoreConnectKey {
  readonly id: string
  readonly issuer: string
  readonly p8: string
}

/** One of Apple's resources, in a list or beside it (`included`). */
interface Resource<Attributes> {
  readonly type: string
  readonly id: string
  readonly attributes: Attributes
}

interface Answer<Attributes> {
  readonly data: ReadonlyArray<Resource<Attributes>>
  readonly included?: ReadonlyArray<Resource<{ readonly externalBuildState?: string }>>
}

export interface TestFlightBuild {
  readonly id: string
  readonly number: string
  /** Apple's `processingState`: VALID once the build can be tested. */
  readonly processing: string
  /** Apple's `ExternalBetaState`: where the build is for the external testers. */
  readonly external: string
}

export interface AppStoreVersion {
  readonly id: string
  readonly version: string
  /** Apple's `AppVersionState`. */
  readonly state: string
}

/** What a release needs of App Store Connect. */
export class AppStoreConnect {
  readonly #authorization: string

  constructor(key: AppStoreConnectKey) {
    const encoded = (part: string | Buffer) => Buffer.from(part).toString("base64url")
    const now = Math.floor(Date.now() / 1000)
    const unsigned = [
      { alg: "ES256", kid: key.id, typ: "JWT" },
      { iss: key.issuer, iat: now, exp: now + 600, aud: "appstoreconnect-v1" }
    ].map((part) => encoded(JSON.stringify(part))).join(".")
    const signature = createSign("SHA256").update(unsigned).sign({ key: key.p8, dsaEncoding: "ieee-p1363" })
    this.#authorization = `Bearer ${unsigned}.${encoded(signature)}`
  }

  #send(path: string, method: string, data?: unknown): Promise<Response> {
    return fetch(`${api}/${path}`, {
      method,
      headers: { Authorization: this.#authorization, "Content-Type": "application/json" },
      ...(data === undefined ? {} : { body: JSON.stringify({ data }) })
    })
  }

  async #request<Attributes>(path: string, method = "GET", data?: unknown): Promise<Answer<Attributes>> {
    return readJson("App Store Connect", await this.#send(path, method, data))
  }

  /** A version's build, none while Apple hasn't received it. */
  async build(version: string, number: string): Promise<TestFlightBuild | undefined> {
    const answer = await this.#request<{ readonly version: string; readonly processingState: string }>(
      `builds?filter[app]=${quaiAppId}&filter[preReleaseVersion.version]=${version}&filter[version]=${number}` +
        "&limit=1&include=buildBetaDetail"
    )
    const build = answer.data[0]
    if (build === undefined) return undefined
    const included = answer.included ?? []
    return {
      id: build.id,
      number: build.attributes.version,
      processing: build.attributes.processingState,
      external: included.find(({ type }) => type === "buildBetaDetails")?.attributes.externalBuildState ?? "PROCESSING"
    }
  }

  async externalGroupIds(): Promise<ReadonlyArray<string>> {
    const answer = await this.#request<{ readonly isInternalGroup: boolean }>(`apps/${quaiAppId}/betaGroups?limit=200`)
    return answer.data.filter((group) => !group.attributes.isInternalGroup).map(({ id }) => id)
  }

  /** Asked from the group: a build read with its groups leaves the external one out. */
  async isInGroup(groupId: string, build: TestFlightBuild): Promise<boolean> {
    const answer = await this.#request<unknown>(`builds?filter[id]=${build.id}&filter[betaGroups]=${groupId}&limit=1`)
    return answer.data.length > 0
  }

  async addToGroup(groupId: string, build: TestFlightBuild): Promise<void> {
    await this.#request(`betaGroups/${groupId}/relationships/builds`, "POST", [{ type: "builds", id: build.id }])
  }

  /** The build's English notes in TestFlight, as Apple keeps them. */
  async notes(build: TestFlightBuild): Promise<{ readonly id: string; readonly text: string } | undefined> {
    const answer = await this.#request<{ readonly locale: string; readonly whatsNew: string | null }>(
      `builds/${build.id}/betaBuildLocalizations`
    )
    const english = answer.data.find((notes) => notes.attributes.locale === "en-US")
    return english && { id: english.id, text: english.attributes.whatsNew ?? "" }
  }

  async writeNotes(build: TestFlightBuild, notesId: string | undefined, whatsNew: string): Promise<void> {
    const type = "betaBuildLocalizations"
    if (notesId !== undefined) {
      await this.#request(`${type}/${notesId}`, "PATCH", { type, id: notesId, attributes: { whatsNew } })
      return
    }
    await this.#request(type, "POST", {
      type,
      attributes: { locale: "en-US", whatsNew },
      relationships: { build: { data: { type: "builds", id: build.id } } }
    })
  }

  /** Apple reviews one build of each version at a time for the external testers. */
  async isReviewing(version: string): Promise<boolean> {
    const answer = await this.#request(
      `builds?filter[app]=${quaiAppId}&filter[preReleaseVersion.version]=${version}&filter[expired]=false` +
        "&filter[betaAppReviewSubmission.betaReviewState]=WAITING_FOR_REVIEW,IN_REVIEW&limit=1"
    )
    return answer.data.length > 0
  }

  async submitToBetaReview(build: TestFlightBuild): Promise<void> {
    await this.#request("betaAppReviewSubmissions", "POST", {
      type: "betaAppReviewSubmissions",
      relationships: { build: { data: { type: "builds", id: build.id } } }
    })
  }

  async appStoreVersions(): Promise<ReadonlyArray<AppStoreVersion>> {
    const answer = await this.#request<{ readonly versionString: string; readonly appVersionState: string }>(
      `apps/${quaiAppId}/appStoreVersions?limit=200`
    )
    return answer.data.map(({ attributes, id }) => ({
      id,
      version: attributes.versionString,
      state: attributes.appVersionState
    }))
  }

  /** The version people get from the App Store. Apple still lists the earlier ones as distributed. */
  async versionOnTheAppStore(): Promise<string | undefined> {
    return (await this.appStoreVersions())
      .filter(({ state }) => state === "READY_FOR_DISTRIBUTION")
      .map(({ version }) => version)
      .sort((one, other) => compareVersions(other, one))[0]
  }

  /** A version to fill in: the one already being prepared, if any, since Apple allows a single one, or a new one. */
  async prepareVersion(version: string, prepared: AppStoreVersion | undefined): Promise<string> {
    const type = "appStoreVersions"
    const attributes = { versionString: version, releaseType: "AFTER_APPROVAL" }
    if (prepared !== undefined) {
      await this.#request(`${type}/${prepared.id}`, "PATCH", { type, id: prepared.id, attributes })
      return prepared.id
    }
    const relationships = { app: { data: { type: "apps", id: quaiAppId } } }
    return this.#create({ type, attributes: { platform: "IOS", ...attributes }, relationships })
  }

  /** The version's English texts, the only ones Quai has there. */
  async writeAppStoreTexts(
    versionId: string,
    texts: { readonly whatsNew: string; readonly promotionalText: string }
  ): Promise<void> {
    const answer = await this.#request<{ readonly locale: string }>(
      `appStoreVersions/${versionId}/appStoreVersionLocalizations`
    )
    const english = answer.data.find(({ attributes }) => attributes.locale === "en-US")
    if (english === undefined) throw new Error("The version has no English texts in App Store Connect.")
    const type = "appStoreVersionLocalizations"
    await this.#request(`${type}/${english.id}`, "PATCH", { type, id: english.id, attributes: texts })
  }

  async attachBuild(versionId: string, build: TestFlightBuild): Promise<void> {
    await this.#request(`appStoreVersions/${versionId}/relationships/build`, "PATCH", { type: "builds", id: build.id })
  }

  /** Puts the version in a submission to the App Store review: the one an interrupted run left open, if any. */
  async prepareSubmission(versionId: string): Promise<string> {
    const type = "reviewSubmissions"
    const open = await this.#request<unknown>(
      `${type}?filter[app]=${quaiAppId}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW` +
        "&include=appStoreVersionForReview"
    )
    const submissionId = open.data[0]?.id ?? await this.#create({
      type,
      attributes: { platform: "IOS" },
      relationships: { app: { data: { type: "apps", id: quaiAppId } } }
    })
    if (!open.included?.some(({ id }) => id === versionId)) {
      await this.#create({
        type: "reviewSubmissionItems",
        relationships: {
          reviewSubmission: { data: { type, id: submissionId } },
          appStoreVersion: { data: { type: "appStoreVersions", id: versionId } }
        }
      })
    }
    return submissionId
  }

  async submitToReview(submissionId: string): Promise<void> {
    const type = "reviewSubmissions"
    await this.#request(`${type}/${submissionId}`, "PATCH", { type, id: submissionId, attributes: { submitted: true } })
  }

  async #create(resource: { readonly type: string; readonly [part: string]: unknown }): Promise<string> {
    const response = await this.#send(resource.type, "POST", resource)
    return (await readJson<{ readonly data: { readonly id: string } }>("App Store Connect", response)).data.id
  }
}

export const compareVersions = (one: string, other: string): number => one.localeCompare(other, "en", { numeric: true })
