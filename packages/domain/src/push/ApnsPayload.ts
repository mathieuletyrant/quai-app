import type { ActivityAttributes, ActivityContent } from "@quai/api"
import type { Delivery } from "../flows/Targeting.ts"

/** Must match the Swift type name of the attributes: iOS uses it to start the right activity. */
export const attributesType = "QuaiActivityAttributes"

const seconds = (ms: number) => Math.floor(ms / 1000)

const alertFor = (attributes: ActivityAttributes, content: ActivityContent) => ({
  title: attributes.title,
  body: attributes.steps[content.step]?.label ?? ""
})

/** A delivery ready to send: a start names the channel its Live Activity starts on. */
export type Sendable =
  | Exclude<Delivery, { _tag: "None" | "Start" }>
  | (Extract<Delivery, { _tag: "Start" }> & { readonly channel: string })

/**
 * The APNs body of a Live Activity push. Start goes to a push-to-start token and subscribes the
 * Live Activity to its channel; update and end are broadcast on that channel.
 * https://developer.apple.com/documentation/activitykit/starting-and-updating-live-activities-with-activitykit-push-notifications
 */
export const apnsBody = (delivery: Sendable, now: number): object => {
  const timestamp = seconds(now)
  switch (delivery._tag) {
    case "Start":
      return {
        aps: {
          timestamp,
          event: "start",
          "content-state": delivery.content,
          "attributes-type": attributesType,
          attributes: delivery.attributes,
          "input-push-channel": delivery.channel,
          alert: alertFor(delivery.attributes, delivery.content)
        }
      }
    case "Update":
      return { aps: { timestamp, event: "update", "content-state": delivery.content } }
    case "End":
      return {
        aps: {
          timestamp,
          event: "end",
          "content-state": delivery.content,
          "dismissal-date": seconds(delivery.dismissAt)
        }
      }
  }
}
