import { Analytics } from '@segment/analytics-node'
import { randomUUID } from 'crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'

type DesktopEvent = 'app_opened' | 'sign_in_completed' | 'vault_created' | 'vault_opened' | 'record_saved'
type Properties = { record_kind?: 'entry' | 'person' | 'financial_account' | 'contact' | 'digital_account'; operation?: 'create' | 'update' }
let client: Analytics | undefined
let anonymousId = ''
let userId: string | undefined
let version = ''
let identityPath = ''

// Analytics must never make a vault operation fail, including on offline machines.
function safely(action: () => void): void {
  try { action() } catch { /* Analytics is best effort. */ }
}
function persistAnonymousId(): void {
  safely(() => writeFileSync(identityPath, anonymousId, { mode: 0o600 }))
}
export function initializeAnalytics(options: { writeKey: string; userDataPath: string; version: string }): void {
  if (!options.writeKey.trim() || client) return
  safely(() => {
    mkdirSync(options.userDataPath, { recursive: true })
    identityPath = join(options.userDataPath, 'analytics-anonymous-id')
    try { anonymousId = readFileSync(identityPath, 'utf8').trim() } catch { anonymousId = '' }
    if (!/^[a-f0-9-]{36}$/.test(anonymousId)) { anonymousId = randomUUID(); persistAnonymousId() }
    version = options.version
    client = new Analytics({ writeKey: options.writeKey.trim(), flushAt: 1, flushInterval: 1000 })
    client.on('error', () => { /* Do not log payloads or interrupt the app. */ })
  })
}
export function setAnalyticsUser(nextId: string | null): void {
  if (!client || nextId === (userId ?? null)) return
  safely(() => {
    // Rotate on logout or account switching to avoid joining two people's histories.
    if (userId) { anonymousId = randomUUID(); persistAnonymousId() }
    userId = nextId ?? undefined
    if (userId) client?.identify({ userId, anonymousId })
  })
}
export function trackDesktop(event: DesktopEvent, properties: Properties = {}): void {
  safely(() => client?.track({
    event, anonymousId, ...(userId ? { userId } : {}),
    properties: {
      ...(properties.record_kind ? { record_kind: properties.record_kind } : {}),
      ...(properties.operation ? { operation: properties.operation } : {}),
      platform: 'desktop', os: process.platform, app_version: version
    }
  }))
}
export async function flushAnalytics(): Promise<void> {
  try { await client?.closeAndFlush({ timeout: 1500 }) } catch { /* Quit even when offline. */ }
}
