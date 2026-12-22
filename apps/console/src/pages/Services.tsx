import {
  type HomeProtocol,
  journalSourceNames,
  type ServiceCheck,
  type ServiceSetup,
  type WebAddresses,
  type WebAddressField
} from "@quai/api"
import { type FormEvent, type ReactNode, useState } from "react"
import { callHome } from "../client.ts"
import { useLoad } from "../load.ts"
import {
  Async,
  Badge,
  Button,
  Code,
  ErrorCallout,
  Field,
  FieldLabel,
  Icon,
  Input,
  Item,
  ItemList,
  Mono,
  overline,
  PageBar,
  PageBody,
  Panel,
  Select,
  SkeletonList,
  type Tone
} from "../ui"
import { checkLabel, takesLogin } from "./services.ts"

type Service = HomeProtocol.HomeService

/** What Quai does with each service, and where its key is. */
const about: Record<
  Service,
  {
    readonly use: string
    readonly key: string
    readonly example: string
    /** What to write in the service's own configuration before it takes the key. */
    readonly setup?: { readonly about: string; readonly text: string }
  }
> = {
  radarr: {
    use: "Films: downloads, releases, the To fix list.",
    key: "Radarr, Settings → General → API Key.",
    example: "http://radarr:7878"
  },
  sonarr: {
    use: "Series: downloads, episodes, the To fix list.",
    key: "Sonarr, Settings → General → API Key.",
    example: "http://sonarr:8989"
  },
  qbittorrent: {
    use: "Download progress on the Live Activities, seed cleanups, Free up space.",
    key: "qBittorrent's Web UI login, or none if it lets Quai Home in without one.",
    example: "http://qbittorrent:8080"
  },
  transmission: {
    use: "The same, for a home that downloads with Transmission, instead of qBittorrent or beside it.",
    key: "Transmission's remote access login, or none if it asks for none.",
    example: "http://transmission:9091"
  },
  deluge: {
    use: "The same, for a home that downloads with Deluge.",
    key: "The password of Deluge's Web UI (its own, not the daemon's).",
    example: "http://deluge:8112"
  },
  rtorrent: {
    use: "The same but Free up space, for a home that downloads with rTorrent.",
    key: "The login of the web server in front of rTorrent's XML-RPC (/RPC2), or none if it asks for none.",
    example: "http://rtorrent:8080"
  },
  jellyfin: {
    use: "What's playing, and play/pause from the app; when a download is ready to watch; For you.",
    key: "Jellyfin, Dashboard → API Keys.",
    example: "http://jellyfin:8096"
  },
  plex: {
    use: "The same, for a home that watches on Plex, instead of Jellyfin or beside it.",
    key:
      "The owner's token: in Plex Web, a title's ⋯ → Get Info → View XML, the X-Plex-Token at the end of the address.",
    example: "http://plex:32400"
  },
  silo: {
    use: "The same, for a home that watches on Silo, instead of Jellyfin or beside it.",
    key: "An administrator's API key: in Silo, Admin → Sign-in & Security → API Keys → Create Key.",
    example: "http://silo:8090"
  },
  seerr: {
    use: "Requests to approve or decline from the app.",
    key: "Seerr, Settings → General → API Key.",
    example: "http://seerr:5055"
  },
  reclaimerr: {
    use: "Planned deletions, and keeping a title.",
    key: "Reclaimerr, Settings → Integrations: a token with candidates:manage.",
    example: "http://reclaimerr:8000"
  },
  cleanuparr: {
    use: "Stalled downloads it strikes, and sparing one.",
    key: "Cleanuparr, Settings → Account → API Key.",
    example: "http://cleanuparr:11011"
  },
  prowlarr: {
    use: "Alerts when it's down or reports a problem.",
    key: "Prowlarr, Settings → General → API Key.",
    example: "http://prowlarr:9696"
  },
  bazarr: {
    use: "The subtitles beside your files on a title's page, those missing, and searching for them.",
    key: "Bazarr, Settings → General → Security → API Key.",
    example: "http://bazarr:6767"
  },
  gluetun: {
    use: "Whether the VPN is up, where it comes out, and restarting it from the app.",
    key: "The apikey of a role in Gluetun's config.toml.",
    example: "http://gluetun:8000",
    setup: {
      about:
        "Gluetun refuses every route until a role allows it. In its /gluetun/auth/config.toml, then restart it (Gluetun 3.40 and before: GET /v1/openvpn/portforwarded instead of GET /v1/portforward, which they refuse to start with):",
      text: `[[roles]]
name = "quai"
routes = ["GET /v1/vpn/status", "GET /v1/publicip/ip",
          "GET /v1/portforward", "PUT /v1/vpn/status"]
auth = "apikey"
apikey = "the key pasted above"`
    }
  }
}

