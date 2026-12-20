import type { Queryable } from './ports.ts'

export type VaultKeyProvider = (db: Queryable, vaultId: string) => Promise<CryptoKey>
export interface VaultCrypto {
  DB: Queryable
  VAULT_KEYS: VaultKeyProvider
  // Only supplied by the maintenance job or a temporary compatibility deployment.
  LEGACY_DATA_KEY?: string
}

const encoder = new TextEncoder()
const prefix = encoder.encode('Everkeep:v2:')
const ivSize = 12
const tagSize = 16

async function importKey(material: string, usages: KeyUsage[]) {
  const raw = Uint8Array.from(atob(material), c => c.charCodeAt(0))
  try {
    if (raw.length !== 32) throw new Error('Invalid vault key')
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, usages)
  } finally { raw.fill(0) }
}

// Never create or replace a key on read. A missing key must be recovered from backup.
export const managedVaultKey: VaultKeyProvider = async (db, vaultId) => {
  const row = await db.prepare(
    'SELECT s.decrypted_secret AS material FROM everkeep_private.vault_keys k JOIN vault.decrypted_secrets s ON s.id=k.secret_id WHERE k.vault_id=?'
  ).bind(vaultId).first<{ material: string }>()
  if (!row?.material) throw new Error('Vault key unavailable')
  return importKey(row.material, ['encrypt', 'decrypt'])
}

export function usesVaultKey(bytes: ArrayBuffer) {
  const input = new Uint8Array(bytes)
  return prefix.every((value, i) => input[i] === value)
}

function aad(vaultId: string, context: string) {
  return encoder.encode(JSON.stringify(['Everkeep:v2', vaultId, context]))
}

export async function encrypt(env: VaultCrypto, vaultId: string, bytes: Uint8Array, context: string) {
  const key = await env.VAULT_KEYS(env.DB, vaultId)
  const iv = crypto.getRandomValues(new Uint8Array(ivSize))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(vaultId, context) }, key, new Uint8Array(bytes))
  const result = new Uint8Array(prefix.length + iv.length + sealed.byteLength)
  result.set(prefix)
  result.set(iv, prefix.length)
  result.set(new Uint8Array(sealed), prefix.length + iv.length)
  return result
}

export async function decrypt(env: VaultCrypto, vaultId: string, bytes: ArrayBuffer, context: string) {
  const current = usesVaultKey(bytes)
  const offset = current ? prefix.length : 0
  if (bytes.byteLength < offset + ivSize + tagSize) throw new Error('Incomplete encrypted content')
  if (!current && !env.LEGACY_DATA_KEY) throw new Error('Unsupported encryption format')
  const key = current ? await env.VAULT_KEYS(env.DB, vaultId) : await importKey(env.LEGACY_DATA_KEY!, ['decrypt'])
  // Authentication errors never fall back to another key or format.
  return crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bytes.slice(offset, offset + ivSize),
    additionalData: current ? aad(vaultId, context) : encoder.encode(context)
  }, key, bytes.slice(offset + ivSize))
}
