import type { Migration } from './types'

export const migration010: Migration = {
  id: '010_contact_type',
  version: 10,
  up(db) {
    db.exec('ALTER TABLE people ADD COLUMN contact_type TEXT')
  }
}
