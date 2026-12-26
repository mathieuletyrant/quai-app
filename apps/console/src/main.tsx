import { type CloudLink, type HomeOverview, isHostedCloud } from "@quai/api"
import { type ReactNode, StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { callHome, type LinkStatus, probeLink, refreshSession, useLink, useLinkProbe, useSession } from "./client.ts"
import { useLoad } from "./load.ts"
import { useNow } from "./now.ts"
import { refusalText, releaseNotesUrl, updateTitle } from "./pages/diagnostics.ts"
import { IphonesPage } from "./pages/Iphones.tsx"
import { JournalPage } from "./pages/journal/JournalPage.tsx"
import { ServicesPage } from "./pages/Services.tsx"
import { HostedPushWarning, SettingsPage } from "./pages/Settings.tsx"
import { CloudChanged, loadOverview, SetupChecklist } from "./pages/setup.tsx"
import { cloudStateOf, homeStateOf, versionLabel } from "./pages/shell.ts"
import { LockedPage, SignInPage } from "./pages/SignIn.tsx"
import { TrackersPage } from "./pages/Trackers.tsx"
import { language, tell } from "./text.ts"
import {
  Button,
  Callout,
  Drawer,
  Icon,
  type IconName,
  Logo,
  type NavItem,
  NavList,
  Sidebar,
  StatusDot,
  type Tone,
  TopBar
} from "./ui"
import "./styles.css"

// Screen readers and the browser's hyphenation follow the language the console is shown in.
document.documentElement.lang = language()
document.title = tell({ en: "Quai Console", fr: "Console Quai" })

/** The console is for setting Quai up, in the order it's done; living with it happens in the app. */
// Services, Trackers, iPhones and Journal are the same word in French.
const pages = {
  settings: { label: tell({ en: "Settings", fr: "Réglages" }), icon: "settings", render: () => <SettingsPage /> },
  services: { label: "Services", icon: "server", render: () => <ServicesPage /> },
  trackers: { label: "Trackers", icon: "ratio", render: () => <TrackersPage /> },
  iphones: { label: "iPhones", icon: "phone", render: () => <IphonesPage /> },
  journal: { label: "Journal", icon: "journal", render: () => <JournalPage /> }
} as const satisfies Record<string, { label: string; icon: IconName; render: () => ReactNode }>
type Page = keyof typeof pages

const fromHash = (): Page => {
  const hash = window.location.hash.slice(1)
  return hash in pages ? (hash as Page) : "settings"
}

/** What the phone top bar's dot says to screen readers: "Quai Cloud: v2.5.0". */
const cloudDotLabel = (status: LinkStatus, overview: HomeOverview | null) => {
  const state = cloudStateOf(status, overview?.cloud ?? null).text
  return tell({ en: `Quai Cloud: ${state}`, fr: `Quai Cloud\u00a0: ${state}` })
}

/** Every destination, in the order Quai is set up. */
const navItems: ReadonlyArray<NavItem> = (Object.keys(pages) as Array<Page>)
  .map((id) => ({ id, label: pages[id].label, icon: pages[id].icon }))

/** Quai Home serves this console, so it runs: its version once it answered, and the update when one is out. */
const homeVersion = (overview: HomeOverview | null) =>
  overview === null ? "…" : <span className="font-mono text-mini">{homeStateOf(overview).text}</span>

/** One of Quai's two parts, its icon and where it stands. */
function Part(
  { icon, name, tone, pulse = false, children }: {
    icon: IconName
    name: string
    tone: Tone
    pulse?: boolean
    children: ReactNode
  }
) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-item bg-raised text-muted">
        <Icon name={icon} size={15} />
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-small font-semibold">{name}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-caption text-muted">
          <StatusDot tone={tone} pulse={pulse} />
          {children}
        </p>
      </div>
    </div>
  )
}

/** Where Quai Home and Quai Cloud stand, at the foot of the sidebar. */
function Connection({ overview }: { overview: HomeOverview | null }) {
  const { status } = useLink()
  const cloud = cloudStateOf(status, overview?.cloud ?? null)
  const text = status === "online" && overview?.cloud.version !== undefined
    ? <span className="font-mono text-mini">{cloud.text}</span>
    : cloud.text
  return (
    <div className="flex flex-col gap-2.5 rounded-card border border-line bg-panel p-3">
      <Part icon="home" name="Quai Home" tone={overview === null ? "ok" : homeStateOf(overview).tone}>
        {homeVersion(overview)}
      </Part>
      <div className="border-t border-line pt-2.5">
        <Part icon="cloud" name="Quai Cloud" tone={cloud.tone} pulse={status === "online"}>{text}</Part>
      </div>
    </div>
  )
}

function Wordmark() {
  return <span className="text-brand font-bold tracking-title">Quai</span>
}

/** The head of the sidebar and the phone menu: the logo, the name, and what this is for. */
function Brand() {
  return (
    <a href="#" className="flex items-center gap-2.5 rounded-control px-2 py-1">
      <Logo />
      <Wordmark />
      <span className="ml-auto rounded-md border border-line-strong px-1.5 py-0.5 text-micro font-semibold tracking-tag text-muted uppercase">
        {tell({ en: "Setup", fr: "Installation" })}
      </span>
    </a>
  )
}

/** Why the link is down, when Quai Cloud said: its refusal and the next try. */
function OfflineReason({ cloud }: { cloud: CloudLink }) {
  const now = useNow()
  if (cloud.refused === undefined) {
    return (
      <span className="hidden text-muted sm:inline">
        {tell({
          en:
            "Everything here still works. Until Quai Home links to it again, the app can't reach this home from outside and nothing is pushed.",
          fr:
            "Tout fonctionne encore ici. Tant que Quai Home n'y est pas relié de nouveau, l'app ne peut pas joindre cette maison de l'extérieur et aucun push n'est envoyé."
        })}
      </span>
    )
  }
  const refusal = refusalText(cloud.refused, now)
  return (
    <span className="text-muted">
      {tell({
        en: `Quai Cloud refused this Quai Home: ${refusal}.`,
        fr: `Quai Cloud a refusé ce Quai Home\u00a0: ${refusal}.`
      })}
    </span>
  )
}

