import type { CloudLink, ConnectionSettings, HomeOverview, PushSettings } from "@quai/api"
import { type ReactNode, useState } from "react"
import { call, type LinkStatus, useLink } from "../client.ts"
import { useLoad } from "../load.ts"
import { useNow } from "../now.ts"
import { tell } from "../text.ts"
import {
  Async,
  Button,
  Callout,
  ErrorCallout,
  Eyebrow,
  Mono,
  PageBar,
  PageBody,
  Panel,
  Row,
  Rows,
  Skeleton,
  Status,
  Told
} from "../ui"
import { ago, diagnosticsReport, eventText, refusalText } from "./diagnostics.ts"
import { loadOverview } from "./setup.tsx"
import { needsSettings, versionLabel } from "./shell.ts"

function LoadingRows({ labels }: { labels: ReadonlyArray<string> }) {
  return (
    <Rows>
      {labels.map((label) => (
        <Row key={label} label={label}>
          <Skeleton className="ml-auto h-4 w-28" />
        </Row>
      ))}
    </Rows>
  )
}

const failed = (error: unknown) => <ErrorCallout error={error} />

const linkStatus: Record<LinkStatus, ReactNode> = {
  online: <Status tone="ok">{tell("settings.link.connected")}</Status>,
  offline: <Status tone="danger">{tell("settings.link.notConnected")}</Status>,
  checking: <Skeleton className="ml-auto h-4 w-24" />
}

const notSet = <span className="text-muted">—</span>

/** What to do about the link, when there's something to do. */
function LinkAdvice({ cloud, status }: { cloud: CloudLink; status: LinkStatus }) {
  if (!cloud.configured) {
    return (
      <Callout tone="warn" icon="unlink" title={tell("settings.cloud.none.title")}>
        <Told text="settings.cloud.none.text" />
      </Callout>
    )
  }
  if (status !== "offline") return null
  return (
    <Callout icon="info">
      <Told text="settings.cloud.check" />
    </Callout>
  )
}

const pushOffline = tell("settings.push.none.text")

const hostedPushOffline = tell("settings.push.hosted.text")

/** The hosted Cloud says nothing about its key, unless pushes can't go out. */
export function HostedPushWarning() {
  const { epoch } = useLink()
  const push = useLoad<PushSettings>(() => call((api) => api.push.pushSettings()), [epoch])
  if (push.data === null || push.data.configured) return null
  return (
    <Callout tone="warn" icon="alert" title={tell("settings.push.hosted.title")}>
      {hostedPushOffline}
    </Callout>
  )
}

/** The Cloud's version, as it said when it last welcomed this home. */
const cloudVersion = (cloud: CloudLink) => cloud.version === undefined ? notSet : <Mono>{cloud.version}</Mono>

/** A Cloud of one's own: where it is, the link, its version. */
function OwnCloud({ cloud, status }: { cloud: CloudLink; status: LinkStatus }) {
  return (
    <div className="flex flex-col gap-4">
      <Rows>
        <Row label={tell("settings.cloud.address")}>
          {cloud.url === undefined ? notSet : <Mono>{cloud.url}</Mono>}
        </Row>
        <Row label={tell("settings.link.label")}>
          {cloud.configured
            ? linkStatus[status]
            : <Status tone="warn">{tell("settings.link.notSet")}</Status>}
        </Row>
        <Row label="Version">{cloudVersion(cloud)}</Row>
      </Rows>
      <LinkAdvice cloud={cloud} status={status} />
    </div>
  )
}

const ownDescription = <Told text="settings.cloud.description" />

/**
 * The Quai Cloud this home links to, when it is one's own or none is set yet. Quai's hosted Cloud
 * has no Settings page (`needsSettings`).
 */
