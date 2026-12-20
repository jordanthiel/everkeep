import type { Database, Queryable } from '../../supabase/functions/_shared/sharing/ports'
import type { VaultKeyProvider } from '../../supabase/functions/_shared/sharing/vaultCrypto'

export function testVaultKeys(): VaultKeyProvider {
  const keys = new Map<string, Promise<CryptoKey>>()
  return async (_db, id) => {
    if (!keys.has(id)) keys.set(id, crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']))
    return keys.get(id)!
  }
}

export function testTransaction(db: { exec(sql: string): unknown }): Database['transaction'] {
  return async function <T>(this: Database, run: (tx: Queryable) => Promise<T>) {
    db.exec('BEGIN')
    try {
      const result = await run(this)
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}
