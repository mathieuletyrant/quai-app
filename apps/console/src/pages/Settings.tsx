import type { CloudLink, ConnectionSettings, HomeOverview, PushSettings } from "@quai/api"
import { type ReactNode, useState } from "react"
import { call, type LinkStatus, useLink } from "../client.ts"
import { useLoad } from "../load.ts"
import { useNow } from "../now.ts"
import { language, tell } from "../text.ts"
import {
  Async,
  Button,
  Callout,
  Code,
  ErrorCallout,
  Eyebrow,
  Mono,
  PageBar,
  PageBody,
  Panel,
  Row,
  Rows,
  Skeleton,
  Status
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
  online: <Status tone="ok">{tell({ en: "Connected", fr: "Connecté" })}</Status>,
  offline: <Status tone="danger">{tell({ en: "Not connected", fr: "Non connecté" })}</Status>,
  checking: <Skeleton className="ml-auto h-4 w-24" />
}

const notSet = <span className="text-muted">—</span>

/** What to do about the link, when there's something to do. */
function LinkAdvice({ cloud, status }: { cloud: CloudLink; status: LinkStatus }) {
  if (!cloud.configured) {
    return (
      <Callout tone="warn" icon="unlink" title={tell({ en: "No Quai Cloud yet", fr: "Pas encore de Quai Cloud" })}>
        {language() === "fr"
          ? (
            <>
              Définissez <Code>QUAI_CLOUD_URL</Code> sur Quai Home avec l'adresse <Code>/home</Code> du Cloud{" "}
              (<Code>wss://…/home</Code>) et redémarrez-le.{" "}
              {"Tout fonctionne ici sans lui\u00a0; l'app en a besoin pour joindre cette maison, et pour recevoir ses Activités en direct et ses alertes."}
            </>
          )
          : (
            <>
              Set <Code>QUAI_CLOUD_URL</Code> on Quai Home to the Cloud's <Code>/home</Code>{" "}
              address (<Code>wss://…/home</Code>) and restart it. Everything here works without it; the app needs it to
              reach this home, and to get its Live Activities and alerts.
            </>
          )}
      </Callout>
    )
  }
  if (status !== "offline") return null
  return (
    <Callout icon="info">
      {language() === "fr"
        ? (
          <>
            Vérifiez que Quai Cloud tourne à cette adresse, et que le <Code>QUAI_CLOUD_URL</Code>{" "}
            de Quai Home pointe vers son <Code>/home</Code>.
          </>
        )
        : (
          <>
            Check that Quai Cloud is running at this address, and that Quai Home's <Code>QUAI_CLOUD_URL</Code>{" "}
            points at its <Code>/home</Code>.
          </>
        )}
    </Callout>
  )
}

const pushOffline = tell({
  en: "Without an Apple push key, your iPhones get no Live Activity and no alert.",
  fr: "Sans clé push Apple, vos iPhones ne reçoivent ni Activité en direct ni alerte."
})

const hostedPushOffline = tell({
  en: "Without an Apple push key, your iPhones get no Live Activity and no alert. It's on our side: write to us.",
  fr:
    "Sans clé push Apple, vos iPhones ne reçoivent ni Activité en direct ni alerte. C'est de notre côté\u00a0: écrivez-nous."
})

/** The hosted Cloud says nothing about its key, unless pushes can't go out. */
export function HostedPushWarning() {
  const { epoch } = useLink()
  const push = useLoad<PushSettings>(() => call((api) => api.push.pushSettings()), [epoch])
  if (push.data === null || push.data.configured) return null
  return (
    <Callout
      tone="warn"
      icon="alert"
      title={tell({
        en: "Notifications are off on Quai's Cloud",
        fr: "Les notifications sont désactivées sur le Cloud de Quai"
      })}
    >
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
        <Row label={tell({ en: "Address", fr: "Adresse" })}>
          {cloud.url === undefined ? notSet : <Mono>{cloud.url}</Mono>}
        </Row>
        <Row label={tell({ en: "Link", fr: "Lien" })}>
          {cloud.configured
            ? linkStatus[status]
            : <Status tone="warn">{tell({ en: "Not set", fr: "Non défini" })}</Status>}
        </Row>
        <Row label="Version">{cloudVersion(cloud)}</Row>
      </Rows>
      <LinkAdvice cloud={cloud} status={status} />
    </div>
  )
}

const ownDescription = language() === "fr"
  ? (
    <>
      Par où l'app joint cette maison, et ce qui envoie ses push. Quai Home s'y relie à l'adresse{" "}
      <Code>QUAI_CLOUD_URL</Code>.
    </>
  )
  : (
    <>
      How the app reaches this home, and what sends its pushes. Quai Home links to it at <Code>QUAI_CLOUD_URL</Code>.
    </>
  )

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
          <LoadingRows labels={[tell({ en: "Link", fr: "Lien" }), "Version"]} />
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
  if (names.length === 0) return <span className="text-muted">{tell({ en: "None", fr: "Aucun" })}</span>
  return (
    <span className="flex flex-col items-end gap-1">{names.map((name) => <Mono key={name}>{name}: ••••••</Mono>)}</span>
  )
}

function PushRows({ push }: { push: PushSettings }) {
  return (
    <Rows>
      <Row label={tell({ en: "Apple push key", fr: "Clé push Apple" })}>
        {push.configured
          ? <Status tone="ok">{tell({ en: "Ready", fr: "Prête" })}</Status>
          : <Status tone="warn">{tell({ en: "Missing", fr: "Manquante" })}</Status>}
      </Row>
      <Row label={tell({ en: "Key ID", fr: "ID de la clé" })}>
        <Mono>{push.keyId ?? "—"}</Mono>
      </Row>
      <Row label={tell({ en: "Team ID", fr: "ID de l'équipe" })}>
        <Mono>{push.teamId ?? "—"}</Mono>
      </Row>
      <Row label="App">
        <Mono>{push.topic}</Mono>
      </Row>
    </Rows>
  )
}

const sameAsHome = <span className="text-muted">{tell({ en: "Only at home", fr: "À la maison seulement" })}</span>

function AwayRows({ access }: { access: ConnectionSettings }) {
  return (
    <Rows>
      <Row label={tell({ en: "Address in the QR code", fr: "Adresse dans le QR code" })}>
        {access.publicUrl === undefined ? sameAsHome : <Mono>{access.publicUrl}</Mono>}
      </Row>
      <Row label={tell({ en: "Headers for your proxy", fr: "En-têtes pour votre proxy" })}>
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
  {tell({ en: "Shown once Quai Home has started.", fr: "Affiché une fois Quai Home démarré." })}
</p>

/** A Cloud of one's own: what's set on it, shown here, changed with its environment variables. */
function OwnCloudSettingsPanel() {
  const { epoch } = useLink()
  const settings = useLoad(loadCloudSettings, [epoch])
  return (
    <Panel
      title={tell({ en: "Set on your Quai Cloud", fr: "Défini sur votre Quai Cloud" })}
      description={tell({
        en: "Changed with its environment variables, on the machine that runs it.",
        fr: "Se modifie avec ses variables d'environnement, sur la machine qui le fait tourner."
      })}
    >
      <Async
        state={settings}
        loading={
          <LoadingRows
            labels={[
              tell({ en: "Apple push key", fr: "Clé push Apple" }),
              tell({ en: "Key ID", fr: "ID de la clé" }),
              tell({ en: "Team ID", fr: "ID de l'équipe" }),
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
                <Code>QUAI_APNS_KEY_FILE</Code> ({tell({ en: "or", fr: "ou" })} <Code>QUAI_APNS_KEY</Code>),{" "}
                <Code>QUAI_APNS_KEY_ID</Code>, <Code>QUAI_APNS_TEAM_ID</Code>
              </p>
              {!push.configured && (
                <Callout
                  tone="warn"
                  icon="alert"
                  title={tell({ en: "Nothing is pushed", fr: "Aucun push n'est envoyé" })}
                >
                  {pushOffline}
                </Callout>
              )}
            </section>
            <section className="flex flex-col gap-3 border-t border-line pt-5">
              <Eyebrow>{tell({ en: "iPhones away from home", fr: "iPhones hors de la maison" })}</Eyebrow>
              <AwayRows access={access} />
              <p className="text-caption text-faint">
                {language() === "fr"
                  ? (
                    <>
                      {"Là où vos iPhones joignent Quai Cloud quand ils sont dehors, mis dans le QR code d'association\u00a0: "}
                      <Code>QUAI_CLOUD_PUBLIC_URL</Code>, et <Code>QUAI_CLOUD_PUBLIC_HEADERS</Code>{" "}
                      si un proxy les demande. L'adresse de la console depuis l'extérieur est{" "}
                      <Code>QUAI_CONSOLE_PUBLIC_URL</Code>, sur Quai Home.
                    </>
                  )
                  : (
                    <>
                      Where your iPhones reach Quai Cloud when they're out, put in the pairing QR code:{" "}
                      <Code>QUAI_CLOUD_PUBLIC_URL</Code>, and <Code>QUAI_CLOUD_PUBLIC_HEADERS</Code>{" "}
                      if a proxy asks for them. The console's own address from outside is{" "}
                      <Code>QUAI_CONSOLE_PUBLIC_URL</Code>, on Quai Home.
                    </>
                  )}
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
        {tell({
          en: `${versionLabel(overview.update.version)} is out`,
          fr: `${versionLabel(overview.update.version)} est sortie`
        })}
      </Status>
    </span>
  )
}

/** Since when the link is up, or why it isn't. */
function LinkState({ cloud, now }: { cloud: CloudLink; now: number }) {
  if (!cloud.configured) return <Status tone="warn">{tell({ en: "Not set", fr: "Non défini" })}</Status>
  if (cloud.refused !== undefined) return <Status tone="danger">{tell({ en: "Refused", fr: "Refusé" })}</Status>
  if (!cloud.linked) return <Status tone="danger">{tell({ en: "Not connected", fr: "Non connecté" })}</Status>
  const since = cloud.linkedSince === undefined
    ? tell({ en: "Connected", fr: "Connecté" })
    : tell({ en: `Connected ${ago(cloud.linkedSince, now)}`, fr: `Connecté ${ago(cloud.linkedSince, now)}` })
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
      {copied ? tell({ en: "Copied", fr: "Copié" }) : tell({ en: "Copy diagnostics", fr: "Copier le diagnostic" })}
    </Button>
  )
}

/** The rows of the link that only show when there is something to say. */
function LinkHistory({ cloud, now }: { cloud: CloudLink; now: number }) {
  return (
    <>
      {cloud.refused !== undefined && (
        <Row label={tell({ en: "Refused", fr: "Refusé" })}>{refusalText(cloud.refused, now)}</Row>
      )}
      {cloud.lastDrop !== undefined && (
        <Row label={tell({ en: "Last drop", fr: "Dernière coupure" })}>{eventText(cloud.lastDrop, now)}</Row>
      )}
      {cloud.attempts !== undefined && cloud.attempts > 0 && (
        <Row label={tell({ en: "Tries", fr: "Essais" })}>{cloud.attempts}</Row>
      )}
    </>
  )
}

const diagnosticsDescription = tell({
  en: "Where Quai Home and its link to Quai Cloud stand. Copy it into a bug report.",
  fr: "Où en sont Quai Home et son lien avec Quai Cloud. À copier dans un rapport de bug."
})

/** This home: versions, the link's history, and a report to copy. */
function HomePanel() {
  const { epoch } = useLink()
  const overview = useLoad(loadOverview, [epoch])
  const now = useNow()
  return (
    <Async
      state={overview}
      loading={
        <Panel title={tell({ en: "This home", fr: "Cette maison" })}>
          <LoadingRows
            labels={["Quai Home", tell({ en: "Home id", fr: "Id de la maison" }), tell({ en: "Link", fr: "Lien" })]}
          />
        </Panel>
      }
      failed={failed}
    >
      {(home) => (
        <Panel
          title={tell({ en: "This home", fr: "Cette maison" })}
          description={diagnosticsDescription}
          actions={<CopyDiagnostics overview={home} />}
        >
          <Rows>
            <Row label="Quai Home">
              <HomeVersion overview={home} />
            </Row>
            <Row label={tell({ en: "Protocol", fr: "Protocole" })}>
              <Mono>{home.protocol}</Mono>
            </Row>
            <Row label={tell({ en: "Home id", fr: "Id de la maison" })}>
              <Mono>{home.homeId}</Mono>
            </Row>
            <Row label="Quai Cloud">{cloudVersion(home.cloud)}</Row>
            <Row label={tell({ en: "Link", fr: "Lien" })}>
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
        title={tell({ en: "Settings", fr: "Réglages" })}
        subtitle={tell({
          en: "This home, and the Quai Cloud it links to.",
          fr: "Cette maison, et le Quai Cloud auquel elle est reliée."
        })}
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