function CloudPanel() {
  const { status, epoch } = useLink()
  const overview = useLoad(loadOverview, [epoch])
  return (
    <Async
      state={overview}
      loading={
        <Panel title="Quai Cloud">
          <LoadingRows labels={[tell("settings.link.label"), "Version"]} />
        </Panel>
      }
      failed={failed}
    >
      {(home) => (
        <>
          <Panel title="Quai Cloud" description={ownDescription}>
            <OwnCloud cloud={home.cloud} status={status} />
          </Panel>
          {home.cloud.configured && <OwnCloudSettingsPanel />}
        </>
      )}
    </Async>
  )
}

/** Each header's name with its value masked, or None. */
function AccessHeaders({ names }: { names: ReadonlyArray<string> }) {
  if (names.length === 0) return <span className="text-muted">{tell("settings.away.noHeaders")}</span>
  return (
    <span className="flex flex-col items-end gap-1">{names.map((name) => <Mono key={name}>{name}: ••••••</Mono>)}</span>
  )
}

function PushRows({ push }: { push: PushSettings }) {
  return (
    <Rows>
      <Row label={tell("settings.push.key")}>
        {push.configured
          ? <Status tone="ok">{tell("settings.push.ready")}</Status>
          : <Status tone="warn">{tell("settings.push.missing")}</Status>}
      </Row>
      <Row label={tell("settings.push.keyId")}>
        <Mono>{push.keyId ?? "—"}</Mono>
      </Row>
      <Row label={tell("settings.push.teamId")}>
        <Mono>{push.teamId ?? "—"}</Mono>
      </Row>
      <Row label="App">
        <Mono>{push.topic}</Mono>
      </Row>
    </Rows>
  )
}

const sameAsHome = <span className="text-muted">{tell("settings.away.onlyAtHome")}</span>

function AwayRows({ access }: { access: ConnectionSettings }) {
  return (
    <Rows>
      <Row label={tell("settings.away.address")}>
        {access.publicUrl === undefined ? sameAsHome : <Mono>{access.publicUrl}</Mono>}
      </Row>
      <Row label={tell("settings.away.headers")}>
        <AccessHeaders names={access.accessHeaderNames} />
      </Row>
    </Rows>
  )
}

const loadCloudSettings = () =>
  Promise.all([call((api) => api.push.pushSettings()), call((api) => api.connection.connectionSettings())]).then((
    [push, access]
  ) => ({ push, access }))

const cloudSettingsOffline = <p className="text-body text-muted">
  {tell("settings.own.offline")}
</p>

/** A Cloud of one's own: what's set on it, shown here, changed with its environment variables. */
function OwnCloudSettingsPanel() {
  const { epoch } = useLink()
  const settings = useLoad(loadCloudSettings, [epoch])
  return (
    <Panel
      title={tell("settings.own.title")}
      description={tell("settings.own.description")}
    >
      <Async
        state={settings}
        loading={
          <LoadingRows
            labels={[
              tell("settings.push.key"),
              tell("settings.push.keyId"),
              tell("settings.push.teamId"),
              "App"
            ]}
          />
        }
        offline={cloudSettingsOffline}
        failed={failed}
      >
        {({ push, access }) => (
          <div className="flex flex-col gap-5">
            <section className="flex flex-col gap-3">
              <Eyebrow>Notifications</Eyebrow>
              <PushRows push={push} />
              <p className="text-caption text-faint">
                <Told text="settings.push.variables" />
              </p>
              {!push.configured && (
                <Callout tone="warn" icon="alert" title={tell("settings.push.none.title")}>
                  {pushOffline}
                </Callout>
              )}
            </section>
            <section className="flex flex-col gap-3 border-t border-line pt-5">
              <Eyebrow>{tell("settings.away.title")}</Eyebrow>
              <AwayRows access={access} />
              <p className="text-caption text-faint">
                <Told text="settings.away.hint" />
              </p>
            </section>
          </div>
        )}
      </Async>
    </Panel>
  )
}

/** This Quai Home's version, and the update when one is out. */
function HomeVersion({ overview }: { overview: HomeOverview }) {
  if (overview.update === undefined) return <Mono>{versionLabel(overview.version)}</Mono>
  return (
    <span className="flex items-center gap-2">
      <Mono>{versionLabel(overview.version)}</Mono>
      <Status tone="warn">
        {tell("settings.thisHome.versionOut", { version: versionLabel(overview.update.version) })}
      </Status>
    </span>
  )
}

