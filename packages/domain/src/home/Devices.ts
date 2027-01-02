import {
  type AlertKind,
  alertKinds,
  type ApnsEnvironment,
  ApnsEnvironment as ApnsEnvironmentSchema,
  defaultNotifiedFixKinds,
  type DeviceId,
  type DevicePreferences,
  DevicePreferences as DevicePreferencesSchema,
  type FixKind,
  fixKinds,
  type FollowedViewers,
  type GoneKind,
  goneKinds,
  type HomeOffline,
  isAlertKind,
  type Language,
  languageOf
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { notifiedByPerIphoneSettings } from "../alerts/Decision.ts"
import { isTimeZone } from "./Day.ts"
import * as DeviceToken from "./DeviceToken.ts"
import { HomeDocuments, toOffline } from "./HomeLink.ts"

export const Timing = {
  /**
   * A Live Activity Apple took this long ago may not be on the iPhone's screen yet: missing from
   * what the iPhone reports shown, it isn't taken for swiped away.
   */
  channelSettleMs: 60_000,
  /** A pairing code (the console's QR code) is valid this long, and only once. */
  pairingCodeMs: 10 * 60_000,
  /** `lastSeenAt` is written back at most this often: not one home write per request. */
  lastSeenMs: 60_000
} as const

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")

/** 8 characters, no look-alikes (0/O, 1/I/L), easy to type when the camera can't scan. */
const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
const newCode = () => Array.from(randomBytes(8), (byte) => codeAlphabet[byte % codeAlphabet.length]).join("")

export interface Device {
  readonly id: DeviceId
  readonly name: string
  readonly apnsEnvironment: ApnsEnvironment
  readonly pushToStartToken: string | null
  readonly pairedAt: number
  readonly lastSeenAt: number | null
  readonly timeZone: string | null
  /** Its device key's public half: this iPhone signs its requests. Null: paired without one, its token alone. */
  readonly deviceKey: string | null
  /** Quai Home holds its token for notifications. */
  readonly canNotify: boolean
}

/** One iPhone as the notifier sees it for one activity. */
export interface PushTarget {
  readonly deviceId: DeviceId
  /** As its owner named it: for the journal. */
  readonly name: string
  readonly apnsEnvironment: ApnsEnvironment
  readonly pushToStartToken: string | null
  /** The channel this activity's Live Activity started on, on this iPhone: none, it isn't on screen. */
  readonly channel: string | null
  /** Its APNs token for notifications, once its user allowed them. */
  readonly notificationToken: string | null
  /** The language its pushes are written in. */
  readonly language: Language
  /** A Focus with Quai's filter is on: no new download Live Activity, a notification once ready. */
  readonly quiet: boolean
  /** Where the activity was when this iPhone's user swiped it away, if they did. */
  readonly dismissed: Dismissed | null
}

/** An activity as it was when it was swiped away: a change from this shows it again. */
export interface Dismissed {
  readonly stepIndex: number
  readonly paused: boolean | null
}

export const defaultPreferences: DevicePreferences = {}

/** A channel one Live Activity started on, on one iPhone, as the iPhone's document keeps it. */
export interface OpenedChannel {
  readonly deviceId: DeviceId
  readonly apnsEnvironment: ApnsEnvironment
  readonly channelId: string
  readonly activityKey: string
  readonly openedAt: number
  /** Its Live Activity is over (ended, or swiped away): the channel is closed from then on. */
  readonly closesAt: number | null
}

/** Where a push for one activity goes: one row per iPhone that can receive it. */
export interface Recipient {
  readonly deviceId: DeviceId
  readonly apnsEnvironment: ApnsEnvironment
  readonly token: string
  /** The language its pushes are written in. */
  readonly language: Language
}

/** Where an alert's notification goes: one row per iPhone. */
export interface AlertRecipient extends Recipient {
  /** As its owner named it: for the journal. */
  readonly name: string
}

/** An iPhone notified of today's releases, and the time of day it chose ("09:00"). */
export interface TodaysReleasesRecipient extends AlertRecipient {
  readonly at: string
}

/** `devices/<id>`: one paired iPhone. Its bearer token is kept as a SHA-256 hash only. */
export const DeviceDocument = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  tokenHash: Schema.String,
  apnsEnvironment: ApnsEnvironmentSchema,
  pushToStartToken: Schema.NullOr(Schema.String),
  pairedAt: Schema.Number,
  lastSeenAt: Schema.NullOr(Schema.Number),
  preferences: DevicePreferencesSchema,
  /** IANA, as the iPhone reported it; absent on iPhones paired before. */
  timeZone: Schema.optional(Schema.String),
  /** The language the app is shown in there ("fr"), as the iPhone reported it; absent until it does: English. */
  language: Schema.optional(Schema.String),
  /**
   * Channel id → the activity whose Live Activity started on it here. At most one open (no
   * `closesAt`) per activity. Absent on iPhones paired before channels.
   */
  channels: Schema.optional(Schema.Record(
    Schema.String,
    Schema.Struct({
      activityKey: Schema.String,
      openedAt: Schema.Number,
      closesAt: Schema.optional(Schema.Number)
    })
  )),
  /** The APNs token for notifications (alerts); absent until the user allows them. */
  notificationToken: Schema.optional(Schema.String),
  /** The device key's public half (Ed25519, raw, base64); absent on iPhones paired without one. */
  deviceKey: Schema.optional(Schema.String),
  /** Quiet, as its Focus filter last said; absent: not quiet. */
  quiet: Schema.optional(Schema.Boolean),
  /** Activity key → where it was when swiped away. */
  dismissed: Schema.Record(
    Schema.String,
    Schema.Struct({ stepIndex: Schema.Number, paused: Schema.NullOr(Schema.Boolean) })
  )
})
export type DeviceDocument = typeof DeviceDocument.Type

