import { journalSourceNames, say } from "@quai/api"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import type { WebhookService } from "../home/HomeLink.ts"

/**
 * No webhook (GLOSSARY): Radarr or Sonarr with no webhook to Quai Home, said by Quai Home when it
 * sets them up. `missing`: why it isn't there, the alert's text; undefined: it is set up, or the
 * service isn't one of the home's, and the alert is over.
 */
export const noWebhookState = (service: WebhookService, missing: string | undefined): AlertState =>
  alertState(
    "noWebhook",
    service,
    missing === undefined ? [] : [{
      what: "missing",
      title: say({
        en: `${journalSourceNames[service]} has no webhook to Quai Home`,
        fr: `${journalSourceNames[service]} n'a pas de webhook vers Quai Home`
      }),
      detail: missing,
      over: say({
        en: `${journalSourceNames[service]}'s webhook to Quai Home is set up`,
        fr: `Le webhook de ${journalSourceNames[service]} vers Quai Home est en place`
      })
    }]
  )

/**
 * What Quai Home said of each service's webhook, kept while it runs: the services without one, and
 * their alerts, said again at each heartbeat so the kind turned back on finds them.
 */
export const makeWebhookSetups = () => {
  const missing = new Map<WebhookService, string>()
  return {
    /** Quai Home's word on one service: the state it makes. */
    heard: (service: WebhookService, why: string | undefined): AlertState => {
      if (why === undefined) missing.delete(service)
      else missing.set(service, why)
      return noWebhookState(service, why)
    },
    /** The services with no webhook to Quai Home now. */
    services: (): ReadonlyArray<WebhookService> => [...missing.keys()],
    /** Their alerts, as they stand. */
    states: (): ReadonlyArray<AlertState> => [...missing].map(([service, why]) => noWebhookState(service, why))
  }
}
