import type Database from 'better-sqlite3'
export type { VaultDatabase } from './connection'

const persistence = new WeakMap<Database.Database, () => void>()
export function setDatabasePersistence(db: Database.Database, save?: () => void): void {
  if (save) persistence.set(db, save)
  else persistence.delete(db)
}
export function withTransaction<T>(db: Database.Database, fn: () => T): T {
  const nested = db.inTransaction
  const run = db.transaction(() => {
    const result = fn()
    // Memory-backed vaults have no disk COMMIT. Serialize only after every
    // statement succeeds, but before committing, so an I/O failure rolls back.
    if (!nested) persistence.get(db)?.()
    return result
  })
  return run()
}
