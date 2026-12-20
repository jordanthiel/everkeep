export type AttachmentRecordType = 'entry' | 'account'

export interface PickedAttachment {
  path: string
  filename: string
}

export interface Attachment {
  id: string
  entryId: string | null
  accountId: string | null
  filename: string
  mimeType: string | null
  sizeBytes: number | null
  createdAt: string
  updatedAt: string
}

export interface AttachFileInput {
  entryId: string
  recordType?: AttachmentRecordType
  sourcePath: string
}