const checkTones: Record<ServiceCheck["outcome"], Tone> = {
  ok: "ok",
  refused: "danger",
  unreachable: "danger",
  failed: "warn"
}

/** "3 of 8 set" */
const subtitle = (list: ReadonlyArray<ServiceSetup> | null) =>
  list === null
    ? "Where Quai Home reaches each service, and its key"
    : `${
      list.filter((setup) => setup.source !== "none").length
    } of ${list.length} set · addresses and keys stay in Quai Home, never sent to Quai Cloud`

/** Deluge's Web UI has a password and no user. */
const takesUsername = (service: Service) => takesLogin(service) && service !== "deluge"

const secretName = (service: Service) => takesLogin(service) ? "Password" : "API key"

const secretPlaceholder = (setup: ServiceSetup) =>
  setup.hasSecret ? "Leave empty to keep the saved one" : takesLogin(setup.service) ? "Optional" : "Paste it here"

/** The access headers the usual proxies ask for, by proxy: what the list of names offers. */
const accessHeaderPresets: ReadonlyArray<{ readonly proxy: string; readonly names: ReadonlyArray<string> }> = [
  { proxy: "Cloudflare Access", names: ["CF-Access-Client-Id", "CF-Access-Client-Secret"] },
  { proxy: "Pangolin", names: ["P-Access-Token-Id", "P-Access-Token"] }
]
const presetNames = accessHeaderPresets.flatMap((preset) => preset.names)
const isPreset = (name: string) => presetNames.includes(name)
/** The list's last choice: a name typed by hand. */
const otherName = "other"

/** One access header in the form. A saved one has no value here: the page never reads one back. */
interface HeaderRow {
  readonly id: number
  readonly name: string
  /** Its name is typed by hand, not picked in the list. */
  readonly typed: boolean
  readonly value: string
  readonly saved: boolean
}

const savedRows = (setup: ServiceSetup): ReadonlyArray<HeaderRow> =>
  setup.accessHeaderNames.map((name, id) => ({ id, name, typed: !isPreset(name), value: "", saved: true }))

/** The next header to add: the first of the list not there yet, else one to type. */
const nextRow = (rows: ReadonlyArray<HeaderRow>): HeaderRow => {
  const name = presetNames.find((preset) => !rows.some((row) => row.name === preset))
  const id = Math.max(-1, ...rows.map((row) => row.id)) + 1
  return { id, name: name ?? "", typed: name === undefined, value: "", saved: false }
}

/** The access headers as the form sends them: a value left empty keeps the one saved under that name. */
const accessHeadersPayload = (rows: ReadonlyArray<HeaderRow>) =>
  rows.filter((row) => row.name.trim() !== "").map((row) => ({
    name: row.name.trim(),
    ...(row.value === "" ? {} : { value: row.value })
  }))

