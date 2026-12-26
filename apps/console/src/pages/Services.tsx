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
import { language, tell, tellCount } from "../text.ts"
import {
  Async,
  Badge,
  Button,
  Code,
  cx,
  ErrorCallout,
  FieldRow,
  Icon,
  IconButton,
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
import { checkLabel, groupedServices, takesLogin } from "./services.ts"

type Service = HomeProtocol.HomeService

/** Where each service's key is, and an address it usually has. */
const about: Record<
  Service,
  {
    readonly key: string
    readonly example: string
    /** What to write in the service's own configuration before it takes the key. */
    readonly setup?: { readonly about: string; readonly text: string }
  }
> = {
  radarr: {
    key: "Radarr, Settings → General → API Key.",
    example: "http://radarr:7878"
  },
  sonarr: {
    key: "Sonarr, Settings → General → API Key.",
    example: "http://sonarr:8989"
  },
  qbittorrent: {
    key: tell({
      en: "qBittorrent's Web UI login, or none if it lets Quai Home in without one.",
      fr: "Les identifiants de l'interface web de qBittorrent, ou aucun s'il laisse entrer Quai Home sans."
    }),
    example: "http://qbittorrent:8080"
  },
  transmission: {
    key: tell({
      en: "Transmission's remote access login, or none if it asks for none.",
      fr: "Les identifiants de l'accès à distance de Transmission, ou aucun s'il n'en demande pas."
    }),
    example: "http://transmission:9091"
  },
  deluge: {
    key: tell({
      en: "The password of Deluge's Web UI (its own, not the daemon's).",
      fr: "Le mot de passe de l'interface web de Deluge (le sien, pas celui du démon)."
    }),
    example: "http://deluge:8112"
  },
  rtorrent: {
    key: tell({
      en: "The login of the web server in front of rTorrent's XML-RPC (/RPC2), or none if it asks for none.",
      fr: "Les identifiants du serveur web devant le XML-RPC de rTorrent (/RPC2), ou aucun s'il n'en demande pas."
    }),
    example: "http://rtorrent:8080"
  },
  jellyfin: {
    key: "Jellyfin, Dashboard → API Keys.",
    example: "http://jellyfin:8096"
  },
  plex: {
    key: tell({
      en:
        "The owner's token: in Plex Web, a title's ⋯ → Get Info → View XML, the X-Plex-Token at the end of the address.",
      fr:
        "Le jeton du propriétaire\u00a0: dans Plex Web, le ⋯ d'un titre → Get Info → View XML, le X-Plex-Token à la fin de l'adresse."
    }),
    example: "http://plex:32400"
  },
  silo: {
    key: tell({
      en: "An administrator's API key: in Silo, Admin → Sign-in & Security → API Keys → Create Key.",
      fr: "La clé API d'un administrateur\u00a0: dans Silo, Admin → Sign-in & Security → API Keys → Create Key."
    }),
    example: "http://silo:8090"
  },
  seerr: {
    key: "Seerr, Settings → General → API Key.",
    example: "http://seerr:5055"
  },
  reclaimerr: {
    key: tell({
      en: "Reclaimerr, Settings → Integrations: a token with candidates:manage.",
      fr: "Reclaimerr, Settings → Integrations\u00a0: un jeton avec candidates:manage."
    }),
    example: "http://reclaimerr:8000"
  },
  maintainerr: {
    key: tell({
      en: "Maintainerr asks for no key: the login of the web server in front of it, or none.",
      fr: "Maintainerr ne demande pas de clé\u00a0: les identifiants du serveur web devant lui, ou aucun."
    }),
    example: "http://maintainerr:6246"
  },
  cleanuparr: {
    key: "Cleanuparr, Settings → Account → API Key.",
    example: "http://cleanuparr:11011"
  },
  prowlarr: {
    key: "Prowlarr, Settings → General → API Key.",
    example: "http://prowlarr:9696"
  },
  bazarr: {
    key: "Bazarr, Settings → General → Security → API Key.",
    example: "http://bazarr:6767"
  },
  spotarr: {
    key: "Spotarr, Settings → Access → API token.",
    example: "http://spotarr:3000"
  },
  gluetun: {
    key: tell({
      en: "The apikey of a role in Gluetun's config.toml.",
      fr: "L'apikey d'un rôle dans le config.toml de Gluetun."
    }),
    example: "http://gluetun:8000",
    setup: {
      about: tell({
        en:
          "Gluetun refuses every route until a role allows it. In its /gluetun/auth/config.toml, then restart it (Gluetun 3.40 and before: GET /v1/openvpn/portforwarded instead of GET /v1/portforward, which they refuse to start with):",
        fr:
          "Gluetun refuse toutes les routes tant qu'un rôle ne les autorise pas. Dans son /gluetun/auth/config.toml, puis redémarrez-le (Gluetun 3.40 et avant\u00a0: GET /v1/openvpn/portforwarded au lieu de GET /v1/portforward, avec lequel ils refusent de démarrer)\u00a0:"
      }),
      text: `[[roles]]
name = "quai"
routes = ["GET /v1/vpn/status", "GET /v1/publicip/ip",
          "GET /v1/portforward", "PUT /v1/vpn/status"]
auth = "apikey"
apikey = "${tell({ en: "the key pasted above", fr: "la clé collée ci-dessus" })}"`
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
const subtitle = (list: ReadonlyArray<ServiceSetup> | null) => {
  if (list === null) {
    return tell({
      en: "Where Quai Home reaches each service, and its key",
      fr: "Où Quai Home joint chaque service, et sa clé"
    })
  }
  const set = list.filter((setup) => setup.source !== "none").length
  const english = `${set} of ${list.length} set · addresses and keys stay in Quai Home, never sent to Quai Cloud`
  const kept = "les adresses et les clés restent dans Quai Home, jamais envoyées à Quai Cloud"
  return tellCount(set, {
    en: [english, english],
    fr: [`${set} sur ${list.length} défini · ${kept}`, `${set} sur ${list.length} définis · ${kept}`]
  })
}

/** Deluge's Web UI has a password and no user. */
const takesUsername = (service: Service) => takesLogin(service) && service !== "deluge"

const secretName = (service: Service) =>
  takesLogin(service) ? tell({ en: "Password", fr: "Mot de passe" }) : tell({ en: "API key", fr: "Clé API" })

/** What the field of a secret already saved says: it is never read back. */
const savedSecret = (service: Service) =>
  takesLogin(service) ? tell({ en: "Saved", fr: "Enregistré" }) : tell({ en: "Saved", fr: "Enregistrée" })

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
    <FieldRow
      label={tell({ en: "Access headers", fr: "En-têtes d'accès" })}
      hint={locked ? setByVariable(`QUAI_${setup.service.toUpperCase()}_HEADERS`) : undefined}
    >
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <Select
            aria-label={tell({ en: "Header", fr: "En-tête" })}
            className="w-full sm:w-56 sm:shrink-0"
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
            <option value={otherName}>{tell({ en: "Other…", fr: "Autre…" })}</option>
          </Select>
          {row.typed && (
            <Input
              aria-label={tell({ en: "Header name", fr: "Nom de l'en-tête" })}
              className="sm:w-44 sm:shrink-0"
              value={row.name}
              onChange={(event) => change(row.id, { name: event.target.value })}
              placeholder="X-Header-Name"
              disabled={locked}
              autoComplete="off"
              spellCheck={false}
            />
          )}
          <Input
            aria-label={tell({ en: "Value", fr: "Valeur" })}
            type="password"
            value={row.value}
            onChange={(event) => change(row.id, { value: event.target.value })}
            placeholder={row.saved ? tell({ en: "Saved", fr: "Enregistrée" }) : tell({ en: "Value", fr: "Valeur" })}
            disabled={locked}
            autoComplete="new-password"
          />
          {!locked && (
            <IconButton
              label={row.name === ""
                ? tell({ en: "Remove this header", fr: "Retirer cet en-tête" })
                : tell({ en: `Remove ${row.name}`, fr: `Retirer ${row.name}` })}
              icon="x"
              onClick={() => onChange(rows.filter((other) => other.id !== row.id))}
            />
          )}
        </div>
      ))}
      {!locked && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => onChange([...rows, nextRow(rows)])}
        >
          {tell({ en: "Add a header", fr: "Ajouter un en-tête" })}
        </Button>
      )}
    </FieldRow>
  )
}

