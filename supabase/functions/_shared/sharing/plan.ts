import { z } from 'zod'
import type { SharedSnapshot } from './schema.ts'

// A private, versioned projection of the owner's relational data. Never include
// this state in a recipient view, even when the recipient can read every record.
export const planTables = [
  'vault_metadata', 'people', 'person_roles', 'accounts', 'account_owners',
  'beneficiary_designations', 'vault_entries', 'record_logins', 'attachments',
  'family_handoff', 'packet_draft'
] as const
const row = z.record(z.union([z.string(), z.number(), z.null()]))
export const PlanSchema = z.object({
  format: z.literal(1),
  tables: z.record(z.enum(planTables), z.array(row).max(50000)),
  progress: z.record(z.enum(['in-progress', 'reviewed', 'skipped', 'not-applicable', 'need-to-find', 'ask-someone']))
}).strict().refine(plan => plan.tables.vault_metadata?.length === 1 && planTables.every(name => Array.isArray(plan.tables[name])), 'Incomplete web plan.')
export type Plan = z.infer<typeof PlanSchema>
export type StoredSnapshot = SharedSnapshot & { ownerPlan?: Plan }