/** A service's access headers, one per line: its name picked in the list or typed, then its value. */
function AccessHeaders(
  { setup, rows, onChange }: {
    setup: ServiceSetup
    rows: ReadonlyArray<HeaderRow>
    onChange: (rows: ReadonlyArray<HeaderRow>) => void
  }
) {
  const locked = setup.accessHeadersFromEnvironment
  const change = (id: number, changed: Partial<HeaderRow>) =>
    onChange(
      rows.map((row) => row.id === id ? { ...row, ...changed, saved: row.saved && changed.name === undefined } : row)
    )
  return (
    <div className="flex flex-col gap-2 md:col-span-2">
      <FieldLabel>Access headers</FieldLabel>
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap gap-2 md:flex-nowrap">
          <Select
            aria-label="Header"
            className="w-full md:w-64 md:shrink-0"
            value={row.typed ? otherName : row.name}
            disabled={locked}
            onChange={(event) =>
              change(
                row.id,
                event.target.value === otherName
                  ? { name: "", typed: true }
                  : { name: event.target.value, typed: false }
              )}
          >
            {accessHeaderPresets.map((preset) => (
              <optgroup key={preset.proxy} label={preset.proxy}>
                {preset.names.map((name) => <option key={name} value={name}>{name}</option>)}
              </optgroup>
            ))}
            <option value={otherName}>Other…</option>
          </Select>
          {row.typed && (
            <Input
              aria-label="Header name"
              className="md:w-56 md:shrink-0"
              value={row.name}
              onChange={(event) => change(row.id, { name: event.target.value })}
              placeholder="X-Header-Name"
              disabled={locked}
              autoComplete="off"
              spellCheck={false}
            />
          )}
          <Input
            aria-label="Value"
            type="password"
            value={row.value}
            onChange={(event) => change(row.id, { value: event.target.value })}
            placeholder={row.saved ? "Leave empty to keep the saved one" : "Value"}
            disabled={locked}
            autoComplete="new-password"
          />
          {!locked && (
            <Button
              type="button"
              variant="ghost"
              aria-label={`Remove ${row.name === "" ? "this header" : row.name}`}
              onClick={() => onChange(rows.filter((other) => other.id !== row.id))}
            >
              <Icon name="x" size={14} />
            </Button>
          )}
        </div>
      ))}
      {locked
        ? (
          <span className="text-caption leading-relaxed text-faint">
            Set by QUAI_{setup.service.toUpperCase()}_HEADERS on Quai Home: change it there.
          </span>
        )
        : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="self-start"
            onClick={() => onChange([...rows, nextRow(rows)])}
          >
            Add a header
          </Button>
        )}
    </div>
  )
}

/** One part of a service's form, under its name: its connection, its sites. */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <h3 className={overline}>{title}</h3>
      {children}
    </section>
  )
}

/** What reaching the service gave, as a pill: checked when the page opens, and after each save. The whole message on hover. */
function CheckStatus({ setup, check }: { setup: ServiceSetup; check: ServiceCheck | null }) {
  if (setup.source === "none") return <Badge>Not set</Badge>
  if (check === null) return <Badge>Checking…</Badge>
  return (
    <span title={check.message}>
      <Badge tone={checkTones[check.outcome]} dot>{checkLabel(check, setup.service)}</Badge>
    </span>
  )
}

/** The address, and where it comes from when it isn't this page. */
function ServiceAddress({ setup }: { setup: ServiceSetup }): ReactNode {
  if (setup.url === undefined) return null
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Mono className="truncate">{setup.url}</Mono>
    </span>
  )
}

/** The web addresses as the form sends them: each one typed, empty clears it. */
const webPayload = (webUrl: string, publicUrl: string): WebAddresses => ({ webUrl, publicUrl })

/** Where the iPhone app opens the service's site: at home first, then from outside. */
function WebForm({ setup, onSaved }: { setup: ServiceSetup; onSaved: () => void }) {
  const [webUrl, setWebUrl] = useState(setup.web.webUrl ?? "")
  const [publicUrl, setPublicUrl] = useState(setup.web.publicUrl ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const fromEnvironment = (field: WebAddressField) => setup.webFromEnvironment.includes(field)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload = webPayload(webUrl, publicUrl)
      await callHome((api) => api.services.saveWeb({ params: { service: setup.service }, payload }))
      onSaved()
    } catch (failure) {
      setError(failure)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <ErrorCallout error={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Site at home" hint={webHint(setup.service, "webUrl", fromEnvironment("webUrl"))}>
          <Input
            value={webUrl}
            onChange={(event) => setWebUrl(event.target.value)}
            placeholder={webExample(setup.service)}
            disabled={fromEnvironment("webUrl")}
            autoComplete="off"
          />
        </Field>
        <Field label="Site from outside" hint={webHint(setup.service, "publicUrl", fromEnvironment("publicUrl"))}>
          <Input
            value={publicUrl}
            onChange={(event) => setPublicUrl(event.target.value)}
            placeholder={`https://${setup.service}.example.com`}
            disabled={fromEnvironment("publicUrl")}
            autoComplete="off"
          />
        </Field>
      </div>
      {!webAllFromEnvironment(setup) && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" disabled={saving}>{saving ? "Saving…" : "Save the sites"}</Button>
        </div>
      )}
    </form>
  )
}