/** Across the top of every page while Quai Home isn't linked to its Quai Cloud: why, what that stops, and a retry. */
function OfflineBanner({ cloud }: { cloud: CloudLink }) {
  const [checking, setChecking] = useState(false)
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-danger/25 bg-danger-soft/50 px-4 py-2.5 md:px-8"
    >
      <Icon name="unlink" size={16} className="text-danger-text" />
      <p className="min-w-0 flex-1 text-body text-text-2">
        <span className="font-semibold text-text">
          {tell({ en: "Quai Cloud isn't reachable.", fr: "Quai Cloud est injoignable." })}
        </span>{" "}
        <OfflineReason cloud={cloud} />
      </p>
      <Button
        variant="secondary"
        size="sm"
        icon="refresh"
        disabled={checking}
        onClick={() => {
          setChecking(true)
          void probeLink().finally(() => setChecking(false))
        }}
      >
        {checking ? tell({ en: "Checking…", fr: "Vérification…" }) : tell({ en: "Retry", fr: "Réessayer" })}
      </Button>
    </div>
  )
}

/** A newer Quai Home is out: which, where its notes are, and how to take it. */
function UpdateNotice({ overview }: { overview: HomeOverview }) {
  if (overview.update === undefined) return null
  const notes = (
    <a
      href={releaseNotesUrl(overview.update)}
      target="_blank"
      rel="noreferrer"
      className="text-body font-semibold text-accent hover:underline"
    >
      {tell({ en: "What's new", fr: "Nouveautés" })}
    </a>
  )
  const version = versionLabel(overview.version)
  return (
    <Callout icon="download" title={updateTitle(overview.update)} action={notes}>
      {tell({
        en:
          `This home runs ${version}. Update Quai Home where you installed it: your server's app store, or pull its new image and restart it. Your settings, iPhones and flows are kept.`,
        fr:
          `Cette maison tourne en ${version}. Mettez à jour Quai Home là où vous l'avez installé\u00a0: l'app store de votre serveur, ou récupérez sa nouvelle image et redémarrez-le. Vos réglages, vos iPhones et vos flux sont conservés.`
      })}
    </Callout>
  )
}

/**
 * What needs doing, above every page, and only then: the first steps until Quai is set up, a newer
 * Quai Home, the iPhones to pair again after a change of Cloud, notifications off on Quai's Cloud.
 */
function Notices({ overview, onDone }: { overview: HomeOverview; onDone: () => void }) {
  const { cloud } = overview
  return (
    <div className="flex flex-col gap-3 px-4 pt-4 empty:hidden md:px-8 md:pt-6">
      <SetupChecklist />
      <UpdateNotice overview={overview} />
      <CloudChanged cloud={cloud} onDone={onDone} />
      {isHostedCloud(cloud) && <HostedPushWarning />}
    </div>
  )
}

/** The phone top bar's logo, back to the first page. */
function HomeLink() {
  return (
    <a
      href="#"
      aria-label={tell({ en: "Quai, the first page", fr: "Quai, la première page" })}
      className="rounded-logo"
    >
      <Logo size={26} />
    </a>
  )
}

function App() {
  const [page, setPage] = useState<Page>(fromHash)
  const overview = useLoad(loadOverview, [])
  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = () => setMenuOpen(false)
  const { status } = useLink()
  useLinkProbe()

  useEffect(() => {
    const onHash = () => setPage(fromHash())
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])

  const shown = page
  const nav = (onNavigate?: () => void) => (
    <NavList label="Console" items={navItems} current={shown} onNavigate={onNavigate} />
  )
  const footer = (
    <div className="flex flex-col gap-3">
      <Connection overview={overview.data} />
      <SignOut />
    </div>
  )
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar brand={<Brand />} footer={footer}>{nav()}</Sidebar>
      <TopBar
        logo={<HomeLink />}
        title={pages[shown].label}
        status={
          <StatusDot
            tone={cloudStateOf(status, overview.data?.cloud ?? null).tone}
            label={cloudDotLabel(status, overview.data)}
          />
        }
        menuOpen={menuOpen}
        onMenu={() => setMenuOpen(true)}
      />
      <Drawer open={menuOpen} label="Menu" brand={<Brand />} onClose={closeMenu} footer={footer}>
        {nav(closeMenu)}
      </Drawer>

      <main className="flex min-w-0 flex-1 flex-col">
        {status === "offline" && overview.data?.cloud.configured === true && (
          <OfflineBanner cloud={overview.data.cloud} />
        )}
        {overview.data !== null && <Notices overview={overview.data} onDone={overview.refresh} />}
        <div key={shown} className="flex min-w-0 flex-1 flex-col">{pages[shown].render()}</div>
      </main>
    </div>
  )
}

/** Ends this browser's session. */
function SignOut() {
  const signOut = () => void callHome((api) => api.session.signOut()).finally(refreshSession)
  return (
    <Button variant="secondary" icon="signOut" className="w-full" onClick={signOut}>
      {tell({ en: "Sign out", fr: "Se déconnecter" })}
    </Button>
  )
}

/** The console once signed in; Quai Home's password first. */
function Root() {
  const session = useSession()
  useEffect(() => void refreshSession(), [])
  if (session === "locked") return <LockedPage />
  if (session === "signedOut") return <SignInPage />
  if (session === "signedIn") return <App />
  return null
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
