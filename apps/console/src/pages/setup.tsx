import type { CloudLink } from "@quai/api"
import { useState } from "react"
import { call, callHome, useLink } from "../client.ts"
import { useLoad } from "../load.ts"
import { language, tell } from "../text.ts"
import { Button, Callout, Checklist, ChecklistItem, Code, Mono } from "../ui"

/** Where Quai Home stands: its version and the Quai Cloud it links to. */
export const loadOverview = () => callHome((api) => api.home.overview())

/** Whether Quai Home reaches at least one service, and at least one iPhone is paired. */
const loadProgress = () =>
  Promise.all([
    callHome((api) => api.services.list()).then((list) => list.some((setup) => setup.source !== "none")),
    call((api) => api.console.devices()).then((devices) => devices.length > 0, () => false)
  ]).then(([services, iphones]) => ({ services, iphones }))

/** The two steps to a working Quai, until both are done. */
export function SetupChecklist() {
  const { epoch } = useLink()
  const progress = useLoad(loadProgress, [epoch])
  const done = progress.data
  if (done === null || (done.services && done.iphones)) return null
  return (
    <Checklist title={tell({ en: "Set up Quai", fr: "Configurer Quai" })}>
      <ChecklistItem
        index={1}
        done={done.services}
        title={tell({ en: "Set up the services", fr: "Configurer les services" })}
        href="#services"
      >
        {tell({
          en: "Where Quai Home reaches each service of your media stack, with its key.",
          fr: "Où Quai Home joint chaque service de votre stack multimédia, avec sa clé."
        })}
      </ChecklistItem>
      <ChecklistItem
        index={2}
        done={done.iphones}
        title={tell({ en: "Pair an iPhone", fr: "Associer un iPhone" })}
        href="#iphones"
      >
        {tell({
          en: "Scan a QR code with the Quai app: Live Activities and alerts start.",
          fr: "Scannez un QR code avec l'app Quai\u00a0: les activités en direct et les alertes démarrent."
        })}
      </ChecklistItem>
    </Checklist>
  )
}

/**
 * `QUAI_CLOUD_URL` names another Quai Cloud than the one the iPhones were paired with: they still
 * talk to the old one. Said until the iPhones are paired again.
 */
export function CloudChanged({ cloud, onDone }: { cloud: CloudLink; onDone: () => void }) {
  const [saving, setSaving] = useState(false)
  if (cloud.previousUrl === undefined) return null
  const done = () => {
    setSaving(true)
    void callHome((api) => api.home.acknowledgeCloud()).finally(() => {
      setSaving(false)
      onDone()
    })
  }
  return (
    <Callout
      tone="warn"
      icon="refresh"
      title={tell({
        en: "Quai Cloud changed: pair the iPhones again",
        fr: "Quai Cloud a changé\u00a0: associez de nouveau les iPhones"
      })}
      action={
        <Button variant="secondary" size="sm" disabled={saving} onClick={done}>
          {tell({ en: "They're paired again", fr: "Ils sont de nouveau associés" })}
        </Button>
      }
    >
      {language() === "fr"
        ? (
          <>
            Les iPhones étaient associés à{" "}
            <Mono>{cloud.previousUrl}</Mono>, et lui parlent encore. Retirez-les et associez-les de nouveau à ce Cloud.
            Les flux, les alertes et le journal sont conservés.{" "}
            <span className="text-faint">
              (<Code>QUAI_CLOUD_URL</Code> a changé.)
            </span>
          </>
        )
        : (
          <>
            The iPhones were paired with{" "}
            <Mono>{cloud.previousUrl}</Mono>, and still talk to it. Remove them and pair them again with this Cloud.
            Flows, alerts and the journal are kept.{" "}
            <span className="text-faint">
              (<Code>QUAI_CLOUD_URL</Code> changed.)
            </span>
          </>
        )}
    </Callout>
  )
}
