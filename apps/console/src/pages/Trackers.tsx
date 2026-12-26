import type { TrackerCheck, TrackerSetup, TrackerSetups } from "@quai/api"
import { type FormEvent, useState } from "react"
import { callHome } from "../client.ts"
import { useLoad } from "../load.ts"
import { language, tell } from "../text.ts"
import {
  Async,
  Badge,
  Button,
  Callout,
  EmptyState,
  ErrorCallout,
  errorText,
  Field,
  Icon,
  Input,
  Item,
  ItemList,
  PageBar,
  PageBody,
  Panel,
  SkeletonList
} from "../ui"
import { keyPlaceholder, trackerActionLabel, trackersSubtitle, trackerState, trackerSubtitle } from "./trackers.ts"

/** Where the tracker's ratio stands, as a pill: the whole message on hover. */
function TrackerStatus(
  { setup, check, failure }: { setup: TrackerSetup; check: TrackerCheck | null; failure: unknown }
) {
  const state = trackerState(setup, check, failure === null ? null : errorText(failure))
  return (
    <span title={state.hint}>
      <Badge tone={state.tone} dot={setup.followed}>{state.label}</Badge>
    </span>
  )
}

/** Asks to stop following, then forgets the key. */
const stopFollowing = (setup: TrackerSetup, tracker: string) =>
  window.confirm(
      tell({
        en: `Stop following ${setup.name}? Quai Home forgets its key and stops reading its ratio.`,
        fr: `Ne plus suivre ${setup.name}\u00a0? Quai Home oublie sa clé et ne lit plus son ratio.`
      })
    )
    ? callHome((api) => api.trackers.remove({ params: { tracker } })).then(() => true)
    : Promise.resolve(false)

/** The account's key: saved, then checked; never shown back. */
function TrackerForm({ setup, tracker, onSaved, onRemoved }: {
  setup: TrackerSetup
  tracker: string
  onSaved: (check: TrackerCheck) => void
  onRemoved: () => void
}) {
  const [secret, setSecret] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      onSaved(await callHome((api) => api.trackers.save({ params: { tracker }, payload: { secret } })))
    } catch (failure) {
      setError(failure)
    } finally {
      setSaving(false)
    }
  }
  const remove = () => {
    setError(null)
    void stopFollowing(setup, tracker).then((removed) => removed && onRemoved(), setError)
  }

  return (
    <form onSubmit={save} className="flex max-w-2xl flex-col gap-4">
      <ErrorCallout error={error} />
      <Field label={tell({ en: "Account key", fr: "Clé du compte" })} hint={setup.keyHint}>
        <Input
          type="password"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          placeholder={keyPlaceholder(setup)}
          required
          autoComplete="new-password"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving
            ? tell({ en: "Checking…", fr: "Vérification…" })
            : tell({ en: "Save the key", fr: "Enregistrer la clé" })}
        </Button>
        {setup.followed && (
          <Button type="button" variant="danger" icon="trash" className="ml-auto" onClick={remove}>
            {tell({ en: "Stop following", fr: "Ne plus suivre" })}
          </Button>
        )}
      </div>
    </form>
  )
}

/** Opens and closes the row's form. */
function TrackerAction({ setup, open, onToggle }: { setup: TrackerSetup; open: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-expanded={open} onClick={onToggle}>
      {trackerActionLabel(setup, open)}
      <Icon
        name="chevronDown"
        size={14}
        className={open ? "rotate-180 transition-transform" : "transition-transform"}
      />
    </Button>
  )
}

/** A tracker Quai can read: its ratio when followed, and the form for its key when open. */
function TrackerRow(
  { setup, tracker, onChanged }: { setup: TrackerSetup; tracker: string; onChanged: () => void }
) {
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState<TrackerCheck | null>(null)
  const checked = useLoad(
    () => setup.followed ? callHome((api) => api.trackers.check({ params: { tracker } })) : Promise.resolve(null),
    [setup.followed, tracker]
  )
  const saved = (check: TrackerCheck) => {
    setFresh(check)
    setOpen(false)
    onChanged()
  }
  const removed = () => {
    setFresh(null)
    setOpen(false)
    onChanged()
  }

  return (
    <Item
      title={setup.name}
      subtitle={trackerSubtitle(setup)}
      state={<TrackerStatus setup={setup} check={fresh ?? checked.data} failure={checked.error} />}
      action={<TrackerAction setup={setup} open={open} onToggle={() => setOpen(!open)} />}
      open={open}
    >
      {open && <TrackerForm setup={setup} tracker={tracker} onSaved={saved} onRemoved={removed} />}
    </Item>
  )
}

/** A private indexer Quai can't read the ratio of yet: listed, greyed, nothing to do. */
function UnsupportedRow({ setup }: { setup: TrackerSetup }) {
  return (
    <Item
      title={<span className="text-muted">{setup.name}</span>}
      subtitle={trackerSubtitle(setup)}
      state={<Badge>{tell({ en: "Not supported", fr: "Non pris en charge" })}</Badge>}
    />
  )
}

