import { inLanguageDeep, say } from "@quai/api"
import { Effect } from "effect"
import type { AlertRecipient, Devices } from "../home/Devices.ts"
import type { Journal } from "../journal/Journal.ts"
import type { Apns, ApnsError, ApnsRequest } from "./Apns.ts"

/** A plain notification: an alert starting or over, something gone, today's releases. */
export interface Plain {
  readonly title: string
  readonly body?: string | undefined
  /** iOS groups the notifications of one thread: `diskLow`, `gone.plannedDeletion`. */
  readonly thread: string
  /** The screen the app opens when it's tapped: `fixes` (To fix), `upcoming`, `share` (a Share's page). None: the app as it was. */
  readonly open?: "fixes" | "upcoming" | "share" | undefined
  /** The Share whose page it opens, and where its link comes from: the page says it until it is read. */
  readonly share?: { readonly id: string; readonly source: string } | undefined
  /** Its buttons, by the category the app declares (`fix.plannedDeletion`: Keep, Let it go). */
  readonly category?: string | undefined
  /** The fix its buttons act on. */
  readonly fix?: string | undefined
}

/** The APNs request of a plain notification to one recipient, written in that iPhone's language. */
const plainRequest = (recipient: AlertRecipient, written: Plain): ApnsRequest => {
  const notification = inLanguageDeep(written, recipient.language)
  return {
    pushType: "alert",
    environment: recipient.apnsEnvironment,
    deviceToken: recipient.token,
    priority: 10,
    body: {
      aps: {
        alert: notification.body === undefined
          ? { title: notification.title }
          : { title: notification.title, body: notification.body },
        sound: "default",
        "thread-id": notification.thread,
        ...(notification.category === undefined ? {} : { category: notification.category })
      },
      ...(notification.open === undefined ? {} : { open: notification.open }),
      ...(notification.fix === undefined ? {} : { fix: notification.fix }),
      ...(notification.share === undefined ? {} : { share: notification.share.id, source: notification.share.source })
    }
  }
}

interface PlainServices {
  readonly apns: Apns["Service"]
  readonly devices: Devices["Service"]
  readonly journal: Journal["Service"]
}

/**
 * Who stopped a notification: Apple when it answered, else Quai Cloud (no APNs key, its rate limit,
 * Apple out of reach) or the link to it, which carry no status.
 */
const refuser = (error: ApnsError) => error.status === null ? "cloud" as const : "apple" as const

/** "Apple refused it: Unregistered", "Quai Cloud didn't send it: this Quai Cloud has no APNs key". */
export const refusalText = (error: ApnsError) =>
  refuser(error) === "cloud"
    ? say({
      en: `Quai Cloud didn't send it: ${error.reason}`,
      fr: `Quai Cloud ne l'a pas envoyée\u00a0: ${error.reason}`
    })
    : say({ en: `Apple refused it: ${error.reason}`, fr: `Apple l'a refusée\u00a0: ${error.reason}` })

/** The journal's line for a notification that didn't reach an iPhone, in the name of who stopped it. */
const refusedText = (name: string, error: ApnsError) =>
  refuser(error) === "cloud"
    ? say({
      en: `Quai Cloud didn't send the notification for ${name}: ${error.reason}`,
      fr: `Quai Cloud n'a pas envoyé la notification pour ${name}\u00a0: ${error.reason}`
    })
    : say({
      en: `Apple refused the notification for ${name}: ${error.reason}`,
      fr: `Apple a refusé la notification pour ${name}\u00a0: ${error.reason}`
    })

/** A refusal is a journal line, in the name of who refused, and a token Apple says is gone is forgotten. */
const refused = (services: PlainServices, recipient: AlertRecipient, error: ApnsError) =>
  Effect.andThen(
    services.journal.log({
      level: "error",
      source: refuser(error),
      kind: "push.refused",
      text: refusedText(recipient.name, error),
      deviceName: recipient.name
    }),
    error.tokenGone ? services.devices.dropToken(recipient.token).pipe(Effect.ignore) : Effect.void
  )

/**
 * Sends a plain notification (APNs `alert` push) to each recipient. Never fails: a refusal is a
 * journal line, and a token Apple says is gone is forgotten.
 */
export const sendPlain = (
  services: PlainServices,
  recipients: ReadonlyArray<AlertRecipient>,
  notification: Plain
): Effect.Effect<void> =>
  Effect.forEach(recipients, (recipient) =>
    services.apns.send(plainRequest(recipient, notification)).pipe(
      Effect.catchTag("ApnsError", (error: ApnsError) => refused(services, recipient, error))
    ), { discard: true })

/** The test notification: what an iPhone gets when its user checks that notifications reach it. */
export const testNotification: Plain = {
  title: say({ en: "Quai notifications work", fr: "Les notifications de Quai fonctionnent" }),
  body: say({
    en: "Alerts and what is gone will reach this iPhone.",
    fr: "Les alertes et ce qui est parti arriveront sur cet iPhone."
  }),
  thread: "test"
}

/**
 * Sends the test notification to one recipient, and fails with what APNs or Quai Cloud answered
 * (also a journal line), so the iPhone can say why.
 */
export const sendTest = (services: PlainServices, recipient: AlertRecipient): Effect.Effect<void, ApnsError> =>
  services.apns.send(plainRequest(recipient, testNotification)).pipe(
    Effect.tapError((error) => refused(services, recipient, error))
  )