const webVariables: Record<WebAddressField, string> = { webUrl: "WEB_URL", publicUrl: "PUBLIC_URL" }

/** The variable that sets the field, when Quai Home's environment does. */
const webHint = (service: Service, field: WebAddressField, fromEnvironment: boolean) =>
  fromEnvironment
    ? `Set by QUAI_${service.toUpperCase()}_${webVariables[field]} on Quai Home: change it there.`
    : undefined

/** Both web addresses set by Quai Home's environment: nothing to change here. */
const webAllFromEnvironment = (setup: ServiceSetup) => setup.webFromEnvironment.length === 2

/** The service's own port on a home address: "http://192.168.1.10:7878". */
const webExample = (service: Service) => about[service].example.replace(/\/\/[^:/]+/, "//192.168.1.10")

/** What the service's own configuration needs before it takes the key (Gluetun's role), when it needs any. */
function ServiceSetupNote({ service }: { service: Service }) {
  const note = about[service].setup
  if (note === undefined) return null
  return (
    <div className="flex flex-col gap-2 rounded-control bg-field p-3 text-small text-muted">
      <p>{note.about}</p>
      <pre className="overflow-x-auto font-mono text-small text-text-2">{note.text}</pre>
    </div>
  )
}

function ServiceForm(
  { setup, onSaved, onRemove }: { setup: ServiceSetup; onSaved: (check: ServiceCheck) => void; onRemove: () => void }
) {
  const [url, setUrl] = useState(setup.url ?? setup.suggestedUrl ?? "")
  const [secret, setSecret] = useState("")
  const [username, setUsername] = useState(setup.username ?? "")
  const [headers, setHeaders] = useState(() => savedRows(setup))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload = {
        url,
        ...(secret === "" ? {} : { secret }),
        ...(takesUsername(setup.service) ? { username } : {}),
        // Those the environment sets aren't this page's to send.
        ...(setup.accessHeadersFromEnvironment ? {} : { accessHeaders: accessHeadersPayload(headers) })
      }
      const saved = await callHome((api) => api.services.save({ params: { service: setup.service }, payload }))
      onSaved(saved.check)
    } catch (failure) {
      setError(failure)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <ErrorCallout error={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Address">
          <Input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={about[setup.service].example}
            required
            autoComplete="off"
          />
        </Field>
        {takesUsername(setup.service) && (
          <Field label="User name">
            <Input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Optional"
              autoComplete="off"
            />
          </Field>
        )}
        <Field label={secretName(setup.service)} hint={about[setup.service].key}>
          <Input
            type="password"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            placeholder={secretPlaceholder(setup)}
            autoComplete="new-password"
          />
        </Field>
        <AccessHeaders setup={setup} rows={headers} onChange={setHeaders} />
      </div>
      <ServiceSetupNote service={setup.service} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={saving}>{saving ? "Checking…" : "Save and check"}</Button>
        {setup.source === "saved" && (
          <Button type="button" variant="danger" icon="trash" className="ml-auto" onClick={onRemove}>Remove</Button>
        )}
      </div>
    </form>
  )
}

/**
 * The row's one action, the same on every row: set up or edit, which opens the form below. A
 * service the environment sets says so, and only opens its sites, unless the environment sets
 * them too.
 */
