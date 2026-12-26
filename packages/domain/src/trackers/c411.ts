import { say } from "@quai/api"
import { Option, Schema } from "effect"
import { accountOf, bonusPointsAndSeedingOf, decodedAccount, ratioFrom, type TrackerAdapter } from "./TrackerAdapter.ts"

/** What C411 counted one way: `total`, the real transfer plus credits, is what its ratio is made of (the ratio its site shows: checked on a real account). */
const Counted = Schema.Struct({ total: Schema.Finite })

/** C411's `GET /api/user/profile` (scope `profile:read`): bytes counted, no ratio of its own. */
const Profile = Schema.Struct({
  transfer: Schema.Struct({ uploaded: Counted, downloaded: Counted }),
  /** Whether C411 counts nothing downloaded now, the whole site or the account (`sources` says which). */
  freeleech: Schema.optionalKey(Schema.Struct({ active: Schema.Boolean })),
  /** Its zen: C411's bonus points (GLOSSARY), spent on upload credit among others. */
  zen: Schema.optionalKey(Schema.Struct({ balance: Schema.optionalKey(Schema.Unknown) }))
})

export const c411: TrackerAdapter = {
  id: "c411",
  name: "C411",
  origin: "https://c411.org",
  path: "/api/user/profile",
  definitions: ["c411"],
  keyHint: say({
    en: "C411, Profile → Integrations: a key with profile:read. Not the key Prowlarr searches with.",
    fr: "C411, Profil → Intégrations\u00a0: une clé avec profile:read. Pas la clé avec laquelle Prowlarr recherche."
  }),
  account: decodedAccount(Profile, ({ freeleech, transfer, zen }) => {
    const uploaded = transfer.uploaded.total
    const downloaded = transfer.downloaded.total
    return Option.map(accountOf(ratioFrom(uploaded, downloaded), uploaded, downloaded), (counted) => ({
      ...counted,
      ...(freeleech === undefined ? {} : { freeleech: freeleech.active }),
      ...bonusPointsAndSeedingOf({ bonusPoints: zen?.balance })
    }))
  })
}
