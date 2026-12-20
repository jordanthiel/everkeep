import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { decrypt, encrypt, managedVaultKey, usesVaultKey } from '../supabase/functions/_shared/sharing/vaultCrypto'
import { migrateVaults } from '../supabase/functions/_shared/sharing/rekey'
import type { Database as SharingDatabase, Bucket } from '../supabase/functions/_shared/sharing/ports'
import { testVaultKeys, testTransaction } from './fixtures/vault-keys'

const encoder = new TextEncoder()
const plain = encoder.encode('old vault contents')
const unused = { prepare() { throw new Error('Unexpected query') } }
const dbs: Database.Database[] = []
afterEach(() => { for (const db of dbs.splice(0)) db.close() })

// Original format used an unprefixed IV and the object context alone as AAD.
async function oldPayload(key: string, context: string, input: Uint8Array) {
  const old = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64'), 'AES-GCM', false, ['encrypt'])
  const iv = randomBytes(12)
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, old, new Uint8Array(input))
  return new Uint8Array(Buffer.concat([iv, new Uint8Array(body)]))
}

async function fixture() {
  const sqlite = new Database(':memory:')
  dbs.push(sqlite)
  sqlite.exec(readFileSync('tests/fixtures/sharing-sqlite.sql', 'utf8'))
  sqlite.exec("ATTACH ':memory:' AS storage; CREATE TABLE storage.objects(bucket_id text, name text)")
  class Query {
    constructor(readonly sql: string, readonly args: unknown[] = []) {}
    bind(...args: unknown[]) { return new Query(this.sql, args) }
    async first<T>() { return sqlite.prepare(this.sql).get(...this.args) as T ?? null }
    async all<T>() { return { results: sqlite.prepare(this.sql).all(...this.args) as T[] } }
    async run() { return { meta: { changes: sqlite.prepare(this.sql).run(...this.args).changes } } }
  }
  const DB: SharingDatabase = { prepare: sql => new Query(sql), transaction: testTransaction(sqlite), batch: async () => [] }
  const objects = new Map<string, Uint8Array>()
  const FILES: Bucket = {
    get: async key => objects.has(key) ? { arrayBuffer: async () => new Uint8Array(objects.get(key)!).buffer } : null,
    put: async (key, value) => { objects.set(key, typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value)) },
    delete: async key => { objects.delete(key) }
  }
  const env = { DB, FILES, VAULT_KEYS: testVaultKeys(), LEGACY_DATA_KEY: randomBytes(32).toString('base64'),
    replaceExisting: async (path: string, value: Uint8Array) => { expect(objects.has(path)).toBe(true); await FILES.put(path, value) } }
  const id = randomUUID(), packageId = randomUUID(), fileId = randomUUID(), checksum = 'a'.repeat(64)
  const snapshot = `vaults/${id}/${randomUUID()}`, attachment = `attachments/${id}/${fileId}/${checksum}`
  const fileContext = `${id}:${fileId}:${checksum}`
  sqlite.prepare("INSERT INTO users VALUES('user','owner@example.com')").run()
  sqlite.prepare("INSERT INTO vaults VALUES(?,?,'user','Before',5,?,'now')").run(id, randomUUID(), snapshot)
  for (const path of [snapshot, `vaults/${id}/${randomUUID()}`, attachment]) {
    objects.set(path, await oldPayload(env.LEGACY_DATA_KEY, path === attachment ? fileContext : id, plain))
    sqlite.prepare("INSERT INTO storage.objects VALUES('everkeep-shared-files',?)").run(path)
  }
  const secret = randomBytes(32)
  const seal = async (context: string) => Buffer.from(await oldPayload(env.LEGACY_DATA_KEY, context, secret)).toString('base64')
  sqlite.prepare('INSERT INTO owner_vault_keys VALUES(?,?)').run(id, await seal(`owner:${id}`))
  sqlite.prepare("INSERT INTO file_packages VALUES(?,?,?,'now')").run(packageId, id, await seal(`${id}:${packageId}`))
  return { env, objects, id, packageId, snapshot, attachment, fileContext, secret }
}

