// Run only in a trusted service environment. This entrypoint exposes no HTTP routes.
import postgres from 'postgres'
import { createPostgresDatabase, type TransactionalSql } from '../functions/_shared/sharing/postgres.ts'
import { createSupabaseBucket } from '../functions/_shared/sharing/supabase.ts'
import { managedVaultKey } from '../functions/_shared/sharing/vaultCrypto.ts'
import { migrateVaults } from '../functions/_shared/sharing/rekey.ts'

function required(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error('Missing maintenance configuration')
  return value
}

export async function runMigration(mode: 'check' | 'apply' | 'verify') {
  const base = required('SUPABASE_URL')
  const service = required('SUPABASE_SERVICE_ROLE_KEY')
  const sql = postgres(Deno.env.get('SHARING_DATABASE_URL') || required('SUPABASE_DB_URL'), { prepare: false, max: 1 })
  const bucket = 'everkeep-shared-files'
  const FILES = createSupabaseBucket(base, service, bucket, (input, init) => {
    const url = new URL(String(input))
    if (!init?.method) url.searchParams.set('verify', crypto.randomUUID())
    return fetch(url, { ...init, redirect: 'error' })
  })
  try {
    const env = {
      DB: createPostgresDatabase(sql as unknown as TransactionalSql),
      VAULT_KEYS: managedVaultKey,
      LEGACY_DATA_KEY: mode === 'verify' ? undefined : required('SHARING_DATA_KEY'),
      FILES,
      async replaceExisting(path: string, bytes: Uint8Array) {
        const object = path.split('/').map(encodeURIComponent).join('/')
        const response = await fetch(`${base}/storage/v1/object/${bucket}/${object}`, {
          method: 'PUT', redirect: 'error', body: new Uint8Array(bytes),
          headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }
        })
        if (!response.ok) throw new Error('Storage update failed')
        await response.body?.cancel()
      }
    }
    if (mode === 'apply') await migrateVaults(env, 'check')
    return await migrateVaults(env, mode)
  } finally { await sql.end() }
}

if (import.meta.main) {
  const mode = Deno.args[0]
  if (mode !== 'check' && mode !== 'apply' && mode !== 'verify') throw new Error('Choose check, apply or verify')
  try { console.log(await runMigration(mode)) } catch {
    console.error('Maintenance failed. Keep compatibility reads enabled and verify before retrying.')
    Deno.exit(1)
  }
}
