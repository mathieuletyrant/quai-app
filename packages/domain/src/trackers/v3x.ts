import { say } from "@quai/api"
import { Option, Schema } from "effect"
import {
  accountOf,
  bonusPointsAndSeedingOf,
  bytesOf,
  decodedAccount,
  ratioOf,
  type TrackerAdapter
} from "./TrackerAdapter.ts"

const Me = Schema.Struct({
  ratio: Schema.Unknown,
  uploaded: Schema.optionalKey(Schema.Unknown),
  downloaded: Schema.optionalKey(Schema.Unknown),
  /** The account's own freeleech, and the whole site's. */
  freeleech: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  globalFreeleech: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  /** The ratio the account must keep (`floor`), and where V3X starts warning (`warnAt`). */
  ratioFloor: Schema.optionalKey(Schema.NullOr(Schema.Struct({ warnAt: Schema.optionalKey(Schema.Finite) }))),
  /** GLOSSARY: Bonus points, what the account's seeds earn an hour, and how many it seeds. */
  bonusPoints: Schema.optionalKey(Schema.Unknown),
  pointsPerHour: Schema.optionalKey(Schema.Unknown),
  seeding: Schema.optionalKey(Schema.Unknown)
})

/** V3X's own warning level, when it says one. */
const warningOf = (me: typeof Me.Type): { readonly warning?: number } =>
  me.ratioFloor?.warnAt === undefined ? {} : { warning: me.ratioFloor.warnAt }

/** GLOSSARY: Freeleech: the account's or the site's; absent when V3X says neither. */
const freeleechOf = (me: typeof Me.Type): { readonly freeleech?: boolean } => {
  const said = [me.freeleech, me.globalFreeleech].filter((value) => typeof value === "boolean")
  return said.length === 0 ? {} : { freeleech: said.includes(true) }
}

/** V3X's `GET /api/me`: the account at the top, or under `data`; numbers or text, read either way. */
const Answer = Schema.Union([Me, Schema.Struct({ data: Me })])

export const v3x: TrackerAdapter = {
  id: "v3x",
  name: "V3X",
  origin: "https://api.v3x.club",
  path: "/api/me",
  definitions: ["v3x"],
  keyHint: say({
    en:
      "V3X, Settings → Integrations → limited API keys: a key with My profile (read). Not the key Prowlarr searches with.",
    fr:
      "V3X, Paramètres → Intégrations → clés d'API limitées\u00a0: une clé avec Mon profil (lecture). Pas la clé avec laquelle Prowlarr recherche."
  }),
  account: decodedAccount(Answer, (answer) => {
    const me = "data" in answer ? answer.data : answer
    return Option.map(
      accountOf(ratioOf(me.ratio), bytesOf(me.uploaded), bytesOf(me.downloaded)),
      (account) => ({
        ...account,
        ...freeleechOf(me),
        ...warningOf(me),
        ...bonusPointsAndSeedingOf({
          bonusPoints: me.bonusPoints,
          bonusPointsPerHour: me.pointsPerHour,
          seeding: me.seeding
        })
      })
    )
  })
}