/** One iPhone as a notification's recipient, once it allowed notifications. */
const recipientOf = (device: DeviceDocument): Option.Option<AlertRecipient> =>
  device.notificationToken === undefined
    ? Option.none()
    : Option.some({
      deviceId: device.id as DeviceId,
      name: device.name,
      apnsEnvironment: device.apnsEnvironment,
      token: device.notificationToken,
      language: languageOf(device.language)
    })

/**
 * The kinds of alert one iPhone is notified of: its choice; before it made one, each kind it had on
 * while alerts were per iPhone, else every kind but those it muted.
 */
export const notifiedAlertKinds = (preferences: DevicePreferences): ReadonlyArray<AlertKind> => {
  if (preferences.notifiedAlerts !== undefined) return preferences.notifiedAlerts
  const perIphoneSettings = preferences.alerts
  if (perIphoneSettings !== undefined) return notifiedByPerIphoneSettings(perIphoneSettings)
  const mutedKinds = new Set((preferences.mutedAlerts ?? []).filter(isAlertKind))
  return alertKinds.filter((kind) => !mutedKinds.has(kind))
}

/** The fixes an iPhone wants notified when a new one appears: its choice, else the defaults. */
export const notifiedFixKinds = (preferences: DevicePreferences): ReadonlyArray<FixKind> =>
  preferences.fixes ?? defaultNotifiedFixKinds

/** The iPhones that allowed notifications and want this one, as the pushes and the journal name them. */
const recipientsWanting = (
  devices: ReadonlyArray<DeviceDocument>,
  wants: (device: DeviceDocument) => boolean
): ReadonlyArray<AlertRecipient> =>
  devices.flatMap((device) => wants(device) ? Option.toArray(recipientOf(device)) : [])

/** `pairing/<SHA-256 of the code>`: a code not used yet. Spending it deletes it. */
export const PairingDocument = Schema.Struct({ expiresAt: Schema.Number })

export const deviceKey = (id: string) => `devices/${id}`
/** A code as typed: spaces around it and lowercase letters are forgiven. */
const normalizedCode = (code: string) => code.trim().toUpperCase()
export const pairingKey = (code: string) => `pairing/${sha256(code)}`
/** The SHA-256 of a pairing code as typed: what names it outside its home (its document's key, the Cloud's memory). */
export const pairingHash = (code: string) => sha256(normalizedCode(code))

