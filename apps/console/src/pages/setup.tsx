import type { CloudLink } from "@quai/api"
import { useState } from "react"
import { call, callHome, useLink } from "../client.ts"
import { useLoad } from "../load.ts"
import { tell } from "../text.ts"
import { Button, Callout, Checklist, ChecklistItem, Mono } from "../ui"
import { Told } from "../ui"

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
    <Checklist title={tell("setup.title")}>
      <ChecklistItem
        index={1}
        done={done.services}
        title={tell("setup.services.title")}
        href="#services"
      >
        {tell("setup.services.body")}
      </ChecklistItem>
      <ChecklistItem
        index={2}
        done={done.iphones}
        title={tell("setup.iphones.title")}
        href="#iphones"
      >
        {tell("setup.iphones.body")}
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
      title={tell("setup.cloudChanged.title")}
      action={
        <Button variant="secondary" size="sm" disabled={saving} onClick={done}>
          {tell("setup.cloudChanged.done")}
        </Button>
      }
    >
      <Told
        text="setup.cloudChanged.body"
        parts={{
          previous: <Mono>{cloud.previousUrl}</Mono>,
          variable: (
            <span className="text-faint">
              <Told text="setup.cloudChanged.variable" />
            </span>
          )
        }}
      />
    </Callout>
  )
}