/** A form's buttons, under its controls. */
function FormActions({ children }: { children: ReactNode }) {
  return (
    <FieldRow label="">
      <div className="flex flex-wrap items-center gap-2 pt-1">{children}</div>
    </FieldRow>
  )
}

/** One part of a service's form, under its name: its connection, its sites. */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h3 className={overline}>{title}</h3>
      {children}
    </section>
  )
}

/** What reaching the service gave, as a pill: checked when the page opens, and after each save. The whole message on hover. */
function CheckStatus({ setup, check }: { setup: ServiceSetup; check: ServiceCheck | null }) {
  if (setup.source === "none") return <Badge>{tell({ en: "Not set", fr: "Non défini" })}</Badge>
  if (check === null) return <Badge>{tell({ en: "Checking…", fr: "Vérification…" })}</Badge>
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
    <form onSubmit={save} className="flex flex-col gap-3">
      <ErrorCallout error={error} />
      <FieldRow
        label={tell({ en: "At home", fr: "À la maison" })}
        hint={webHint(setup.service, "webUrl", fromEnvironment("webUrl"))}
      >
        <Input
          aria-label={tell({ en: "Site at home", fr: "Site à la maison" })}
          value={webUrl}
          onChange={(event) => setWebUrl(event.target.value)}
          placeholder={webExample(setup.service)}
          disabled={fromEnvironment("webUrl")}
          autoComplete="off"
        />
      </FieldRow>
      <FieldRow
        label={tell({ en: "From outside", fr: "De l'extérieur" })}
        hint={webHint(setup.service, "publicUrl", fromEnvironment("publicUrl"))}
      >
        <Input
          aria-label={tell({ en: "Site from outside", fr: "Site de l'extérieur" })}
          value={publicUrl}
          onChange={(event) => setPublicUrl(event.target.value)}
          placeholder={`https://${setup.service}.example.com`}
          disabled={fromEnvironment("publicUrl")}
          autoComplete="off"
        />
      </FieldRow>
      {!webAllFromEnvironment(setup) && (
        <FormActions>
          <Button type="submit" variant="secondary" disabled={saving}>
            {saving ? tell({ en: "Saving…", fr: "Enregistrement…" }) : tell({ en: "Save", fr: "Enregistrer" })}
          </Button>
        </FormActions>
      )}
    </form>
  )
}