const decodeDeviceDocument = Schema.decodeUnknownOption(DeviceDocument)

type ChannelEntry = NonNullable<DeviceDocument["channels"]>[string]

/** The channel of this activity on this iPhone that is still open. */
const openChannelOf = (device: DeviceDocument, activityKey: string): string | null =>
  Object.entries(device.channels ?? {}).find(([, entry]) =>
    entry.activityKey === activityKey && entry.closesAt === undefined
  )?.[0] ?? null

/** Each open channel `isToClose` picks gets its `closesAt`. */
const withChannelsClosed = (
  device: DeviceDocument,
  isToClose: (entry: ChannelEntry) => boolean,
  at: number
): DeviceDocument => {
  const channels = device.channels ?? {}
  const closedChannels = Object.entries(channels).filter(([, entry]) =>
    entry.closesAt === undefined && isToClose(entry)
  )
  if (closedChannels.length === 0) return device
  return {
    ...device,
    channels: {
      ...channels,
      ...Object.fromEntries(closedChannels.map(([id, entry]) => [id, { ...entry, closesAt: at }]))
    }
  }
}

const decodePairing = Schema.decodeUnknownOption(PairingDocument)

const toDevice = (device: DeviceDocument): Device => ({
  id: device.id as DeviceId,
  name: device.name,
  apnsEnvironment: device.apnsEnvironment,
  pushToStartToken: device.pushToStartToken,
  pairedAt: device.pairedAt,
  lastSeenAt: device.lastSeenAt,
  timeZone: device.timeZone ?? null,
  deviceKey: device.deviceKey ?? null,
  canNotify: device.notificationToken !== undefined
})

/** Quiet as an update turned it, on or off; none when the update left it as it was. */
export type QuietTurned = Option.Option<boolean>

/** Whether reporting `reported` turns an iPhone that was `wasQuiet` on or off. */
export const quietTurned = (wasQuiet: boolean, reported: boolean | undefined): QuietTurned =>
  reported === undefined || reported === wasQuiet ? Option.none() : Option.some(reported)

