import initSql from 'sql.js/dist/sql-wasm-browser.js'
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url'
import type { Database, SqlValue } from 'sql.js'
import { migrations } from '../../../src/main/database/migrations'
import type { VaultDatabase } from '../../../src/main/database/transaction'
import { VaultRepository } from '../../../src/main/repositories/VaultRepository'
import { PersonRepository } from '../../../src/main/repositories/PersonRepository'
import { VaultProjection } from '../../../src/main/services/VaultProjection'
import { planTables, type Plan, type StoredSnapshot } from '../../../supabase/functions/_shared/sharing/plan'
import type { CreateVaultInput } from '@shared/types/vault'

// Only the synchronous SQLite operations used by the shared repositories.
// No database bytes, query results or temporary files go into browser storage.
class MemoryDatabase {
  inTransaction = false
  constructor(readonly raw: Database) {}
  exec(sql: string) { this.raw.exec(sql) }
  prepare(sql: string) {
    const rows = (params: SqlValue[]) => {
      const stmt = this.raw.prepare(sql)
      try {
        stmt.bind(params)
        const result = []
        while (stmt.step()) result.push(stmt.getAsObject())
        return result
      } finally { stmt.free() }
    }
    return {
      all: (...args: SqlValue[]) => rows(args),
      get: (...args: SqlValue[]) => rows(args)[0],
      run: (...args: SqlValue[]) => {
        this.raw.run(sql, args)
        return { changes: this.raw.getRowsModified() }
      }
    }
  }
  transaction<T>(fn: () => T) {
    return () => {
      if (this.inTransaction) return fn()
      this.raw.run('BEGIN')
      this.inTransaction = true
      try {
        const value = fn()
        this.raw.run('COMMIT')
        return value
      } catch (e) {
        this.raw.run('ROLLBACK')
        throw e
      } finally { this.inTransaction = false }
    }
  }
  close() { this.raw.close() }
}

let engine: ReturnType<typeof initSql> | undefined
export async function openDatabase(plan?: Plan) {
  const SQL = await (engine ??= initSql({ locateFile: () => wasmUrl }))
  const db = new MemoryDatabase(new SQL.Database()) as unknown as VaultDatabase
  try {
    db.exec('PRAGMA foreign_keys=ON')
    for (const migration of migrations) migration.up(db)
    if (plan) db.transaction(() => {
      db.exec('PRAGMA defer_foreign_keys=ON')
      for (const table of planTables) {
        // Both table and column names come exclusively from the shipped schema.
        const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as {name:string}[]).map(c => c.name)
        const insert = db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
        for (const row of plan.tables[table] ?? []) insert.run(...columns.map(name => row[name] ?? null))
      }
    })()
    return db
  } catch (error) { db.close(); throw error }
}

export function snapshot(db: VaultDatabase, progress: Plan['progress']): StoredSnapshot {
  const tables: Plan['tables'] = {}
  for (const table of planTables) tables[table] = db.prepare(`SELECT * FROM ${table}`).all() as NonNullable<Plan['tables'][typeof table]>
  return { ...new VaultProjection(db, null, null).snapshot(), origin: 'web', ownerPlan: { format: 1, tables, progress } }
}

export async function initialPlan(input: CreateVaultInput, id: string) {
  const db = await openDatabase()
  try {
    new VaultRepository(db).createMetadata({ ...input, id, isPasswordProtected: true })
    const people = new PersonRepository(db)
    const name = [input.ownerPreferredName || input.ownerFirstName, input.ownerLastName].filter(Boolean).join(' ').trim()
    if (name) people.create({ fullName: name, relationship: 'self', email: input.ownerEmail, dateOfBirth: input.ownerDateOfBirth ?? null, notes: 'Vault owner' })
    if (input.spousePartnerName?.trim()) people.create({ fullName: input.spousePartnerName.trim(), relationship: 'spouse' })
    return snapshot(db, {})
  } finally { db.close() }
}
