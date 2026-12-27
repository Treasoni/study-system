import type { WritingSummary } from './writing.ts'
import type { ResearchSummary } from './research.ts'
import type { EditSummary } from './editing.ts'
import type { ManageSummary } from './management.ts'

export type Activity =
  | {kind:'writing', item:WritingSummary}
  | {kind:'research', item:ResearchSummary}
  | {kind:'editing', item:EditSummary}
  | {kind:'management', item:ManageSummary}
