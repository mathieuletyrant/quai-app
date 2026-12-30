import {
  type HomeProtocol,
  type InstanceField,
  instanceName,
  longestInstanceName,
  type ServiceCheck,
  type ServiceSetup,
  takesLogin,
  type WebAddresses,
  type WebAddressField
} from "@quai/api"
import { type FormEvent, type ReactNode, useState } from "react"
import { callHome } from "../client.ts"
import { useLoad } from "../load.ts"
import { tell, tellCount, type TextKey } from "../text.ts"
import {
  Async,
  Badge,
  Button,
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
import { Told } from "../ui"
import { checkLabel, dockerLine, groupedServices, nextInstances, seeds, setupName, variableOf } from "./services.ts"

type Service = HomeProtocol.HomeService

/** Where each service's key is, and an address it usually has. */
const about: Record<
  Service,
  {
    readonly key: TextKey
    readonly example: string
    /** What to write in the service's own configuration before it takes the key: `text` around the words for that key. */
    readonly setup?: { readonly about: TextKey; readonly text: (keyAbove: string) => string }
  }
> = {
  radarr: {
    key: "services.key.radarr",
    example: "http://radarr:7878"
  },
  sonarr: {
    key: "services.key.sonarr",
    example: "http://sonarr:8989"
  },
  qbittorrent: {
    key: "services.key.qbittorrent",
    example: "http://qbittorrent:8080"
  },
  transmission: {
    key: "services.key.transmission",
    example: "http://transmission:9091"
  },
  deluge: {
    key: "services.key.deluge",
    example: "http://deluge:8112"
  },
  rtorrent: {
    key: "services.key.rtorrent",
    example: "http://rtorrent:8080"
  },
  sabnzbd: {
    key: "services.key.sabnzbd",
    example: "http://sabnzbd:8080"
  },
  nzbget: {
    key: "services.key.nzbget",
    example: "http://nzbget:6789"
  },
  jellyfin: {
    key: "services.key.jellyfin",
    example: "http://jellyfin:8096"
  },
  plex: {
    key: "services.key.plex",
    example: "http://plex:32400"
  },
  silo: {
    key: "services.key.silo",
    example: "http://silo:8090"
  },
  seerr: {
    key: "services.key.seerr",
    example: "http://seerr:5055"
  },
  reclaimerr: {
    key: "services.key.reclaimerr",
    example: "http://reclaimerr:8000"
  },
  maintainerr: {
    key: "services.key.maintainerr",
    example: "http://maintainerr:6246"
  },
  cleanuparr: {
    key: "services.key.cleanuparr",
    example: "http://cleanuparr:11011"
  },
  prowlarr: {
    key: "services.key.prowlarr",
    example: "http://prowlarr:9696"
  },
  bazarr: {
    key: "services.key.bazarr",
    example: "http://bazarr:6767"
  },
  spotarr: {
    key: "services.key.spotarr",
    example: "http://spotarr:3000"
  },
  gluetun: {
    key: "services.key.gluetun",
    example: "http://gluetun:8000",
    setup: {
      about: "services.gluetun.about",
      text: (keyAbove) =>
        `[[roles]]
name = "quai"
routes = ["GET /v1/vpn/status", "GET /v1/publicip/ip",
          "GET /v1/portforward", "PUT /v1/vpn/status"]
auth = "apikey"
apikey = "${keyAbove}"`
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
    return tell("services.subtitle.loading")
  }
  const set = list.filter((setup) => setup.source !== "none").length
  return tellCount("services.subtitle.set", set, { total: list.length })
}

/** Deluge's Web UI has a password and no user. */
const takesUsername = (service: Service) => takesLogin(service) && service !== "deluge"

const secretName = (service: Service) =>
  takesLogin(service) ? tell("services.secret.password") : tell("services.secret.key")

/** What the field of a secret already saved says: it is never read back. */
const savedSecret = (service: Service) =>
  takesLogin(service) ? tell("services.saved.password") : tell("services.saved.key")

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
      label={tell("services.headers.label")}
      hint={locked ? setByVariable(`${variableOf(setup.id)}_HEADERS`) : undefined}
    >
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <Select
            aria-label={tell("services.headers.header")}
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
            <option value={otherName}>{tell("services.headers.other")}</option>
          </Select>
          {row.typed && (
            <Input
              aria-label={tell("services.headers.name")}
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
            aria-label={tell("services.headers.value")}
            type="password"
            value={row.value}
            onChange={(event) => change(row.id, { value: event.target.value })}
            placeholder={row.saved ? tell("services.headers.saved") : tell("services.headers.value")}
            disabled={locked}
            autoComplete="new-password"
          />
          {!locked && (
            <IconButton
              label={row.name === ""
                ? tell("services.headers.removeThis")
                : tell("services.headers.remove", { name: row.name })}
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
          {tell("services.headers.add")}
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
  if (setup.source === "none") return <Badge>{tell("services.check.notSet")}</Badge>
  if (check === null) return <Badge>{tell("services.check.checking")}</Badge>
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
      await callHome((api) => api.services.saveWeb({ params: { service: setup.id }, payload }))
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
        label={tell("services.sites.atHome")}
        hint={webHint(setup, "webUrl", fromEnvironment("webUrl"))}
      >
        <Input
          aria-label={tell("services.sites.siteAtHome")}
          value={webUrl}
          onChange={(event) => setWebUrl(event.target.value)}
          placeholder={webExample(setup.service)}
          disabled={fromEnvironment("webUrl")}
          autoComplete="off"
        />
      </FieldRow>
      <FieldRow
        label={tell("services.sites.fromOutside")}
        hint={webHint(setup, "publicUrl", fromEnvironment("publicUrl"))}
      >
        <Input
          aria-label={tell("services.sites.siteFromOutside")}
          value={publicUrl}
          onChange={(event) => setPublicUrl(event.target.value)}
          placeholder={`https://${setup.id}.example.com`}
          disabled={fromEnvironment("publicUrl")}
          autoComplete="off"
        />
      </FieldRow>
      {!webAllFromEnvironment(setup) && (
        <FormActions>
          <Button type="submit" variant="secondary" disabled={saving}>
            {saving ? tell("services.sites.saving") : tell("services.sites.save")}
          </Button>
        </FormActions>
      )}
    </form>
  )
}

const webVariables: Record<WebAddressField, string> = { webUrl: "WEB_URL", publicUrl: "PUBLIC_URL" }

/** The variable that sets the field, when Quai Home's environment does. */
const webHint = (setup: ServiceSetup, field: WebAddressField, fromEnvironment: boolean) =>
  fromEnvironment
    ? setByVariable(`${variableOf(setup.id)}_${webVariables[field]}`)
    : undefined

/** What a field Quai Home's environment sets says under it: the variable to change. */
const setByVariable = (variable: string) => tell("services.setByVariable", { variable })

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
      <p>{tell(note.about)}</p>
      <pre className="overflow-x-auto font-mono text-small text-text-2">{note.text(tell("services.gluetun.keyAbove"))}</pre>
    </div>
  )
}

/** An instance's settings as its form edits them. */
interface EditedInstance {
  readonly name: string
  readonly filesOnAnotherServer: boolean
}

const editedInstance = ({ instance }: ServiceSetup): EditedInstance => ({
  name: instance?.name ?? "",
  filesOnAnotherServer: instance?.filesOnAnotherServer ?? false
})

const instanceVariables: Record<InstanceField, string> = {
  name: "NAME",
  filesOnAnotherServer: "FILES_ON_ANOTHER_SERVER"
}

/** What tells a download client's instance (GLOSSARY) from the others: its name, and where its files are. */
function InstanceFields(
  { setup, value, onChange }: {
    setup: ServiceSetup
    value: EditedInstance
    onChange: (value: EditedInstance) => void
  }
) {
  if (setup.instance === undefined) return null
  const locked = (field: InstanceField) => setup.instanceFromEnvironment.includes(field)
  const hint = (field: InstanceField) =>
    locked(field) ? setByVariable(`${variableOf(setup.id)}_${instanceVariables[field]}`) : undefined
  return (
    <>
      <FieldRow label={tell("services.instance.name")} hint={hint("name")}>
        <Input
          aria-label={tell("services.instance.name")}
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
          placeholder={instanceName(setup.id)}
          maxLength={longestInstanceName}
          disabled={locked("name")}
          autoComplete="off"
        />
      </FieldRow>
      {seeds(setup.service) && (
        <FieldRow label={tell("services.instance.files")} hint={hint("filesOnAnotherServer")}>
          <Select
            aria-label={tell("services.instance.files")}
            value={value.filesOnAnotherServer ? "another" : "this"}
            disabled={locked("filesOnAnotherServer")}
            onChange={(event) => onChange({ ...value, filesOnAnotherServer: event.target.value === "another" })}
          >
            <option value="this">{tell("services.instance.thisServer")}</option>
            <option value="another">{tell("services.instance.anotherServer")}</option>
          </Select>
        </FieldRow>
      )}
    </>
  )
}

/** The same, for an instance whose address the environment sets: saved on its own. */
function InstanceForm({ setup, onSaved }: { setup: ServiceSetup; onSaved: () => void }) {
  const [instance, setInstance] = useState(() => editedInstance(setup))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await callHome((api) => api.services.saveInstance({ params: { service: setup.id }, payload: instance }))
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
      <InstanceFields setup={setup} value={instance} onChange={setInstance} />
      <FormActions>
        <Button type="submit" variant="secondary" disabled={saving}>
          {saving ? tell("services.sites.saving") : tell("services.instance.save")}
        </Button>
      </FormActions>
    </form>
  )
}

/** Its name or where its files are can be changed here, though the environment sets its address. */
const editsInstanceAlone = (setup: ServiceSetup) =>
  setup.source === "environment" && setup.instance !== undefined && setup.instanceFromEnvironment.length < 2

function ServiceForm(
  { setup, onSaved, onRemove }: { setup: ServiceSetup; onSaved: (check: ServiceCheck) => void; onRemove: () => void }
) {
  const [url, setUrl] = useState(setup.url ?? setup.suggestedUrl ?? "")
  const [secret, setSecret] = useState("")
  const [username, setUsername] = useState(setup.username ?? "")
  const [headers, setHeaders] = useState(() => savedRows(setup))
  const [instance, setInstance] = useState(() => editedInstance(setup))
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
        ...(setup.accessHeadersFromEnvironment ? {} : { accessHeaders: accessHeadersPayload(headers) }),
        ...(setup.instance === undefined ? {} : { instance })
      }
      const saved = await callHome((api) => api.services.save({ params: { service: setup.id }, payload }))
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
      <InstanceFields setup={setup} value={instance} onChange={setInstance} />
      <FieldRow label={tell("services.address")}>
        <Input
          aria-label={tell("services.address")}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={about[setup.service].example}
          required
          autoComplete="off"
        />
      </FieldRow>
      {takesUsername(setup.service) && (
        <FieldRow label={tell("services.username")}>
          <Input
            aria-label={tell("services.username")}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
          />
        </FieldRow>
      )}
      <FieldRow label={secretName(setup.service)} help={tell(about[setup.service].key)}>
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
          {saving ? tell("services.check.checking") : tell("services.saveAndCheck")}
        </Button>
        {setup.source === "saved" && (
          <Button type="button" variant="ghost" icon="trash" className="ml-auto" onClick={onRemove}>
            {tell("services.remove")}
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
      {!(fromEnvironment && webAllFromEnvironment(setup) && !editsInstanceAlone(setup)) && (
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
      title={tell("services.environment.badgeTitle")}
    >
      <Badge tone="info">Env</Badge>
    </span>
  )
}

const actionLabel = (setup: ServiceSetup, editing: boolean) => {
  if (editing) return tell("services.action.close")
  if (setup.source === "none") return tell("services.action.setUp")
  return setup.source === "environment" && !editsInstanceAlone(setup)
    ? tell("services.action.sites")
    : tell("services.action.edit")
}

/**
 * One service, or one of its instances (GLOSSARY): its address, whether Quai Home reaches it, and
 * its form when open. `onDropped`: one being added, whose form is open and which closing it drops.
 */
function ServiceRow(
  { setup, onChanged, onDropped }: { setup: ServiceSetup; onChanged: () => void; onDropped?: () => void }
) {
  const [editing, setEditing] = useState(onDropped !== undefined)
  const [fresh, setFresh] = useState<ServiceCheck | null>(null)
  const checked = useLoad(
    () =>
      setup.source === "none"
        ? Promise.resolve(null)
        : callHome((api) => api.services.check({ params: { service: setup.id } })),
    [setup.source, setup.url]
  )
  const remove = () => {
    const name = setupName(setup)
    const question = tell("services.removeQuestion", { name })
    if (!window.confirm(question)) return
    void callHome((api) => api.services.remove({ params: { service: setup.id } })).then(() => {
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
      title={setupName(setup)}
      subtitle={setup.url === undefined ? undefined : <ServiceAddress setup={setup} />}
      state={<CheckStatus setup={setup} check={fresh ?? checked.data} />}
      action={<ServiceAction setup={setup} editing={editing} onToggle={onDropped ?? (() => setEditing(!editing))} />}
      open={editing}
    >
      {editing && (
        <div className="flex flex-col divide-y divide-line [&>*]:py-6 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          {setup.source !== "environment" && (
            <FormSection title={tell("services.connection.title")}>
              <ServiceForm setup={setup} onSaved={saved} onRemove={remove} />
            </FormSection>
          )}
          {editsInstanceAlone(setup) && (
            <FormSection title={tell("services.instance.title")}>
              <InstanceForm setup={setup} onSaved={onChanged} />
            </FormSection>
          )}
          {onDropped === undefined && (
            <FormSection title={tell("services.sites.title")}>
              <WebForm setup={setup} onSaved={onChanged} />
            </FormSection>
          )}
        </div>
      )}
    </Item>
  )
}

/** A group's services and, after them, a button per download client that can have another instance (GLOSSARY). */
function ServiceGroup(
  { title, setups, onChanged }: { title: string; setups: ReadonlyArray<ServiceSetup>; onChanged: () => void }
) {
  const [adding, setAdding] = useState<ServiceSetup | null>(null)
  const drop = () => setAdding(null)
  return (
    <section className="flex flex-col gap-2">
      <h2 className={cx(overline, "px-1")}>{title}</h2>
      <Panel flush>
        <ItemList>
          {setups.map((setup) => <ServiceRow key={setup.id} setup={setup} onChanged={onChanged} />)}
          {adding !== null && (
            <ServiceRow
              key={`new ${adding.id}`}
              setup={adding}
              onChanged={() => {
                drop()
                onChanged()
              }}
              onDropped={drop}
            />
          )}
        </ItemList>
      </Panel>
      {adding === null && (
        <div className="flex flex-wrap gap-2 empty:hidden">
          {nextInstances(setups).map((next) => (
            <Button
              key={next.id}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAdding(next)}
            >
              {tell("services.instance.add", { name: instanceName(next.service) })}
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}

export function ServicesPage() {
  const services = useLoad(() => callHome((api) => api.services.list()), [])
  return (
    <>
      <PageBar title={tell("services.title")} subtitle={subtitle(services.data)} />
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
                <ServiceGroup
                  key={group.title}
                  title={group.title}
                  setups={group.setups}
                  onChanged={services.refresh}
                />
              ))}
            </>
          )}
        </Async>
        <DockerSection list={services.data} />
        <EnvironmentNote list={services.data} />
      </PageBody>
    </>
  )
}

/** Docker, which restarts a service's container: whether Quai Home has one to ask, and whose container it found. */
function DockerSection({ list }: { list: ReadonlyArray<ServiceSetup> | null }) {
  const docker = useLoad(() => callHome((api) => api.services.docker()), [])
  if (docker.data === null) return null
  return (
    <section className="flex flex-col gap-2">
      <h2 className={cx(overline, "px-1")}>Docker</h2>
      <Panel flush>
        <ItemList>
          <Item title="Docker" subtitle={dockerLine(docker.data, list ?? [])} />
        </ItemList>
      </Panel>
    </section>
  )
}

/** A service's address and key set by Quai Home's environment are read-only here: where to change them. Its sites aren't. */
function EnvironmentNote({ list }: { list: ReadonlyArray<ServiceSetup> | null }) {
  if (list === null || !list.some((setup) => setup.source === "environment")) return null
  return (
    <p className="flex gap-2 text-caption text-muted">
      <Icon name="info" size={14} className="mt-0.5 shrink-0" />
      <span>
        <Told text="services.environment.note" parts={{ env: <Badge tone="info">Env</Badge> }} />
      </span>
    </p>
  )
}