const webVariables: Record<WebAddressField, string> = { webUrl: "WEB_URL", publicUrl: "PUBLIC_URL" }

/** The variable that sets the field, when Quai Home's environment does. */
const webHint = (service: Service, field: WebAddressField, fromEnvironment: boolean) =>
  fromEnvironment
    ? setByVariable(`QUAI_${service.toUpperCase()}_${webVariables[field]}`)
    : undefined

/** What a field Quai Home's environment sets says under it: the variable to change. */
const setByVariable = (variable: string) =>
  tell({
    en: `Set by ${variable} on Quai Home: change it there.`,
    fr: `Défini par ${variable} sur Quai Home\u00a0: changez-la là-bas.`
  })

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
    <form onSubmit={save} className="flex flex-col gap-3">
      <ErrorCallout error={error} />
      <FieldRow label={tell({ en: "Address", fr: "Adresse" })}>
        <Input
          aria-label={tell({ en: "Address", fr: "Adresse" })}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={about[setup.service].example}
          required
          autoComplete="off"
        />
      </FieldRow>
      {takesUsername(setup.service) && (
        <FieldRow label={tell({ en: "User name", fr: "Nom d'utilisateur" })}>
          <Input
            aria-label={tell({ en: "User name", fr: "Nom d'utilisateur" })}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
          />
        </FieldRow>
      )}
      <FieldRow label={secretName(setup.service)} help={about[setup.service].key}>
        <Input
          aria-label={secretName(setup.service)}
          type="password"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          placeholder={setup.hasSecret ? savedSecret(setup.service) : undefined}
          autoComplete="new-password"
        />
      </FieldRow>
      <AccessHeaders setup={setup} rows={headers} onChange={setHeaders} />
      <ServiceSetupNote service={setup.service} />
      <FormActions>
        <Button type="submit" disabled={saving}>
          {saving
            ? tell({ en: "Checking…", fr: "Vérification…" })
            : tell({ en: "Save and check", fr: "Enregistrer et vérifier" })}
        </Button>
        {setup.source === "saved" && (
          <Button type="button" variant="ghost" icon="trash" className="ml-auto" onClick={onRemove}>
            {tell({ en: "Remove", fr: "Retirer" })}
          </Button>
        )}
      </FormActions>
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
    <span
      title={tell({
        en: "Set by Quai Home's environment variables",
        fr: "Défini par les variables d'environnement de Quai Home"
      })}
    >
      <Badge tone="info">Env</Badge>
    </span>
  )
}

