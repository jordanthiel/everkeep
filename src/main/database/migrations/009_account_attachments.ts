import type { Migration } from './types'

export const migration009: Migration = {
  id: '009_account_attachments',
  version: 9,
  up(db) {
    db.exec(`
      ALTER TABLE attachments ADD COLUMN account_id TEXT REFERENCES accounts(id)
        CHECK (account_id IS NULL OR entry_id IS NULL);
      CREATE INDEX idx_attachments_account ON attachments(account_id, archived_at)
        WHERE account_id IS NOT NULL;
    `)
  }
}