describe('per-vault encryption', () => {
  it('binds ciphertext to the key, vault and purpose, including during the transition', async () => {
    const env = { DB: unused, VAULT_KEYS: testVaultKeys(), LEGACY_DATA_KEY: randomBytes(32).toString('base64') }
    const a = await env.VAULT_KEYS(unused, 'a'), b = await env.VAULT_KEYS(unused, 'b')
    expect(a).not.toBe(b)
    const input = await encrypt(env, 'a', plain, 'snapshot')
    expect(usesVaultKey(input.buffer)).toBe(true)
    expect(await encrypt(env, 'a', plain, 'snapshot')).not.toEqual(input)
    expect(new Uint8Array(await decrypt(env, 'a', input.buffer, 'snapshot'))).toEqual(plain)
    await expect(decrypt({ ...env, VAULT_KEYS: async () => b }, 'a', input.buffer, 'snapshot')).rejects.toThrow()
    await expect(decrypt({ ...env, VAULT_KEYS: async () => a }, 'b', input.buffer, 'snapshot')).rejects.toThrow()
    await expect(decrypt(env, 'a', input.buffer, 'owner:a')).rejects.toThrow()
    input[input.length - 1] ^= 1
    await expect(decrypt(env, 'a', input.buffer, 'snapshot')).rejects.toThrow()
    const old = await oldPayload(env.LEGACY_DATA_KEY, 'snapshot', plain)
    await expect(decrypt({ ...env, LEGACY_DATA_KEY: undefined }, 'a', old.buffer, 'snapshot')).rejects.toThrow('Unsupported')
    await expect(encrypt({ ...env, VAULT_KEYS: managedVaultKey }, 'a', plain, 'snapshot')).rejects.toThrow('Unexpected query')
  })

  it('migrates history, attachments, owner and recipient keys without changing their bytes, then safely retries', async () => {
    const { env, objects, id, packageId, snapshot, attachment, fileContext, secret } = await fixture()
    const before = objects.get(snapshot)
    expect(await migrateVaults(env, 'check')).toMatchObject({ legacy: 5, migrated: 0 })
    expect(objects.get(snapshot)).toBe(before)
    await expect(migrateVaults(env, 'verify')).rejects.toThrow('Legacy')
    expect(await migrateVaults(env, 'apply')).toMatchObject({ snapshots: 2, attachments: 1, ownerKeys: 1, packages: 1, migrated: 5 })
    const strict = { ...env, LEGACY_DATA_KEY: undefined }
    expect(await migrateVaults(strict, 'verify')).toMatchObject({ alreadyCurrent: 5, legacy: 0 })
    expect(await migrateVaults(strict, 'apply')).toMatchObject({ migrated: 0 })
    expect(objects.size).toBe(3)
    for (const [path, value] of objects) {
      expect(new Uint8Array(await decrypt(strict, id, new Uint8Array(value).buffer, path === attachment ? fileContext : id))).toEqual(plain)
    }
    for (const [sql, context] of [['SELECT key_payload AS value FROM owner_vault_keys', `owner:${id}`], ['SELECT keys_payload AS value FROM file_packages', `${id}:${packageId}`]]) {
      const row = await env.DB.prepare(sql).first<{ value: string }>()
      expect(Buffer.from(await decrypt(strict, id, new Uint8Array(Buffer.from(row!.value, 'base64')).buffer, context))).toEqual(secret)
    }
  })

  it('aborts on damaged inputs or failed staging and keeps the original readable', async () => {
    const { env, objects, snapshot } = await fixture()
    const original = objects.get(snapshot)!
    original[15] ^= 1
    await expect(migrateVaults(env, 'check')).rejects.toThrow()
    original[15] ^= 1
    env.FILES.put = async () => { throw new Error('Could not stage') }
    await expect(migrateVaults(env, 'apply')).rejects.toThrow('Could not stage')
    expect(objects.get(snapshot)).toBe(original)
    expect(await migrateVaults(env, 'check')).toMatchObject({ legacy: 5 })
  })
})
