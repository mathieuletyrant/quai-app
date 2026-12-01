import { Option, Schema } from "effect"
import { accountOf, decodedAccount, ratioFrom, type TrackerAdapter } from "./TrackerAdapter.ts"

/** What C411 counted one way: `total`, the real transfer plus credits, is what its ratio is made of (the ratio its site shows: checked on a real account). */
const Counted = Schema.Struct({ total: Schema.Finite })

/** C411's `GET /api/user/profile` (scope `profile:read`): bytes counted, no ratio of its own. */
const Profile = Schema.Struct({
  transfer: Schema.Struct({ uploaded: Counted, downloaded: Counted }),
  /** Whether C411 counts nothing downloaded now, the whole site or the account (`sources` says which). */
  freeleech: Schema.optionalKey(Schema.Struct({ active: Schema.Boolean }))
})

export const c411: TrackerAdapter = {
  id: "c411",
  name: "C411",
  origin: "https://c411.org",
  path: "/api/user/profile",
  definitions: ["c411"],
  keyHint: "C411, Profile → Integrations: a key with profile:read. Not the key Prowlarr searches with.",
  account: decodedAccount(Profile, ({ freeleech, transfer }) => {
    const uploaded = transfer.uploaded.total
    const downloaded = transfer.downloaded.total
    const account = accountOf(ratioFrom(uploaded, downloaded), uploaded, downloaded)
    return freeleech === undefined
      ? account
      : Option.map(account, (counted) => ({ ...counted, freeleech: freeleech.active }))
  })
}