export class Devices extends Context.Service<Devices, {
  readonly createPairingCode: Effect.Effect<{ readonly code: string; readonly expiresAt: number }, HomeOffline>
  /** Spends a pairing code; `None` when it is unknown, used or expired. */
  readonly pair: (input: {
    readonly code: string
    readonly name: string
    readonly apnsEnvironment: ApnsEnvironment
    readonly pushToStartToken?: string | undefined
    readonly timeZone?: string | undefined
    readonly language?: string | undefined
    readonly notificationToken?: string | undefined
    readonly deviceKey?: string | undefined
  }) => Effect.Effect<Option.Option<{ readonly deviceId: DeviceId; readonly token: string }>, HomeOffline>
  readonly authenticate: (token: string) => Effect.Effect<Option.Option<Device>, HomeOffline>
  /** Whether an iPhone of this home holds this token, without counting it as seen. False while offline. */
  readonly holdsToken: (token: string) => Effect.Effect<boolean>
  /** Whether this pairing code, unused and unexpired, is one of this home's. False while offline. */
  readonly holdsPairingCode: (code: string) => Effect.Effect<boolean>
  readonly update: (
    id: DeviceId,
    patch: {
      readonly name?: string | undefined
      readonly pushToStartToken?: string | undefined
      readonly timeZone?: string | undefined
      readonly language?: string | undefined
      readonly notificationToken?: string | undefined
      readonly quiet?: boolean | undefined
    }
  ) => Effect.Effect<QuietTurned, HomeOffline>
  /** The time zone of the most recently seen iPhone that reported a valid one. */
  readonly timeZone: Effect.Effect<Option.Option<string>, HomeOffline>
  /** A Live Activity started on this channel on this iPhone. */
  readonly openedChannel: (id: DeviceId, activityKey: string, channelId: string) => Effect.Effect<void, HomeOffline>
  /** This activity's Live Activity is over on this iPhone at `at`: its open channel closes then. */
  readonly closeChannel: (id: DeviceId, activityKey: string, at: number) => Effect.Effect<void, HomeOffline>
  /** Every channel the iPhones keep, open or closing. */
  readonly channels: Effect.Effect<ReadonlyArray<OpenedChannel>, HomeOffline>
  /** Closed with APNs, or gone there: forget it. */
  readonly forgetChannel: (channelId: string) => Effect.Effect<void, HomeOffline>
  readonly list: Effect.Effect<ReadonlyArray<Device>, HomeOffline>
  readonly remove: (id: DeviceId) => Effect.Effect<boolean, HomeOffline>
  /** iPhones that can be woken with push-to-start. */
  readonly startRecipients: Effect.Effect<ReadonlyArray<Recipient>, HomeOffline>
  readonly preferences: (id: DeviceId) => Effect.Effect<DevicePreferences, HomeOffline>
  readonly setPreferences: (
    id: DeviceId,
    preferences: DevicePreferences
  ) => Effect.Effect<DevicePreferences, HomeOffline>
  /** Temporary (docs/temporary-code.md): the viewers an app from before chose for its whole iPhone, by iPhone; none for one that chose nothing. */
  readonly viewers: Effect.Effect<ReadonlyMap<string, FollowedViewers>, HomeOffline>
  /** Every iPhone, with its token and channel for this activity (the notifier keeps the one whose flow it is). */
  readonly targets: (activityKey: string) => Effect.Effect<ReadonlyArray<PushTarget>, HomeOffline>
  /**
   * The iPhone reports the activities still on its screen: the others were swiped away, so their
   * channels close and `stateOf` records where they were. One that started under
   * `Timing.channelSettleMs` ago may not be on screen yet: it stays.
   */
  readonly reconcile: (
    id: DeviceId,
    shownKeys: ReadonlyArray<string>,
    stateOf: (key: string) => Dismissed | null
  ) => Effect.Effect<void, HomeOffline>
  /** The activity is on this iPhone again. */
  readonly clearDismissed: (id: DeviceId, activityKey: string) => Effect.Effect<void, HomeOffline>
  /** APNs said this token is dead: forget it. */
  readonly dropToken: (token: string) => Effect.Effect<void, HomeOffline>
  /** The iPhones notified of an alert of this kind: notifications allowed, the kind wanted. */
  readonly alertRecipients: (kind: AlertKind) => Effect.Effect<ReadonlyArray<AlertRecipient>, HomeOffline>
  /** The iPhones that get this kind once gone: notifications allowed, the kind turned on. */
  readonly goneRecipients: (kind: GoneKind) => Effect.Effect<ReadonlyArray<AlertRecipient>, HomeOffline>
  /** This iPhone as a notification's recipient; none until Quai Home holds its notification token. */
  readonly notificationRecipient: (id: DeviceId) => Effect.Effect<Option.Option<AlertRecipient>, HomeOffline>
  /** The kinds of gone at least one iPhone turned on: what is worth watching. */
  readonly goneWanted: Effect.Effect<ReadonlyArray<GoneKind>, HomeOffline>
  /** The iPhones notified of today's releases: notifications allowed, a time chosen. */
  readonly todaysReleasesRecipients: Effect.Effect<ReadonlyArray<TodaysReleasesRecipient>, HomeOffline>
  /** The iPhones notified when a tracker's freeleech starts: notifications allowed, not turned off. */
  readonly freeleechRecipients: Effect.Effect<ReadonlyArray<AlertRecipient>, HomeOffline>
  /** The iPhones notified of a new fix of this kind: notifications allowed, the kind wanted. */
  readonly fixRecipients: (kind: FixKind) => Effect.Effect<ReadonlyArray<AlertRecipient>, HomeOffline>
  /** The kinds of fix at least one iPhone that can be notified wants: what is worth working out. */
  readonly fixesWanted: Effect.Effect<ReadonlyArray<FixKind>, HomeOffline>
}>()("quai/Devices") {
  /** The paired iPhones, as home documents. */
  static readonly layer = Layer.effect(
    Devices,
    Effect.gen(function*() {
      const store = yield* HomeDocuments
      // Changes read, then write, a document: one at a time, so two can't spend one code.
      const lock = yield* Semaphore.make(1)
      const exclusive = <A, E>(effect: Effect.Effect<A, E>) => Semaphore.withPermits(lock, 1)(effect)

      const allDevices = store.list("devices/").pipe(
        Effect.map((docs) => docs.flatMap((document) => Option.toArray(decodeDeviceDocument(document.value)))),
        Effect.mapError(toOffline)
      )
      const storedDevice = (id: DeviceId) =>
        store.get(deviceKey(id)).pipe(Effect.map(Option.flatMap(decodeDeviceDocument)), Effect.mapError(toOffline))
      const saveDevice = (device: DeviceDocument) => Effect.mapError(store.put(deviceKey(device.id), device), toOffline)
      /** Applies `update` to one iPhone; nothing when it isn't paired (anymore). */
      const changeDevice = (id: DeviceId, update: (device: DeviceDocument) => DeviceDocument) =>
        exclusive(Effect.gen(function*() {
          const device = yield* storedDevice(id)
          if (Option.isNone(device)) return
          const changedDevice = update(device.value)
          if (changedDevice !== device.value) yield* saveDevice(changedDevice)
        }))
      const recipientsWithToken = (tokenOf: (device: DeviceDocument) => string | null | undefined) =>
        Effect.map(allDevices, (devices) =>
          devices.flatMap((device): ReadonlyArray<Recipient> => {
            const token = tokenOf(device)
            return token === null || token === undefined
              ? []
              : [{
                deviceId: device.id as DeviceId,
                apnsEnvironment: device.apnsEnvironment,
                token,
                language: languageOf(device.language)
              }]
          }))
      const withoutKey = <V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> => {
        const { [key]: _, ...otherEntries } = record
        return otherEntries
      }

      return {
        createPairingCode: exclusive(Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const code = newCode()
          const expiresAt = now + Timing.pairingCodeMs
          for (const doc of yield* Effect.mapError(store.list("pairing/"), toOffline)) {
            const pairing = decodePairing(doc.value)
            if (Option.isNone(pairing) || pairing.value.expiresAt < now) {
              yield* Effect.mapError(store.delete(doc.key), toOffline)
            }
          }
          yield* Effect.mapError(store.put(pairingKey(code), { expiresAt }), toOffline)
          return { code, expiresAt }
        })),

        pair: (input) =>
          exclusive(Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            const key = pairingKey(normalizedCode(input.code))
            const pairing = Option.flatMap(yield* Effect.mapError(store.get(key), toOffline), decodePairing)
            if (Option.isNone(pairing)) return Option.none()
            yield* Effect.mapError(store.delete(key), toOffline)
            if (pairing.value.expiresAt < now) return Option.none()
            const deviceId = randomUUID() as DeviceId
            const token = DeviceToken.make(store.homeId)
            yield* saveDevice({
              id: deviceId,
              name: input.name,
              tokenHash: sha256(token),
              apnsEnvironment: input.apnsEnvironment,
              pushToStartToken: input.pushToStartToken ?? null,
              pairedAt: now,
              lastSeenAt: now,
              preferences: defaultPreferences,
              ...(input.timeZone !== undefined && isTimeZone(input.timeZone) ? { timeZone: input.timeZone } : {}),
              ...(input.language === undefined ? {} : { language: languageOf(input.language) }),
              ...(input.notificationToken === undefined ? {} : { notificationToken: input.notificationToken }),
              ...(input.deviceKey === undefined ? {} : { deviceKey: input.deviceKey }),
              channels: {},
              dismissed: {}
            })
            return Option.some({ deviceId, token })
          })),

        authenticate: (token) =>
          Effect.gen(function*() {
            const hash = sha256(token)
            const device = (yield* allDevices).find((paired) => paired.tokenHash === hash)
            if (device === undefined) return Option.none()
            const now = yield* Clock.currentTimeMillis
            if (device.lastSeenAt === null || now - device.lastSeenAt >= Timing.lastSeenMs) {
              yield* changeDevice(device.id as DeviceId, (stored) => ({ ...stored, lastSeenAt: now }))
              return Option.some(toDevice({ ...device, lastSeenAt: now }))
            }
            return Option.some(toDevice(device))
          }),

        holdsToken: (token) =>
          Effect.map(allDevices, (devices) => devices.some((device) => device.tokenHash === sha256(token))).pipe(
            Effect.orElseSucceed(() => false)
          ),

        holdsPairingCode: (code) =>
          Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            const pairing = Option.flatMap(yield* store.get(pairingKey(normalizedCode(code))), decodePairing)
            return Option.isSome(pairing) && pairing.value.expiresAt >= now
          }).pipe(Effect.orElseSucceed(() => false)),

        update: (id, patch) =>
          Effect.gen(function*() {
            let turnedQuiet: QuietTurned = Option.none()
            yield* changeDevice(id, (device) => {
              turnedQuiet = quietTurned(device.quiet === true, patch.quiet)
              return {
                ...device,
                ...(patch.name === undefined ? {} : { name: patch.name }),
                ...(patch.pushToStartToken === undefined ? {} : { pushToStartToken: patch.pushToStartToken }),
                ...(patch.timeZone === undefined || !isTimeZone(patch.timeZone) ? {} : { timeZone: patch.timeZone }),
                ...(patch.language === undefined ? {} : { language: languageOf(patch.language) }),
                ...(patch.notificationToken === undefined ? {} : { notificationToken: patch.notificationToken }),
                ...(patch.quiet === undefined ? {} : { quiet: patch.quiet })
              }
            })
            return turnedQuiet
          }),

        timeZone: Effect.map(allDevices, (devices) =>
          Option.fromNullishOr(
            [...devices]
              .filter((device) => device.timeZone !== undefined && isTimeZone(device.timeZone))
              .sort((left, right) => (right.lastSeenAt ?? right.pairedAt) - (left.lastSeenAt ?? left.pairedAt))[0]
              ?.timeZone
          )),

        openedChannel: (id, activityKey, channelId) =>
          Effect.gen(function*() {
            const openedAt = yield* Clock.currentTimeMillis
            yield* changeDevice(id, (device) => {
              // One open channel per activity: one left open from before is over.
              const deviceWithChannelsClosed = withChannelsClosed(device, (entry) =>
                entry.activityKey === activityKey, openedAt)
              return {
                ...deviceWithChannelsClosed,
                channels: { ...deviceWithChannelsClosed.channels, [channelId]: { activityKey, openedAt } }
              }
            })
          }),

        closeChannel: (id, activityKey, at) =>
          changeDevice(id, (device) => withChannelsClosed(device, (entry) => entry.activityKey === activityKey, at)),

        channels: Effect.map(
          allDevices,
          (devices) =>
            devices.flatMap((device) =>
              Object.entries(device.channels ?? {}).map(([channelId, entry]): OpenedChannel => ({
                deviceId: device.id as DeviceId,
                apnsEnvironment: device.apnsEnvironment,
                channelId,
                activityKey: entry.activityKey,
                openedAt: entry.openedAt,
                closesAt: entry.closesAt ?? null
              }))
            )
        ),

        forgetChannel: (channelId) =>
          Effect.gen(function*() {
            for (const device of yield* allDevices) {
              if (device.channels?.[channelId] === undefined) continue
              yield* changeDevice(
                device.id as DeviceId,
                (stored) => ({ ...stored, channels: withoutKey(stored.channels ?? {}, channelId) })
              )
            }
          }),

        list: Effect.map(
          allDevices,
          (devices) => [...devices].sort((left, right) => left.pairedAt - right.pairedAt).map(toDevice)
        ),

        remove: (id) =>
          exclusive(Effect.gen(function*() {
            if (Option.isNone(yield* storedDevice(id))) return false
            yield* Effect.mapError(store.delete(deviceKey(id)), toOffline)
            return true
          })),

        startRecipients: recipientsWithToken((device) => device.pushToStartToken),

        preferences: (id) =>
          Effect.map(
            storedDevice(id),
            Option.match({ onNone: () => defaultPreferences, onSome: (device) => device.preferences })
          ),

        setPreferences: (id, preferences) =>
          Effect.as(changeDevice(id, (device) => ({ ...device, preferences })), preferences),

        viewers: Effect.map(allDevices, (devices) =>
          new Map(devices.flatMap((device) => {
            const chosenViewers = device.preferences.viewers
            return chosenViewers === undefined ? [] : [[device.id, chosenViewers] as const]
          }))),

        targets: (activityKey) =>
          Effect.map(allDevices, (devices) =>
            devices.map((device): PushTarget => ({
              deviceId: device.id as DeviceId,
              name: device.name,
              apnsEnvironment: device.apnsEnvironment,
              pushToStartToken: device.pushToStartToken,
              channel: openChannelOf(device, activityKey),
              notificationToken: device.notificationToken ?? null,
              language: languageOf(device.language),
              quiet: device.quiet === true,
              dismissed: device.dismissed[activityKey] ?? null
            }))),

        reconcile: (id, shownKeys, stateOf) =>
          Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            yield* changeDevice(id, (device) => {
              const shownActivityKeys = new Set(shownKeys)
              const goneActivityKeys = Object.values(device.channels ?? {}).filter((entry) =>
                entry.closesAt === undefined && !shownActivityKeys.has(entry.activityKey) &&
                now - entry.openedAt >= Timing.channelSettleMs
              ).map((entry) => entry.activityKey)
              if (goneActivityKeys.length === 0) return device
              const dismissed = { ...device.dismissed }
              for (const key of goneActivityKeys) {
                const state = stateOf(key)
                if (state !== null) dismissed[key] = state
              }
              const goneActivityKeySet = new Set(goneActivityKeys)
              return {
                ...withChannelsClosed(device, (entry) => goneActivityKeySet.has(entry.activityKey), now),
                dismissed
              }
            })
          }),

        clearDismissed: (id, activityKey) =>
          changeDevice(
            id,
            (device) =>
              device.dismissed[activityKey] === undefined
                ? device
                : { ...device, dismissed: withoutKey(device.dismissed, activityKey) }
          ),

        dropToken: (token) =>
          Effect.gen(function*() {
            for (const device of yield* allDevices) {
              const holdsToken = device.pushToStartToken === token || device.notificationToken === token
              if (!holdsToken) continue
              yield* changeDevice(device.id as DeviceId, (stored) => {
                const { notificationToken, ...deviceWithoutToken } = stored
                return {
                  ...deviceWithoutToken,
                  ...(notificationToken === undefined || notificationToken === token ? {} : { notificationToken }),
                  pushToStartToken: stored.pushToStartToken === token ? null : stored.pushToStartToken
                }
              })
            }
          }),

        alertRecipients: (kind) =>
          Effect.map(
            allDevices,
            (devices) => recipientsWanting(devices, (device) => notifiedAlertKinds(device.preferences).includes(kind))
          ),

        goneRecipients: (kind) =>
          Effect.map(
            allDevices,
            (devices) => recipientsWanting(devices, (device) => (device.preferences.gone ?? []).includes(kind))
          ),

        todaysReleasesRecipients: Effect.map(allDevices, (devices) =>
          devices.flatMap((device) => {
            const at = device.preferences.todaysReleasesAt
            return at === undefined
              ? []
              : Option.toArray(Option.map(recipientOf(device), (recipient) => ({ ...recipient, at })))
          })),

        notificationRecipient: (id) => Effect.map(storedDevice(id), Option.flatMap(recipientOf)),

        freeleechRecipients: Effect.map(
          allDevices,
          (devices) => recipientsWanting(devices, (device) => device.preferences.freeleech !== false)
        ),

        fixRecipients: (kind) =>
          Effect.map(
            allDevices,
            (devices) => recipientsWanting(devices, (device) => notifiedFixKinds(device.preferences).includes(kind))
          ),

        fixesWanted: Effect.map(
          allDevices,
          (devices) =>
            fixKinds.filter((kind) =>
              devices.some((device) =>
                device.notificationToken !== undefined && notifiedFixKinds(device.preferences).includes(kind)
              )
            )
        ),

        goneWanted: Effect.map(
          allDevices,
          (devices) =>
            goneKinds.filter((kind) =>
              devices.some((device) =>
                device.notificationToken !== undefined && (device.preferences.gone ?? []).includes(kind)
              )
            )
        )
      }
    })
  )
}
