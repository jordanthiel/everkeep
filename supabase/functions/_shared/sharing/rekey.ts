// Maintenance only. Never import this job into a public request handler.
import { decrypt, encrypt, usesVaultKey, type VaultCrypto } from './vaultCrypto.ts'
import type { Bucket, Database } from './ports.ts'

interface Maintenance extends VaultCrypto {
  DB: Database
  FILES: Bucket
  replaceExisting(path: string, bytes: Uint8Array): Promise<void>
}
type Mode = 'check' | 'apply' | 'verify'
const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer
const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))

function sameBytes(left: ArrayBuffer, right: ArrayBuffer) {
  const other = new Uint8Array(right)
  if (left.byteLength !== right.byteLength || !new Uint8Array(left).every((b, i) => b === other[i])) {
    throw new Error('Migration verification failed')
  }
}

export async function migrateVaults(env: Maintenance, mode: Mode) {
  const { DB, FILES } = env
  const strict = { DB, VAULT_KEYS: env.VAULT_KEYS }
  const counts = { vaults: 0, snapshots: 0, attachments: 0, ownerKeys: 0, packages: 0, alreadyCurrent: 0, legacy: 0, migrated: 0 }
  const registrations = (await DB.prepare('SELECT id, payload FROM vaults').all<{ id: string; payload: string }>()).results
  const sealed = new Set(registrations.filter(v => v.payload.startsWith('e2ee:')).map(v => v.id))
  const vaults = registrations.filter(v => !sealed.has(v.id))
  const ids = new Set(vaults.map(v => v.id))
  for (const { id } of vaults) {
    await env.VAULT_KEYS(DB, id)
    counts.vaults++
  }
  const objects = (await DB.prepare("SELECT name FROM storage.objects WHERE bucket_id='everkeep-shared-files' AND (name LIKE 'vaults/%' OR name LIKE 'attachments/%')").all<{ name: string }>()).results
  const paths = new Set(objects.map(o => o.name))
  for (const v of vaults) {
    if (v.payload && (!paths.has(v.payload) || !v.payload.startsWith(`vaults/${v.id}/`))) throw new Error('Missing active snapshot')
  }

  async function convert(id: string, context: string, input: ArrayBuffer) {
    if (!ids.has(id)) throw new Error('Unknown vault')
    if (usesVaultKey(input)) {
      await decrypt(strict, id, input, context)
      counts.alreadyCurrent++
      return
    }
    if (mode === 'verify') throw new Error('Legacy data remains')
    const plain = await decrypt(env, id, input, context)
    const next = await encrypt(strict, id, new Uint8Array(plain), context)
    sameBytes(plain, await decrypt(strict, id, next.buffer, context))
    counts.legacy++
    return mode === 'apply' ? next : undefined
  }

  async function read(path: string) {
    const object = await FILES.get(path)
    if (!object) throw new Error('Missing stored content')
    return object.arrayBuffer()
  }

  // Include old snapshots as well as the three kinds of data reached from active vaults.
  for (const path of paths) {
    const [kind, id, item, checksum, ...extra] = path.split('/')
    if (!id || !item || extra.length || (kind === 'vaults' ? checksum !== undefined : !/^[a-f0-9]{64}$/.test(checksum))) throw new Error('Unexpected storage path')
    if (sealed.has(id)) continue
    const context = kind === 'vaults' ? id : `${id}:${item}:${checksum}`
    const original = await read(path)
    const next = await convert(id, context, original)
    if (kind === 'vaults') counts.snapshots++
    else counts.attachments++
    if (!next) continue
    // Keep a verified encrypted recovery copy until the original path reads back exactly.
    const staged = `rekey/${path}`
    await FILES.put(staged, next)
    sameBytes(next.buffer, await read(staged))
    sameBytes(original, await read(path))
    await env.replaceExisting(path, next)
    sameBytes(next.buffer, await read(path))
    await FILES.delete(staged)
    counts.migrated++
  }

  const owners = (await DB.prepare('SELECT vault_id, key_payload FROM owner_vault_keys').all<{ vault_id: string; key_payload: string }>()).results
  const packages = (await DB.prepare('SELECT vault_id, id, keys_payload FROM file_packages').all<{ vault_id: string; id: string; keys_payload: string }>()).results
  for (const row of [...owners, ...packages]) {
    const id = row.vault_id
    const owner = 'key_payload' in row
    const previous = owner ? row.key_payload : row.keys_payload
    const context = owner ? `owner:${id}` : `${id}:${row.id}`
    const next = await convert(id, context, fromBase64(previous))
    if (owner) counts.ownerKeys++
    else counts.packages++
    if (!next) continue
    await DB.transaction(async tx => {
      const update = owner
        ? tx.prepare('UPDATE owner_vault_keys SET key_payload=? WHERE vault_id=? AND key_payload=?').bind(toBase64(next), id, previous)
        : tx.prepare('UPDATE file_packages SET keys_payload=? WHERE vault_id=? AND id=? AND keys_payload=?').bind(toBase64(next), id, row.id, previous)
      if ((await update.run()).meta.changes !== 1) throw new Error('Concurrent change')
      const statement = owner
        ? tx.prepare('SELECT key_payload AS value FROM owner_vault_keys WHERE vault_id=?').bind(id)
        : tx.prepare('SELECT keys_payload AS value FROM file_packages WHERE vault_id=? AND id=?').bind(id, row.id)
      const saved = await statement.first<{ value: string }>()
      if (!saved) throw new Error('Missing stored keys')
      sameBytes(next.buffer, fromBase64(saved.value))
    })
    counts.migrated++
  }
  return counts
}
