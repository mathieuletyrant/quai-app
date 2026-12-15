import { defaultAlertSettings } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { download } from "../flows/helpers.ts"

/** The two torrents every client's fixtures were recorded with. */
export const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
export const andor = "c126d57d4aa3ef5f6e38df0b83de4732aa6b6c11"

/** A download followed, by the id Radarr or Sonarr gave it. */
export const activity = (downloadId: string): Activity => ({
  key: `download|${downloadId}`,
  flowId: "download",
  subjectKey: `movie:${downloadId}`,
  title: "Dune",
  stepIndex: 1,
  tone: "active",
  values: {},
  downloadId,
  lookup: null,
  enteredAt: 0,
  movedAt: 0,
  lastEventAt: 0,
  endedAt: null,
  pushedAt: 0,
  pushedFingerprint: null
})

/** What a watcher is asked with: the downloads followed, the services the home reaches. */
export const ctx = (running: ReadonlyArray<Activity>, services: WatchContext["services"]): WatchContext => ({
  flows: [download],
  running,
  services,
  now: 0,
  timeZone: "UTC",
  alerts: defaultAlertSettings,
  gone: []
})