function TrackerEntry({ setup, onChanged }: { setup: TrackerSetup; onChanged: () => void }) {
  if (setup.tracker === undefined) return <UnsupportedRow setup={setup} />
  return <TrackerRow setup={setup} tracker={setup.tracker} onChanged={onChanged} />
}

/** The trackers come from Prowlarr's private indexers: without Prowlarr, where to set it. */
function NoProwlarr() {
  return (
    <Panel flush>
      <EmptyState icon="server" title={tell({ en: "Prowlarr isn't set", fr: "Prowlarr n'est pas défini" })}>
        {language() === "fr"
          ? (
            <>
              Les trackers sont les indexeurs privés de Prowlarr. Définissez d'abord Prowlarr sur la page{" "}
              <a href="#services" className="font-semibold text-accent hover:underline">Services</a>.
            </>
          )
          : (
            <>
              The trackers are Prowlarr's private indexers. Set Prowlarr on the{" "}
              <a href="#services" className="font-semibold text-accent hover:underline">Services</a> page first.
            </>
          )}
      </EmptyState>
    </Panel>
  )
}

/** Prowlarr is set but has no private indexer. */
function NoTracker() {
  return (
    <EmptyState
      icon="ratio"
      title={tell({ en: "No private tracker in Prowlarr", fr: "Aucun tracker privé dans Prowlarr" })}
    >
      {tell({
        en: "Add a private tracker to Prowlarr as an indexer: it shows here.",
        fr: "Ajoutez un tracker privé à Prowlarr comme indexeur\u00a0: il apparaît ici."
      })}
    </EmptyState>
  )
}

/** Prowlarr gone with trackers still followed: they stay listed, to stop following them. */
function ProwlarrMissingCallout() {
  return (
    <Callout tone="warn" icon="alert" title={tell({ en: "Prowlarr isn't set", fr: "Prowlarr n'est pas défini" })}>
      {language() === "fr"
        ? (
          <>
            Les autres trackers viennent des indexeurs privés de Prowlarr{"\u00a0"}: définissez Prowlarr sur la page
            {" "}
            <a href="#services" className="font-semibold text-accent hover:underline">Services</a>.
          </>
        )
        : (
          <>
            The other trackers come from Prowlarr's private indexers: set Prowlarr on the{" "}
            <a href="#services" className="font-semibold text-accent hover:underline">Services</a> page.
          </>
        )}
    </Callout>
  )
}

/** Prowlarr's indexers couldn't be read: why. */
function UnreadCallout({ unread }: { unread: string | undefined }) {
  if (unread === undefined) return null
  return (
    <Callout
      tone="warn"
      icon="alert"
      title={tell({
        en: "Prowlarr's indexers couldn't be read",
        fr: "Les indexeurs de Prowlarr n'ont pas pu être lus"
      })}
    >
      {unread} {tell({ en: "The trackers followed are still listed.", fr: "Les trackers suivis restent listés." })}
    </Callout>
  )
}

function TrackerItems({ setups, onChanged }: { setups: TrackerSetups; onChanged: () => void }) {
  if (setups.trackers.length === 0) return <NoTracker />
  return (
    <ItemList>
      {setups.trackers.map((setup) => (
        <TrackerEntry key={setup.tracker ?? setup.name} setup={setup} onChanged={onChanged} />
      ))}
    </ItemList>
  )
}

function TrackerList({ setups, onChanged }: { setups: TrackerSetups; onChanged: () => void }) {
  // A tracker still followed without Prowlarr stays listed: it can be stopped.
  if (!setups.prowlarr && setups.trackers.length === 0) return <NoProwlarr />
  return (
    <>
      {!setups.prowlarr && <ProwlarrMissingCallout />}
      <UnreadCallout unread={setups.unread} />
      <Panel flush>
        <TrackerItems setups={setups} onChanged={onChanged} />
      </Panel>
      <KeyNote />
    </>
  )
}

/** Where the keys come from, and where they stay. */
function KeyNote() {
  return (
    <p className="flex gap-2 text-caption text-muted">
      <Icon name="info" size={14} className="mt-0.5 shrink-0" />
      <span>
        {tell({
          en:
            "The trackers are Prowlarr's private indexers, enabled or not. Each needs a key of your account on the tracker, with the right to read your profile: it stays on Quai Home and never reaches Quai Cloud.",
          fr:
            "Les trackers sont les indexeurs privés de Prowlarr, activés ou non. Chacun a besoin d'une clé de votre compte sur le tracker, avec le droit de lire votre profil\u00a0: elle reste sur Quai Home et n'atteint jamais Quai Cloud."
        })}
      </span>
    </p>
  )
}

export function TrackersPage() {
  const trackers = useLoad(() => callHome((api) => api.trackers.list()), [])
  return (
    <>
      <PageBar title={tell({ en: "Trackers", fr: "Trackers" })} subtitle={trackersSubtitle(trackers.data)} />
      <PageBody>
        <ErrorCallout error={trackers.error} unlessOffline />
        <Async
          state={trackers}
          loading={
            <Panel flush>
              <SkeletonList count={3} />
            </Panel>
          }
        >
          {(setups) => <TrackerList setups={setups} onChanged={trackers.refresh} />}
        </Async>
      </PageBody>
    </>
  )
}
