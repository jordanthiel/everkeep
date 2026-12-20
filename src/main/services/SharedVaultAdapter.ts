import { readFileSync } from 'fs'
import { createHash } from 'crypto'
import { AttachmentRepository } from '../repositories/AttachmentRepository'
import { VaultProjection } from './VaultProjection'

export class SharedVaultAdapter extends VaultProjection {
  protected missingChecksum(id: string): string {
    return createHash('sha256').update(this.readAttachment(id)).digest('hex')
  }
  readAttachment(id: string): Buffer {
    const attachment = new AttachmentRepository(this.db).getById(id)
    if (!attachment) throw new Error('Attachment is no longer available.')
    const row = this.db.prepare('SELECT content FROM attachment_contents WHERE attachment_id=?').get(id) as { content: Buffer } | undefined
    return row?.content ?? readFileSync(attachment.storagePath)
  }
}
