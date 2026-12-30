import type { PlannedDeletionServiceName } from "@quai/api"
import { maintainerrPlannedDeletions } from "../integrations/maintainerr.ts"
import { reclaimerrPlannedDeletions } from "../integrations/reclaimerr.ts"
import type { PlannedDeletionService } from "./PlannedDeletion.ts"

/** Every service that plans deletions, by its name, in `PlannedDeletionServiceName`'s order. */
export const plannedDeletionServices: Readonly<Record<PlannedDeletionServiceName, PlannedDeletionService>> = {
  reclaimerr: reclaimerrPlannedDeletions,
  maintainerr: maintainerrPlannedDeletions
}
