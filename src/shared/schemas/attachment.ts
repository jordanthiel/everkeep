import { z } from 'zod'

// entryId is the parent ID on the original desktop IPC channel.
export const EntryIdForAttachmentsSchema = z.object({
  entryId: z.string().uuid(),
  recordType: z.enum(['entry', 'account']).default('entry')
})

export const AttachFileSchema = EntryIdForAttachmentsSchema.extend({
  sourcePath: z.string().min(1)
})

export const AttachToEntrySchema = AttachFileSchema

export const AttachmentIdSchema = z.object({
  id: z.string().uuid()
})