const actionLabel = (setup: ServiceSetup, editing: boolean) => {
  if (editing) return tell({ en: "Close", fr: "Fermer" })
  if (setup.source === "none") return tell({ en: "Set up", fr: "Configurer" })
  return setup.source === "environment" ? tell({ en: "Sites", fr: "Sites" }) : tell({ en: "Edit", fr: "Modifier" })
}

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
    const name = journalSourceNames[setup.service]
    const question = tell({
      en: `Remove ${name}? Quai leaves out what it does until it's set again.`,
      fr: `Retirer ${name}\u00a0? Quai laisse de côté ce qu'il fait jusqu'à ce qu'il soit de nouveau défini.`
    })
    if (!window.confirm(question)) return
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
      subtitle={setup.url === undefined ? undefined : <ServiceAddress setup={setup} />}
      state={<CheckStatus setup={setup} check={fresh ?? checked.data} />}
      action={<ServiceAction setup={setup} editing={editing} onToggle={() => setEditing(!editing)} />}
      open={editing}
    >
      {editing && (
        <div className="flex flex-col divide-y divide-line [&>*]:py-6 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          {setup.source !== "environment" && (
            <FormSection title={tell({ en: "Connection", fr: "Connexion" })}>
              <ServiceForm setup={setup} onSaved={saved} onRemove={remove} />
            </FormSection>
          )}
          <FormSection title={tell({ en: "Sites", fr: "Sites" })}>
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
      <PageBar title={tell({ en: "Services", fr: "Services" })} subtitle={subtitle(services.data)} />
      <PageBody>
        <ErrorCallout error={services.error} />
        <Async
          state={services}
          loading={
            <Panel flush>
              <SkeletonList count={4} />
            </Panel>
          }
        >
          {(list) => (
            <>
              {groupedServices(list).map((group) => (
                <section key={group.title} className="flex flex-col gap-2">
                  <h2 className={cx(overline, "px-1")}>{group.title}</h2>
                  <Panel flush>
                    <ItemList>
                      {group.setups.map((setup) => (
                        <ServiceRow key={setup.service} setup={setup} onChanged={services.refresh} />
                      ))}
                    </ItemList>
                  </Panel>
                </section>
              ))}
            </>
          )}
        </Async>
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
      {language() === "fr"
        ? (
          <span>
            Les services <Badge tone="info">Env</Badge>{" "}
            ont leur adresse et leur clé définies par les variables d'environnement de Quai Home (<Code>
              QUAI_RADARR_URL
            </Code>…), qui l'emportent sur cette page{"\u00a0"}: changez-les là-bas. Leurs sites peuvent être définis
            ici.
          </span>
        )
        : (
          <span>
            <Badge tone="info">Env</Badge>{" "}
            services have their address and key set by Quai Home's environment variables (<Code>
              QUAI_RADARR_URL
            </Code>…), which win over this page: change them there. Their sites can be set here.
          </span>
        )}
    </p>
  )
}
