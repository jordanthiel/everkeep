import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const sdk = vi.hoisted(() => ({ track: vi.fn(), identify: vi.fn(), closeAndFlush: vi.fn(), on: vi.fn(), construct: vi.fn() }))
vi.mock('@segment/analytics-node', () => ({ Analytics: class {
  constructor(options: unknown) { sdk.construct(options) }
  track = sdk.track
  identify = sdk.identify
  closeAndFlush = sdk.closeAndFlush
  on = sdk.on
} }))
let directory: string
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); sdk.track.mockReset(); sdk.closeAndFlush.mockReset(); directory = mkdtempSync(join(tmpdir(), 'everkeep-analytics-')) })
afterEach(() => rmSync(directory, { recursive: true, force: true }))
async function initialized() {
  const service = await import('../src/main/services/AnalyticsService')
  service.initializeAnalytics({ writeKey: 'test-source', userDataPath: directory, version: '0.4.6' })
  return service
}
describe('desktop analytics', () => {
  it('does not initialize or send anything without a source key', async () => {
    const service = await import('../src/main/services/AnalyticsService')
    service.initializeAnalytics({ writeKey: '', userDataPath: directory, version: 'test' })
    service.trackDesktop('app_opened')
    expect(sdk.construct).not.toHaveBeenCalled()
    expect(sdk.track).not.toHaveBeenCalled()
  })
  it('persists anonymous identity and drops unexpected private properties', async () => {
    const service = await initialized()
    service.trackDesktop('record_saved', { record_kind: 'entry', operation: 'create', email: 'private@example.com', fields: { password: 'secret' } } as Parameters<typeof service.trackDesktop>[1])
    const payload = sdk.track.mock.calls[0][0]
    expect(payload.anonymousId).toBe(readFileSync(join(directory, 'analytics-anonymous-id'), 'utf8'))
    expect(payload.properties).toEqual({ record_kind: 'entry', operation: 'create', platform: 'desktop', os: process.platform, app_version: '0.4.6' })
    expect(payload).not.toHaveProperty('userId')
  })
  it('bridges login and rotates identity on logout and account switching', async () => {
    const service = await initialized()
    service.trackDesktop('app_opened')
    const originalId = sdk.track.mock.calls[0][0].anonymousId
    service.setAnalyticsUser('account-a')
    expect(sdk.identify).toHaveBeenLastCalledWith({ userId: 'account-a', anonymousId: originalId })
    service.setAnalyticsUser('account-a')
    expect(sdk.identify).toHaveBeenCalledTimes(1)
    service.setAnalyticsUser('account-b')
    const nextId = sdk.identify.mock.calls[1][0].anonymousId
    expect(nextId).not.toBe(originalId)
    service.setAnalyticsUser(null)
    service.trackDesktop('app_opened')
    expect(sdk.track.mock.calls[1][0]).not.toHaveProperty('userId')
    expect(sdk.track.mock.calls[1][0].anonymousId).not.toBe(nextId)
  })
  it('isolates SDK failures and bounds shutdown flushing', async () => {
    const service = await initialized()
    sdk.track.mockImplementation(() => { throw new Error('offline') })
    expect(() => service.trackDesktop('vault_created')).not.toThrow()
    sdk.closeAndFlush.mockRejectedValue(new Error('offline'))
    await expect(service.flushAnalytics()).resolves.toBeUndefined()
    expect(sdk.closeAndFlush).toHaveBeenCalledWith({ timeout: 1500 })
  })
})
