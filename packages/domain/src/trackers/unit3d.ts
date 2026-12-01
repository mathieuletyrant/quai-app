import { Schema } from "effect"
import { accountOf, bytesOf, decodedAccount, ratioOf, type TrackerAdapter } from "./TrackerAdapter.ts"

/**
 * UNIT3D's `GET /api/user` (`UserResource`, unwrapped; UNIT3D 8 and after): sizes as it writes them
 * ("297.27 GiB"), the ratio as text ("1.87"). Many private trackers run UNIT3D.
 */
const User = Schema.Struct({
  ratio: Schema.Unknown,
  uploaded: Schema.optionalKey(Schema.Unknown),
  downloaded: Schema.optionalKey(Schema.Unknown)
})

/** A tracker running UNIT3D: its key is the API token of the user's settings. */
export const unit3d = (tracker: Omit<TrackerAdapter, "path" | "account">): TrackerAdapter => ({
  ...tracker,
  path: "/api/user",
  account: decodedAccount(
    User,
    (user) => accountOf(ratioOf(user.ratio), bytesOf(user.uploaded), bytesOf(user.downloaded))
  )
})