function ServiceAction({ setup, editing, onToggle }: { setup: ServiceSetup; editing: boolean; onToggle: () => void }) {
  const fromEnvironment = setup.source === "environment"
  return (
    <span className="flex items-center gap-2">
      {fromEnvironment && <EnvironmentBadge />}
      {!(fromEnvironment && webAllFromEnvironment(setup)) && (
        <Button variant="ghost" size="sm" aria-expanded={editing} onClick={onToggle}>
          {actionLabel(setup, editing)}
          <Icon
            name="chevronDown"
            size={14}
            className={editing ? "rotate-180 transition-transform" : "transition-transform"}
          />
        </Button>
      )}
    </span>
  )
}

function EnvironmentBadge() {
  return (
    <span title="Set by Quai Home's environment variables">
      <Badge tone="info">Env</Badge>
    </span>
  )
}

const actionLabel = (setup: ServiceSetup, editing: boolean) =>
  editing ? "Close" : setup.source === "none" ? "Set up" : setup.source === "environment" ? "Sites" : "Edit"

/** One service: its address, whether Quai Home reaches it, and its form when open. */
function ServiceRow({ setup, onChanged }: { setup: ServiceSetup; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [fresh, setFresh] = useState<ServiceCheck | null>(null)
  const checked = useLoad(
    () =>
      setup.source === "none"
        ? Promise.resolve(null)
        : callHome((api) => api.services.check({ params: { service: setup.service } })),
    [setup.source, setup.url]
  )
  const remove = () => {
    if (
      !window.confirm(`Remove ${journalSourceNames[setup.service]}? Quai leaves out what it does until it's set again.`)
    ) return
    void callHome((api) => api.services.remove({ params: { service: setup.service } })).then(() => {
      setEditing(false)
      setFresh(null)
      onChanged()
    }, checked.setError)
  }
  const saved = (result: ServiceCheck) => {
    setFresh(result)
    setEditing(false)
    onChanged()
  }

  return (
    <Item
      title={journalSourceNames[setup.service]}
      subtitle={about[setup.service].use}
      detail={setup.url === undefined ? undefined : <ServiceAddress setup={setup} />}
      state={<CheckStatus setup={setup} check={fresh ?? checked.data} />}
      action={<ServiceAction setup={setup} editing={editing} onToggle={() => setEditing(!editing)} />}
      open={editing}
    >
      {editing && (
        <div className="flex flex-col divide-y divide-line [&>*]:py-6 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          {setup.source !== "environment" && (
            <FormSection title="Connection">
              <ServiceForm setup={setup} onSaved={saved} onRemove={remove} />
            </FormSection>
          )}
          <FormSection title="Sites">
            <WebForm setup={setup} onSaved={onChanged} />
          </FormSection>
        </div>
      )}
    </Item>
  )
}

export function ServicesPage() {
  const services = useLoad(() => callHome((api) => api.services.list()), [])
  return (
    <>
      <PageBar title="Services" subtitle={subtitle(services.data)} />
      <PageBody>
        <ErrorCallout error={services.error} />
        <Panel flush>
          <Async state={services} loading={<SkeletonList count={4} />}>
            {(list) => (
              <ItemList>
                {list.map((setup) => <ServiceRow key={setup.service} setup={setup} onChanged={services.refresh} />)}
              </ItemList>
            )}
          </Async>
        </Panel>
        <EnvironmentNote list={services.data} />
      </PageBody>
    </>
  )
}

/** A service's address and key set by Quai Home's environment are read-only here: where to change them. Its sites aren't. */
function EnvironmentNote({ list }: { list: ReadonlyArray<ServiceSetup> | null }) {
  if (list === null || !list.some((setup) => setup.source === "environment")) return null
  return (
    <p className="flex gap-2 text-caption text-muted">
      <Icon name="info" size={14} className="mt-0.5 shrink-0" />
      <span>
        <Badge tone="info">Env</Badge>{" "}
        services have their address and key set by Quai Home's environment variables (<Code>QUAI_RADARR_URL</Code>…),
        which win over this page: change them there. Their sites can be set here.
      </span>
    </p>
  )
}