/** Since when the link is up, or why it isn't. */
function LinkState({ cloud, now }: { cloud: CloudLink; now: number }) {
  if (!cloud.configured) return <Status tone="warn">{tell("settings.link.notSet")}</Status>
  if (cloud.refused !== undefined) return <Status tone="danger">{tell("settings.link.refused")}</Status>
  if (!cloud.linked) return <Status tone="danger">{tell("settings.link.notConnected")}</Status>
  const since = cloud.linkedSince === undefined
    ? tell("settings.link.connected")
    : tell("settings.link.connectedSince", { ago: ago(cloud.linkedSince, now) })
  return <Status tone="ok">{since}</Status>
}

/** Copies the diagnostics report, and says so for a moment. */
function CopyDiagnostics({ overview }: { overview: HomeOverview }) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    void navigator.clipboard.writeText(diagnosticsReport(overview, Date.now())).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  return (
    <Button variant="secondary" size="sm" icon={copied ? "check" : "journal"} onClick={copy}>
      {copied ? tell("settings.thisHome.copied") : tell("settings.thisHome.copy")}
    </Button>
  )
}

/** The rows of the link that only show when there is something to say. */
function LinkHistory({ cloud, now }: { cloud: CloudLink; now: number }) {
  return (
    <>
      {cloud.refused !== undefined && <Row label={tell("settings.link.refused")}>{refusalText(cloud.refused, now)}
      </Row>}
      {cloud.lastDrop !== undefined && (
        <Row label={tell("settings.link.lastDrop")}>{eventText(cloud.lastDrop, now)}</Row>
      )}
      {cloud.attempts !== undefined && cloud.attempts > 0 && (
        <Row label={tell("settings.link.tries")}>{cloud.attempts}</Row>
      )}
    </>
  )
}

const diagnosticsDescription = tell("settings.thisHome.description")

/** This home: versions, the link's history, and a report to copy. */
function HomePanel() {
  const { epoch } = useLink()
  const overview = useLoad(loadOverview, [epoch])
  const now = useNow()
  return (
    <Async
      state={overview}
      loading={
        <Panel title={tell("settings.thisHome.title")}>
          <LoadingRows
            labels={["Quai Home", tell("settings.thisHome.homeId"), tell("settings.link.label")]}
          />
        </Panel>
      }
      failed={failed}
    >
      {(home) => (
        <Panel
          title={tell("settings.thisHome.title")}
          description={diagnosticsDescription}
          actions={<CopyDiagnostics overview={home} />}
        >
          <Rows>
            <Row label="Quai Home">
              <HomeVersion overview={home} />
            </Row>
            <Row label={tell("settings.thisHome.protocol")}>
              <Mono>{home.protocol}</Mono>
            </Row>
            <Row label={tell("settings.thisHome.homeId")}>
              <Mono>{home.homeId}</Mono>
            </Row>
            <Row label="Quai Cloud">{cloudVersion(home.cloud)}</Row>
            <Row label={tell("settings.link.label")}>
              <LinkState cloud={home.cloud} now={now} />
            </Row>
            <LinkHistory cloud={home.cloud} now={now} />
          </Rows>
        </Panel>
      )}
    </Async>
  )
}

/** The Cloud's own settings, for a Cloud of one's own or none set yet: Quai's hosted Cloud has nothing to set. */
function OwnCloudPanels() {
  const { epoch } = useLink()
  const overview = useLoad(loadOverview, [epoch])
  if (overview.data !== null && !needsSettings(overview.data.cloud)) return null
  return <CloudPanel />
}

export function SettingsPage() {
  return (
    <>
      <PageBar
        title={tell("settings.title")}
        subtitle={tell("settings.subtitle")}
      />
      <PageBody>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <HomePanel />
          <OwnCloudPanels />
        </div>
      </PageBody>
    </>
  )
}
